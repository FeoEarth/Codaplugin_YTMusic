import type { AudioSource, CodaResponse } from '../sdk/coda'
import type { Choice } from './audio'
import { expiresAt, type Resource } from './resource'
import type { Client } from './client'
import { Issue, mediaURL } from './delivery'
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
async function checkPrefix(response: CodaResponse, source: AudioSource): Promise<AudioSource | undefined> {
  if (response.redirected || ![200, 206].includes(response.status)) return
  const encoding = response.headers.get('Content-Encoding')
  const mime = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if (encoding && encoding.toLowerCase() !== 'identity') return
  const types = source.format === 'opus' ? ['audio/webm', 'application/webm'] : ['audio/mp4', 'audio/x-m4a', 'application/mp4']
  if (mime && !types.includes(mime) && !['application/octet-stream', 'binary/octet-stream'].includes(mime)) return
  const bytes = await response.bytes()
  const length = response.headers.get('Content-Length')
  if (bytes.length < 12 || length != null && (!/^\d+$/.test(length) || Number(length) !== bytes.length)) return
  let size = source.size
  if (response.status === 206) {
    const range = /^bytes 0-(\d+)\/(\d+|\*)$/i.exec(response.headers.get('Content-Range') || '')
    if (!range || bytes.length > 4096 || Number(range[1]) + 1 !== bytes.length) return
    // A partial response's Content-Length only describes the piece.
    // Take the whole file size from the verified range, never the chunk.
    if (range[2] !== '*') {
      const total = Number(range[2])
      if (!Number.isSafeInteger(total) || total < bytes.length || size && total !== size) return
      size = total
    }
    if (bytes.length !== Math.min(4096, size ?? 4096)) return
  } else {
    if (size && size !== bytes.length || response.headers.get('Content-Range')) return
    size = bytes.length
  }
  const recognized = source.format === 'm4a'
    ? bytes[4] === 102 && bytes[5] === 116 && bytes[6] === 121 && bytes[7] === 112
    : source.format === 'opus' && bytes[0] === 26 && bytes[1] === 69 && bytes[2] === 223 && bytes[3] === 163
  if (recognized) return size === source.size ? source : { ...source, size }
}

async function probe(api: Client, item: Ready, deadline: number): Promise<Result> {
  try {
    const response = await api.mediaPrefix(item.source.url, deadline)
    api.check()
    const source = await checkPrefix(response, item.source)
    if (source) return { ...item, source }
    return { issue: Issue.MediaBytes, http: statusCode(response.status) || 0 }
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

type Entry = { until: number, result?: Result }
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
  async function select(resource: Resource, choice: Choice, deadline: number, retryFormat = true): Promise<Result> {
    const { data, choices } = resource
    const checks: Checks = recent.get(resource) ?? { items: new Map() }
    recent.set(resource, checks)
    const pending = checks.items.get(choice)
    for (let n = 0; pending && !pending.result && pending.until > Date.now() &&
      checks.items.get(choice) === pending && n < 10; n++) {
      await pause()
      api.check()
    }
    const cached = previous(resource, choice)
    if (cached) return cached
    const nonce = api.playbackNonce()
    const version = api.playerConfig(data).clientVersion
    const current = prepare(choice, nonce, version)
    if (String(api.coda.device.platform) !== 'android') return current
    const entry: Entry = { until: Date.now() + 400 }
    checks.items.set(choice, entry)
    try {
      let result = await probe(api, current, deadline)
      api.check()
      let used = choice
      // A successful read of the wrong container can use one independently
      // granted encoding of this track. Never change language, tier or video.
      if (retryFormat && 'issue' in result && result.issue === Issue.MediaBytes &&
          [200, 206].includes(result.http) && deadline - Date.now() > 350) {
        const other = choices.find(t => t.quality === choice.quality && t.trackId === choice.trackId &&
          t.language === choice.language && t.variant === choice.variant && t.drc === choice.drc &&
          t.source.format !== choice.source.format && t.source.url !== choice.source.url &&
          expiresAt(resource, t) > Date.now() + 60_000)
        if (other && !(checks.denial && checks.denial.until > Date.now())) {
          used = other
          result = await probe(api, prepare(other, nonce, version), deadline)
          api.check()
          if ('issue' in result) result.alternate = true
        }
      }
      if ('issue' in result && result.issue === Issue.MediaDenied) {
        // Apply an explicit refusal across this response, even if the
        // request was slower than another caller's format check.
        checks.denial = { result, until: Date.now() + 10_000 }
      }
      if (checks.denial && checks.denial.until > Date.now()) return checks.denial.result!
      if (!('issue' in result) && expiresAt(resource, used) <= Date.now() + 60_000) {
        return used === choice ? stale : { ...stale, alternate: true }
      }
      if (!('issue' in result) || result.issue === Issue.MediaBytes || result.http === 410) {
        entry.until = Math.min(Date.now() + 10_000, expiresAt(resource, used) - 60_000)
        entry.result = result
      }
      return result
    } finally {
      if (!entry.result && checks.items.get(choice) === entry) checks.items.delete(choice)
    }
  }
  return { previous, select }
}
