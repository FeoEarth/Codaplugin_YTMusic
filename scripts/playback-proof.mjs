// Development-only checks. The guest transport and signed URL stay outside
// the decoder. FFmpeg sees one temporary loopback path, never a media URL.
import { mediaURL as isMediaURL, redirectCodes, redirectTarget } from '../src/media-url.ts'
import { normalizeMediaN } from '../src/media-n.ts'
import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const MiB = 1024 * 1024
const rate = 48000
const formats = new Map([['m4a', 'audio/mp4'], ['mp4', 'video/mp4'], ['opus', 'audio/webm']])
const hash = bytes => createHash('sha256').update(bytes).digest()

// Only these locally authored diagnostics can reach the live console.
export class ProofError extends Error {}

export function mediaURL(url) {
  return typeof url === 'string' && isMediaURL(url)
}

// The first request must match the player. Accept only a continuous,
// observed sequence of Location responses ending at the exact media URL.
export function sourceFormat(player, id, url, hops = []) {
  if (hops.length > 3) return
  if (hops.length) {
    const original = hops[0].from
    if (!mediaURL(original)) return
    const seen = new Set([original])
    let current = original
    for (const { from, status, location } of hops) {
      if (from !== current || !redirectCodes.includes(status)) return
      current = redirectTarget(original, current, location)
      if (!current || seen.has(current)) return
      seen.add(current)
    }
    if (current !== url) return
    url = original
  }
  if (!mediaURL(url) || !/^[\w-]{11}$/.test(id) || player?.videoDetails?.videoId !== id ||
      player.playabilityStatus?.status !== 'OK' || player.videoDetails.isAd === true || player.streamingData?.isAd === true) return
  const grant = player.playabilityStatus.audioOnlyPlayability
  if (grant != null && grant.audioOnlyPlayabilityRenderer?.audioOnlyAvailability !== 'FEATURE_AVAILABILITY_ALLOWED') return
  const media = player.streamingData
  const fields = new URL(url).searchParams
  if (fields.has('s') || fields.has('sig') && fields.has('signature') ||
      ['sig', 'signature', 'cver', 'cpn'].some(k => fields.getAll(k).length > 1)) return
  if (!grant && (!(fields.get('sig') || fields.get('signature')) ||
      !(Number(fields.get('expire')) * 1000 > Date.now()) || !fields.get('mime')?.startsWith('audio/'))) return
  for (const f of [...(media?.adaptiveFormats || []), ...(media?.formats || [])]) {
    if (f.isAd === true || f.isAdFormat === true) continue
    const form = new URLSearchParams(f.signatureCipher || f.signature_cipher || f.cipher || '')
    let base = f.url || form.get('url')
    if (!mediaURL(base)) continue
    const raw = new URL(base).searchParams
    if (raw.getAll('n').length > 1) continue
    if (!url.startsWith(base)) {
      const protectedKeys = (raw.get('sparams') || '').split(',')
      if (raw.get('c') !== 'WEB_REMIX' || raw.getAll('n').length !== 1 ||
          protectedKeys.includes('n') || raw.get('lsparams')?.split(',').includes('n') ||
          !['id', 'expire', 'itag', 'mime'].every(k => raw.get(k) && protectedKeys.includes(k)) ||
          !(fields.get('sig') || fields.get('signature')) || !f.itag) continue
      base = normalizeMediaN(base)
      if (!url.startsWith(base)) continue
    }
    const suffix = url.slice(base.length)
    if (!/^(?:&(?:sig|signature)=[\w.%~-]+)?(?:&cver=[\d.]+)?(?:&cpn=[\w-]{16})?$/.test(suffix)) continue
    if (/^&sig(?:nature)?=/.test(suffix) && !['s', 'signature', 'sig'].some(k => form.has(k))) continue
    if (fields.has('itag') && f.itag != null && fields.get('itag') !== String(f.itag)) continue
    if ([false, 'false'].includes(f.audioTrack?.audioIsDefault)) continue
    if (fields.has('mime') && fields.get('mime') !== f.mimeType?.split(';')[0].trim()) continue
    return f
  }
}

// A new host read starts at the exact URL returned by the plugin.
// Recheck every Location before repeating that same public GET range.
export async function readMediaRange(url, start, end, phase, size, request) {
  if (!mediaURL(url)) throw new ProofError('Invalid media URL')
  const visited = new Set([url])
  let target = url
  for (;;) {
    const response = await request(target, start, end, phase, size)
    if (!redirectCodes.includes(response.status)) {
      const total = rangeBytes(response, start, end, size)
      return { ...response, total }
    }
    const next = redirectTarget(url, target, response.location)
    if (!next || visited.has(next) || visited.size >= 4) throw new ProofError('Unconfirmed media redirect')
    visited.add(next)
    target = next
  }
}

export function rangeBytes({ status, contentRange, media }, start, end, size) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(contentRange)
  const total = Number(match?.[3])
  if (status !== 206 || !Number.isSafeInteger(total) || total <= start || size != null && total !== size ||
      Number(match[1]) !== start || Number(match[2]) !== Math.min(end, total - 1) ||
      media.length !== Number(match[2]) - start + 1) throw new ProofError('Invalid media range')
  return total
}

export function fullMetadata(song, player, track, size, hops = []) {
  const f = sourceFormat(player, song.id, track.url, hops)
  const ms = Number(player?.videoDetails?.lengthSeconds) * 1000
  const duration = Number(f?.approxDurationMs ?? track.durationMs ?? ms)
  const mime = f?.mimeType?.split(';')[0].trim().toLowerCase()
  const mp4 = track.format === 'm4a' && (['audio/m4a', 'audio/x-m4a'].includes(mime) ||
    ['video/mp4', 'application/mp4'].includes(mime) && player.playabilityStatus.audioOnlyPlayability &&
      /\bmp4a\.40\.(?:2|5|29)\b/i.test(f.mimeType))
  if (!f || !formats.has(track.format) || (!mp4 && formats.get(track.format) !== mime) ||
      player.videoDetails.isLive || player.videoDetails.isUpcoming ||
      !Number.isSafeInteger(size) || size <= 0 || size > 64 * MiB ||
      [track.size, f.contentLength].some(x => x != null && Number(x) !== size) ||
      !Number.isSafeInteger(ms) || ms <= 0 || !Number.isSafeInteger(duration) || duration < 12_000 || duration > 900_000 ||
      [ms, song.durationMs, track.durationMs].some(x => x != null && !(Math.abs(x - duration) <= 1000))) {
    throw new ProofError('Missing, inconsistent or out-of-bounds metadata')
  }
  return { size, format: track.format, duration, tolerance: f.approxDurationMs != null ? 250 : 1000 }
}

// Serve only this one object to one FFmpeg process. A new reader, URL,
// decoder and socket for each seek prevent reuse of earlier downloads.
// Serialize upstream reads so an error or denial stops all later requests.
async function decode({ size, format, duration }, read, skip = 0) {
  const path = '/' + randomBytes(24).toString('hex')
  const starts = []
  let pending = Promise.resolve(), failed = false, requests = 0
  const server = createServer((req, res) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
    const start = Number(range?.[1]), end = Number(range?.[2] || size - 1)
    if (req.method !== 'GET' || req.url !== path || !Number.isSafeInteger(start) || start < 0 ||
        !Number.isSafeInteger(end) || start > end || end >= size || ++requests > 32) {
      res.writeHead(400).end()
      return
    }
    pending = pending.then(async () => {
      if (failed || res.destroyed) return res.destroy()
      res.writeHead(206, { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
        'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', Connection: 'close' })
      for (let pos = start; pos <= end && !res.destroyed;) {
        const chunk = !skip ? MiB : pos === 0 ? 65536 : MiB / 2
        const last = Math.min(end, pos + chunk - 1)
        const bytes = await read(pos, last)
        if (bytes.length !== last - pos + 1) throw Error()
        if (res.destroyed) return
        if (pos === start) starts.push(start)
        await new Promise(resolve => res.write(bytes, resolve))
        pos = last + 1
        // Let the decoder close a satisfied request before the next CDN read.
        if (skip && pos <= end) await delay(20)
      }
      res.end()
    }).catch(() => { failed = true; res.destroy() })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const uri = 'http://127.0.0.1:' + server.address().port + path
    const { stdout } = await run('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-max_alloc', String(64 * MiB),
      '-protocol_whitelist', 'http,tcp', '-probesize', '65536', '-analyzeduration', '500000', '-threads', '1',
      ...(skip ? ['-ss', String(skip / 1000)] : []), '-f', format === 'opus' ? 'matroska' : 'mov',
      ...(format === 'opus' ? [] : ['-enable_drefs', '0', '-use_absolute_path', '0']),
      '-vn', '-sn', '-dn', '-c:a', format === 'opus' ? 'opus' : 'aac', '-i', uri,
      '-map', '0:a:0', ...(skip ? ['-t', '2'] : []),
      '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'], {
      encoding: 'buffer', maxBuffer: ((skip ? 2000 : duration) + 1000) * rate / 500,
      timeout: skip ? 45000 : 30000, killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
    }).catch(() => { throw new ProofError(skip ? 'Seek decode failed' : 'Full decode failed') })
    if (stdout.length % 2 || !stdout.some(x => x)) throw new ProofError('Empty or silent PCM')
    return { pcm: stdout, starts }
  } finally {
    server.close()
    server.closeAllConnections()
    await pending
    if (failed) throw new ProofError('Range read failed')
  }
}

// Compare the centre second against the full decode, allowing small decoder
// priming and resampling differences. Silence cannot prove a seek position.
function sameWindow(full, sample, ms) {
  const from = rate / 2, to = from + rate
  let energy = 0
  for (let i = from; i < to; i += 53) energy += sample.readInt16LE(i * 2) ** 2
  if (!energy) return false
  const target = ms * rate / 1000
  for (let offset = target - rate / 10; offset <= target + rate / 10; offset++) {
    let error = 0
    for (let i = from; i < to; i += 53) {
      error += (sample.readInt16LE(i * 2) - full.readInt16LE((offset + i) * 2)) ** 2
      if (error > energy * 0.05) break
    }
    if (error <= energy * 0.05) return true
  }
  return false
}

// The transport must verify each 206 and the exact total before returning
// bytes. Read the complete object only AFTER both independent decoder seeks.
export async function fullPlayback(meta, read) {
  const { size, duration, tolerance } = meta
  const seeks = [], ranges = []
  for (const [direction, fraction] of [['forward', 0.7], ['backward', 0.3]]) {
    let budget = 8 * MiB
    const ms = Math.round(duration * fraction)
    const { pcm, starts } = await decode(meta, async (start, end) => {
      budget -= end - start + 1
      if (budget < 0 || ranges.length >= 40) throw Error()
      const bytes = await read(start, end, direction)
      ranges.push({ start, end, digest: hash(bytes) })
      return bytes
    }, ms)
    // Reject linear reads and index-only probes. Require a fresh request
    // near the target and two seconds of PCM for each direction.
    const offset = starts.findLast(x => Math.abs(x / size - fraction) < 0.25)
    if (!offset || Math.abs(pcm.length / 2 - 2 * rate) > rate / 10) throw new ProofError('Unconfirmed ' + direction + ' seek')
    seeks.push({ ms, pcm, offset })
  }
  if (seeks[0].offset <= seeks[1].offset) throw new ProofError('No backward range')
  const media = await read(0, size - 1, 'full')
  if (media.length !== size || !ranges.every(r => r.digest.equals(hash(media.subarray(r.start, r.end + 1))))) {
    throw new ProofError('Object changed')
  }
  const { pcm } = await decode(meta, (start, end) => media.subarray(start, end + 1))
  if (Math.abs(pcm.length / 2 - duration * rate / 1000) > tolerance * rate / 1000) throw new ProofError('Incomplete duration')
  if (!seeks.every(s => sameWindow(pcm, s.pcm, s.ms))) throw new ProofError('Seek audio differs')
  return { pcm, ranges: ranges.length }
}
