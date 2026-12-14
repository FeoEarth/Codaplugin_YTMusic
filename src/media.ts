import type { AudioSource, CodaResponse } from '../sdk/coda'
import type { Choice } from './audio'
import type { Client } from './client'
import { Issue, mediaURL } from './delivery'
import { statusCode } from './diagnostics'
import { type Raw, errorCode } from './tree'

type Ready = { source: AudioSource, cpn?: string }
type Result = Ready | { issue: Issue, http: number }

function prepare(api: Client, choice: Choice, nonce: string): Ready {
  const { context, source } = choice
  if (!context) return { source }
  const cpn = context.addNonce && /^[\w-]{16}$/.test(nonce) ? nonce : undefined
  const url = source.url + (context.addVersion ? '&cver=' + api.playerVersion : '') + (cpn ? '&cpn=' + cpn : '')
  return mediaURL(url) ? { source: { ...source, url }, cpn } : { source }
}

// Byte zero must be the beginning of the selected container. This rejects
// HTML, truncated ranges and unexpected objects. It does not prove decoding.
async function checkPrefix(response: CodaResponse, source: AudioSource): Promise<AudioSource | undefined> {
  if (response.redirected || ![200, 206].includes(response.status)) return
  const bytes = await response.bytes()
  if (bytes.length < 12) return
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
    if (size && size < bytes.length) return
  } else if (size && size !== bytes.length) return
  const recognized = source.format === 'm4a'
    ? bytes[4] === 102 && bytes[5] === 116 && bytes[6] === 121 && bytes[7] === 112
    : source.format === 'opus' && bytes[0] === 26 && bytes[1] === 69 && bytes[2] === 223 && bytes[3] === 163
  if (recognized) return size === source.size ? source : { ...source, size }
}

async function probe(api: Client, item: Ready): Promise<Result> {
  try {
    const response = await api.mediaPrefix(item.source.url)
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

// Player responses belong to a single Client. Retain completed checks
// only, never a pending native promise that a cancelled call can strand.
export function mediaDelivery(api: Client) {
  const recent = new WeakMap<Raw, { until: number, choice: Choice, result: Result }>()
  function previous(data: Raw, choice: Choice) {
    const hit = recent.get(data)
    if (!hit || hit.until <= Date.now()) return
    if ('issue' in hit.result && hit.result.issue === Issue.MediaDenied) return hit.result
    if (hit.choice.source.url === choice.source.url && hit.choice.quality === choice.quality) return hit.result
  }
  async function select(data: Raw, choice: Choice, choices: Choice[]): Promise<Result> {
    const cached = previous(data, choice)
    if (cached) return cached
    const nonce = api.playbackNonce()
    const current = prepare(api, choice, nonce)
    if (String(api.coda.device.platform) !== 'android') return current
    let result = await probe(api, current)
    api.check()
    // Try one alternate container at the same tier only after a successful
    // transport with nonconforming bytes. Never retry a refusal or timeout.
    if ('issue' in result && result.issue === Issue.MediaBytes && [200, 206].includes(result.http)) {
      const alternate = choices.find(t => t.quality === choice.quality && t.trackId === choice.trackId &&
        t.source.format !== choice.source.format && t.source.url !== choice.source.url)
      if (alternate) {
        result = await probe(api, prepare(api, alternate, nonce))
        api.check()
      }
    }
    if (!('issue' in result) || result.issue === Issue.MediaDenied || result.issue === Issue.MediaBytes) {
      recent.set(data, { until: Date.now() + 10_000, choice, result })
    }
    return result
  }
  return { previous, select }
}
