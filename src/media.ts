import type { AudioSource, CodaResponse } from '../sdk/coda'
import { type Choice, tiers } from './audio'
import { inspectMP4 } from './mp4'
import { type Shape, route, formatOf } from './playback-trace'
import { expiresAt, type Resource } from './resource'
import type { Client } from './client'
import { Issue } from './delivery'
import { mediaURL, redirectCodes, redirectTarget } from './media-url'
import { statusCode } from './diagnostics'
import { type Raw, errorCode } from './tree'

type Ready = { source: AudioSource, cpn?: string }
type Result = Ready | { issue: Issue, http: number }

function prepare(choice: Choice, nonce: string, version: string): Ready {
  const { context, source } = choice
  if (!context) return { source }
  const cpn = context.addNonce && /^[\w-]{16}$/.test(nonce) ? nonce : undefined
  const url = source.url + (context.addVersion && version ? '&cver=' + version : '') + (cpn ? '&cpn=' + cpn : '')
  return mediaURL(url) ? { source: { ...source, url }, cpn } : { source }
}

function seekOffset(size: number) {
  return Math.min(262144, Math.floor(size / 8192) * 4096)
}

// With the Android reader's verified prefix, this is the first full
// upstream window that straddles 1 MiB. Test the actual request shape.
const windowBytes = 256 * 1024
const continuationStart = 100 * 1024 + 3 * windowBytes

async function checkRange(response: CodaResponse, source: AudioSource, start: number, limit: number, requireTotal: boolean) {
  if (![200, 206].includes(response.status)) return
  const encoding = response.headers.get('Content-Encoding')
  const mime = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if (encoding && encoding.toLowerCase() !== 'identity') return
  const types = source.format === 'opus' ? ['audio/webm', 'application/webm'] : ['audio/mp4', 'audio/x-m4a', 'audio/m4a', 'application/mp4', 'video/mp4']
  if (mime && !types.includes(mime) && !['application/octet-stream', 'binary/octet-stream'].includes(mime)) return
  const bytes = await response.bytes()
  const length = response.headers.get('Content-Length')
  if (bytes.length < 12 || length != null && (!/^\d+$/.test(length) || Number(length) !== bytes.length)) return
  let size = source.size
  if (response.status === 206) {
    const range = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(response.headers.get('Content-Range') || '')
    if (!range || Number(range[1]) !== start || Number(range[2]) + 1 !== start + bytes.length) return
    if (requireTotal && range[3] === '*') return
    if (range[3] !== '*') {
      const total = Number(range[3])
      if (!Number.isSafeInteger(total) || total < start + bytes.length || size && total !== size) return
      size = total
    }
    if (bytes.length !== Math.min(limit, size == null ? limit : size - start)) return
    if (start) return { bytes, size, inspect: mime === 'video/mp4' || mime === 'application/mp4' }
  } else {
    if (start || bytes.length > limit || size && size !== bytes.length || response.headers.get('Content-Range')) return
    size = bytes.length
  }
  const recognized = source.format === 'm4a' || source.format === 'mp4'
    ? bytes[4] === 102 && bytes[5] === 116 && bytes[6] === 121 && bytes[7] === 112
    : source.format === 'opus' && bytes[0] === 26 && bytes[1] === 69 && bytes[2] === 223 && bytes[3] === 163
  if (!recognized) return
  const ambiguous = source.format === 'mp4' || mime === 'video/mp4' || mime === 'application/mp4'
  // Also check real front-loaded track tables on an audio-labelled object.
  // Do not require a tail-moov file to have its index inside the prefix.
  const next = source.format === 'm4a' ? new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(0) : 0
  const table = next >= 16 && next + 8 <= bytes.length && bytes[next + 4] === 109 &&
    bytes[next + 5] === 111 && bytes[next + 6] === 111 && bytes[next + 7] === 118
  return { bytes, size, inspect: ambiguous || table }
}

async function probe(api: Client, item: Ready, deadline: number, path: Shape, media: Raw): Promise<Result> {
  const android = String(api.coda.device.platform) === 'android'
  const ios = api.coda.device.platform === 'ios'
  let source = item.source
  const visited = new Set([source.url])
  let etag: string | undefined
  const read = async (start: number, length = 4096) => {
    if (start) path.seekRange = true
    for (;;) {
      api.check()
      path.reads = Number(path.reads || 0) + 1
      route(api, 'range', path, formatOf(source.format))
      const response = await api.mediaRange(source.url, deadline, start, length)
      api.check()
      path.mediaHttp = statusCode(response.status) || 0
      const rejected = { issue: Issue.MediaRedirect, http: response.status }
      if (response.redirected) return rejected
      if (!redirectCodes.includes(response.status)) {
        if (ios && response.status !== 206) return
        if ((ios || android) && response.status === 206) {
          const tag = response.headers.get('ETag')
          if (etag && tag !== etag) return
          if (tag?.startsWith('"')) etag = tag
        }
        return checkRange(response, source, start, length, android || ios)
      }
      // A seek must work on the very address whose header we inspected.
      if (ios && start || path.continuation) return rejected
      // No automatic following, account headers, or re-signing. A fresh
      // bridge request checks host grants again. Share the hop budget
      // across both reads, alternate formats and same-track renewal.
      if (Number(path.redirects || 0) >= 3) return rejected
      const next = redirectTarget(item.source.url, source.url, response.headers.get('Location'))
      if (!next || visited.has(next) || next === media.serverAbrStreamingUrl ||
          next === media.hlsManifestUrl || next === media.dashManifestUrl) return rejected
      visited.add(next)
      path.redirects = Number(path.redirects || 0) + 1
      route(api, 'redirect', path, formatOf(source.format))
      source = { ...source, url: next }
    }
  }
  try {
    // Only Android can reuse its own initial range in the player.
    const start = path.native && source.size ? seekOffset(source.size) : 0
    let first = await read(start)
    api.check()
    const invalid = (): Result => ({ issue: Issue.MediaBytes, http: Number(path.mediaHttp) })
    if (!first) return invalid()
    if ('issue' in first) return first
    const finish = async (size?: number, inspected = false): Promise<Result> => {
      const window = android && size != null && size > 1024 * 1024
      const offset = window ? continuationStart : ios && size ? seekOffset(size) : 0
      if (offset && size) {
        if (window) path.continuation = true
        const seek = await read(offset, window ? Math.min(windowBytes, size - offset) : 4096)
        api.check()
        if (seek && 'issue' in seek) return seek
        if (!seek || seek.size !== size || seek.inspect && !inspected) return invalid()
      }
      return { ...item, source: { ...source, size, format: inspected ? 'm4a' : source.format } }
    }
    if (!first.inspect) return await finish(first.size)
    // An MP4 outside the independent audio set is never passed through.
    // Prove one AAC track and no video, including when HTTP contradicted
    // an audio MIME. One larger read may complete a split initialization.
    if (start) {
      // The CDN reports a generic container despite the audio declaration.
      // Read its real initialization table before handing it to the host.
      path.native = false
      const header = await read(0)
      api.check()
      if (header && 'issue' in header) return header
      if (!header || header.size !== first.size) return invalid()
      first = header
    }
    let layout = inspectMP4(first.bytes)
    if (layout === 'more' && first.size && first.size > first.bytes.length && deadline - Date.now() > 350) {
      path.expanded = true
      const next = await read(0, 131072)
      api.check()
      if (next && 'issue' in next) return next
      if (!next || next.size !== first.size || !first.bytes.every((v, i) => v === next.bytes[i])) return invalid()
      layout = inspectMP4(next.bytes)
    }
    if (layout === 'muxed') {
      path.videoTrack = true
      return { issue: Issue.VideoTrack, http: Number(path.mediaHttp) }
    }
    if (layout !== 'audio' || !first.size) return invalid()
    return await finish(first.size, true)
  } catch (e) {
    api.check()
    const kind = errorCode(e)
    if (kind === 'cancelled') api.fail('cancelled')
    if (kind === 'permission-denied') return { issue: Issue.MediaPermission, http: 0 }
    const http = statusCode((e as Raw)?.details?.status) || 0
    return { issue: http === 401 || http === 403 ? Issue.MediaDenied :
      http || kind === 'rate-limited' ? Issue.MediaStatus : Issue.MediaTransport, http }
  }
}

type Entry = { until: number, result?: Result, path?: Shape }
type Checks = { items: Map<Choice, Entry>, denial?: Entry }

// Only representation-local failures may try a different file. A refusal,
// user grant, unsupported redirect or throttling ends the operation.
export function canFallback(result: { issue: Issue, http: number }) {
  return result.issue === Issue.MediaBytes || result.issue === Issue.VideoTrack ||
    result.issue === Issue.MediaTransport || result.issue === Issue.Expiry ||
    result.issue === Issue.MediaStatus && [404, 408, 410, 416, 500, 502, 503, 504].includes(result.http)
}

const pause = () => new Promise<void>(done => setTimeout(done, 40))
const stale = { issue: Issue.Expiry, http: 0 } as const

// The bridge may cancel a network operation without ever settling its JS
// promise. Share completed values only. A follower has its own bounded wait.
export function mediaDelivery(api: Client) {
  const ios = api.coda.device.platform === 'ios'
  const recent = new WeakMap<Resource, Checks>()
  function copyDenial(from: Resource, to: Resource, renewed: Choice[] = []) {
    const denial = recent.get(from)?.denial
    if (!denial) return
    const checks: Checks = recent.get(to) ?? { items: new Map() }
    // A repeated grant must stay refused even if another encoding works.
    if (!renewed.length) checks.denial = denial
    else {
      const held = { ...denial, until: Date.now() + 10_000 }
      for (const choice of to.choices) if (!renewed.includes(choice)) checks.items.set(choice, held)
    }
    recent.set(to, checks)
  }
  function previous(resource: Resource, choice: Choice) {
    const checks = recent.get(resource)
    if (checks?.denial && checks.denial.until > Date.now()) return checks.denial.result
    if (expiresAt(resource, choice) <= Date.now() + 60_000) return stale
    const item = checks?.items.get(choice)
    if (item && item.until > Date.now()) return item.result
  }
  async function select(resource: Resource, choice: Choice, deadline: number, path: Shape): Promise<Result> {
    const { data } = resource
    const checks: Checks = recent.get(resource) ?? { items: new Map() }
    recent.set(resource, checks)
    path.normalizedN = !!choice.context?.normalizedN
    path.selected = choice.inspect ? 3 : choice.source.format === 'opus' ? 2 : 1
    path.tier = tiers.indexOf(choice.quality) + 1
    path.native = !!choice.native
    path.seekRange = false
    delete path.continuation
    delete path.mediaHttp
    const pending = checks.items.get(choice)
    for (let n = 0; pending && !pending.result && pending.until > Date.now() &&
      checks.items.get(choice) === pending && n < 10 && deadline - Date.now() > 350; n++) {
      await pause()
      api.check()
    }
    const cached = previous(resource, choice)
    if (cached) {
      path.cache = true
      const proof = cached === checks.denial?.result ? checks.denial?.path : checks.items.get(choice)?.path
      if (proof && cached !== stale) Object.assign(path, proof, { redirects: path.redirects || proof.redirects })
      return cached
    }
    delete path.cache
    const version = api.playerConfig(data).clientVersion
    const binding = String(api.coda.device.platform) === 'android' && choice.context?.addNonce && !resource.web
      ? JSON.stringify([resource.id, resource.account, resource.plan, version, choice.trackId, choice.source.url]) : undefined
    const nonce = api.playbackNonce(binding, expiresAt(resource, choice))
    const current = resource.web ? { source: choice.source } : prepare(choice, nonce, version)
    // Apple's net bridge buffers the reply. Avoid speculative range reads
    // on unbounded streams. Generic MP4s always need track inspection.
    if (!choice.inspect && String(api.coda.device.platform) !== 'android' && !(ios && choice.source.size)) return current
    const entry: Entry = { until: Date.now() + 400 }
    checks.items.set(choice, entry)
    try {
      const result = await probe(api, current, deadline, path, data.streamingData)
      api.check()
      const proof: Shape = { redirects: path.redirects || 0, mediaHttp: 'issue' in result ? result.http : path.mediaHttp || 0,
        seekRange: path.seekRange, continuation: !!path.continuation, videoTrack: !!path.videoTrack }
      if ('issue' in result && result.issue === Issue.MediaDenied) {
        // Apply an explicit refusal across this response, even if the
        // request was slower than another caller's format check.
        checks.denial = { result, path: proof, until: Date.now() + 10_000 }
      }
      if (checks.denial && checks.denial.until > Date.now()) return checks.denial.result!
      if (!('issue' in result) && expiresAt(resource, choice) <= Date.now() + 60_000) {
        return stale
      }
      if (!('issue' in result) || canFallback(result)) {
        const transient = 'issue' in result && (result.issue === Issue.MediaTransport || result.http >= 500 || result.http === 408)
        entry.until = Math.min(Date.now() + (transient ? 1500 : ios ? 5000 : 10_000), expiresAt(resource, choice) - 60_000)
        entry.result = result
        entry.path = proof
      }
      return result
    } finally {
      if (!entry.result && checks.items.get(choice) === entry) checks.items.delete(choice)
    }
  }
  return { previous, select, copyDenial }
}
