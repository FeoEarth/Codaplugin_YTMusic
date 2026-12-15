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
type Result = Ready | { issue: Issue, http: number, alternate?: boolean }

function prepare(choice: Choice, nonce: string, version: string): Ready {
  const { context, source } = choice
  if (!context) return { source }
  const cpn = context.addNonce && /^[\w-]{16}$/.test(nonce) ? nonce : undefined
  const url = source.url + (context.addVersion && version ? '&cver=' + version : '') + (cpn ? '&cpn=' + cpn : '')
  return mediaURL(url) ? { source: { ...source, url }, cpn } : { source }
}

// Byte zero must be the beginning of the selected container. This rejects
// HTML, truncated ranges and unexpected objects. It does not prove decoding.
async function checkPrefix(response: CodaResponse, source: AudioSource, limit: number, android: boolean) {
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
    const range = /^bytes 0-(\d+)\/(\d+|\*)$/i.exec(response.headers.get('Content-Range') || '')
    if (!range || bytes.length > limit || Number(range[1]) + 1 !== bytes.length) return
    // A partial response's Content-Length only describes the piece.
    // Take the whole file size from the verified range, never the chunk.
    // OfficialAudioProbe builds its seekable MediaDataSource from the
    // HTTP total. The plugin's declared size cannot fill that gap.
    if (android && range[2] === '*') return
    if (range[2] !== '*') {
      const total = Number(range[2])
      if (!Number.isSafeInteger(total) || total < bytes.length || size && total !== size) return
      size = total
    }
    if (bytes.length !== Math.min(limit, size ?? limit)) return
  } else {
    if (bytes.length > limit || size && size !== bytes.length || response.headers.get('Content-Range')) return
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
  let source = item.source
  const visited = new Set([source.url])
  const read = async (expanded: boolean) => {
    if (expanded) path.expanded = true
    for (;;) {
      api.check()
      path.reads = Number(path.reads || 0) + 1
      route(api, 'range', path, formatOf(source.format))
      const response = await api.mediaPrefix(source.url, deadline, expanded)
      api.check()
      path.mediaHttp = statusCode(response.status) || 0
      const rejected = { issue: Issue.MediaRedirect, http: response.status }
      if (response.redirected) return rejected
      if (!redirectCodes.includes(response.status)) return checkPrefix(response, source, expanded ? 131072 : 4096, android)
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
    const first = await read(false)
    api.check()
    const invalid = (): Result => ({ issue: Issue.MediaBytes, http: Number(path.mediaHttp) })
    if (!first) return invalid()
    if ('issue' in first) return first
    if (!first.inspect) return { ...item, source: { ...source, size: first.size } }
    // An MP4 outside the independent audio set is never passed through.
    // Prove one AAC track and no video, including when HTTP contradicted
    // an audio MIME. One larger read may complete a split initialization.
    let layout = inspectMP4(first.bytes)
    if (layout === 'more' && first.size && first.size > first.bytes.length && deadline - Date.now() > 350) {
      const next = await read(true)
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
    return { ...item, source: { ...source, size: first.size, format: 'm4a' } }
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

const pause = () => new Promise<void>(done => setTimeout(done, 40))
const stale = { issue: Issue.Expiry, http: 0 } as const

// The bridge may cancel a network operation without ever settling its JS
// promise. Share completed values only. A follower has its own bounded wait.
export function mediaDelivery(api: Client) {
  const recent = new WeakMap<Resource, Checks>()
  function previous(resource: Resource, choice: Choice) {
    const checks = recent.get(resource)
    if (checks?.denial && checks.denial.until > Date.now()) return checks.denial.result
    if (expiresAt(resource, choice) <= Date.now() + 60_000) return stale
    const item = checks?.items.get(choice)
    if (item && item.until > Date.now()) return item.result
  }
  async function select(resource: Resource, choice: Choice, deadline: number, path: Shape, retryFormat = true): Promise<Result> {
    const { data, choices } = resource
    const checks: Checks = recent.get(resource) ?? { items: new Map() }
    recent.set(resource, checks)
    function selectPath(t: Choice) {
      path.normalizedN = !!t.context?.normalizedN
      path.selected = t.inspect ? 3 : t.source.format === 'opus' ? 2 : 1
      path.tier = tiers.indexOf(t.quality) + 1
    }
    selectPath(choice)
    const pending = checks.items.get(choice)
    for (let n = 0; pending && !pending.result && pending.until > Date.now() &&
      checks.items.get(choice) === pending && n < 10; n++) {
      await pause()
      api.check()
    }
    const cached = previous(resource, choice)
    if (cached) {
      path.cache = true
      if (cached === checks.denial?.result) Object.assign(path, checks.denial?.path)
      else if (cached === checks.items.get(choice)?.result) Object.assign(path, checks.items.get(choice)?.path)
      return cached
    }
    delete path.cache
    const nonce = api.playbackNonce()
    const version = api.playerConfig(data).clientVersion
    const current = prepare(choice, nonce, version)
    if (!choice.inspect && String(api.coda.device.platform) !== 'android') return current
    // A complete independent AAC file has one native owner. The host
    // rechecks permissions, redirects, duration and media on its own.
    // Do not consume the same Range in the JS bridge before handing it off.
    if (choice.native) {
      api.check()
      const until = Math.min(Date.now() + 10_000, expiresAt(resource, choice) - 60_000)
      if (until <= Date.now()) return stale
      path.native = true
      checks.items.set(choice, { result: current, until, path: { native: true } })
      return current
    }
    const entry: Entry = { until: Date.now() + 400 }
    checks.items.set(choice, entry)
    try {
      let used = choice
      let result = await probe(api, current, deadline, path, data.streamingData)
      api.check()
      // One independent alternate and one MP4 inspection at most, inside
      // the same deadline. Never continue past a refusal or an I/O failure.
      while (retryFormat && !used.inspect && 'issue' in result && result.issue === Issue.MediaBytes &&
          [200, 206].includes(result.http) && deadline - Date.now() > 350) {
        if (checks.denial && checks.denial.until > Date.now()) break
        const eligible = choices.filter(t => t.quality === choice.quality && t.trackId === choice.trackId &&
          t.language === choice.language && t.variant === choice.variant && t.drc === choice.drc && t.voiceBoost === choice.voiceBoost &&
          t.source.url !== choice.source.url && t.source.url !== used.source.url &&
          expiresAt(resource, t) > Date.now() + 60_000)
        const independent = used === choice && (eligible.find(t => !t.inspect && t.source.format !== choice.source.format) ??
          eligible.find(t => !t.inspect && t.itag && choice.itag && t.itag !== choice.itag))
        const other = independent || eligible.find(t => t.inspect)
        if (!other) break
        path.fallback = true
        selectPath(other)
        route(api, 'retry', path, formatOf(other.source.format), result.issue)
        used = other
        result = await probe(api, prepare(other, nonce, version), deadline, path, data.streamingData)
        api.check()
        if ('issue' in result) result.alternate = true
      }
      const proof: Shape = { redirects: path.redirects || 0, selected: path.selected, normalizedN: path.normalizedN,
        fallback: !!path.fallback, videoTrack: !!path.videoTrack }
      if ('issue' in result && result.issue === Issue.MediaDenied) {
        // Apply an explicit refusal across this response, even if the
        // request was slower than another caller's format check.
        checks.denial = { result, path: proof, until: Date.now() + 10_000 }
      }
      if (checks.denial && checks.denial.until > Date.now()) return checks.denial.result!
      if (!('issue' in result) && expiresAt(resource, used) <= Date.now() + 60_000) {
        return used === choice ? stale : { ...stale, alternate: true }
      }
      if (!('issue' in result) || result.issue === Issue.MediaBytes || result.issue === Issue.VideoTrack || result.http === 410) {
        entry.until = Math.min(Date.now() + 10_000, expiresAt(resource, used) - 60_000)
        entry.result = result
        entry.path = proof
      }
      return result
    } finally {
      if (!entry.result && checks.items.get(choice) === entry) checks.items.delete(choice)
    }
  }
  return { previous, select }
}
