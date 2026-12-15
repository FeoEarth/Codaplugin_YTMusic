// Developer-side, offline. The export may contain other plugins and user
// data. Do not echo raw values, parse exceptions, hosts, spans or payloads.
import { readFileSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { unzipSync } from 'fflate'

export function decode(code) {
  if (!Number.isInteger(code) || code < -999 || code > 999) return
  const n = -code
  if (600 <= n && n < 632) {
    const mask = (n - 600) % 16
    return { issue: n < 616 ? 923 : 920, mp4Candidate: !!(mask & 1), audioAllowed: !!(mask & 2),
      instream: !!(mask & 4), breakService: !!(mask & 8), phase: 'ad-gate' }
  }
  if (632 <= n && n < 648) {
    const mask = (n - 632) % 8
    return { issue: n < 640 ? 922 : 934, mp4Candidate: !!(mask & 1), audioAllowed: !!(mask & 2),
      signatureConfigured: !!(mask & 4), phase: 'selection' }
  }
  if (700 <= n && n < 760 && n % 10 < 8) {
    return { issue: 936 + Math.floor((n - 700) / 10), format: ['unknown', 'aac', 'opus', 'mp4'][n % 10 % 4],
      fallback: n % 10 >= 4, phase: 'media' }
  }
  if (900 <= code && code <= 942) return { issue: code }
}

export function summarize(zip) {
  const max = 16 * 1024 * 1024
  let found = 0
  const data = unzipSync(zip, { filter: f => f.name === 'coda.jsonl' && ++found === 1 && f.originalSize <= max })
  const bytes = data['coda.jsonl']
  if (found !== 1 || !bytes || bytes.length > max) throw Error()
  const calls = []
  for (const line of Buffer.from(bytes).toString().split('\n')) {
    if (!line.trim()) continue
    const { plugin: p, elapsedMs } = JSON.parse(line)
    if (p?.id !== 'youtube-music' || p.member !== 'playback.audio@1.getAudioSource' ||
        !['Transfer', 'QuickJS', 'Call'].includes(p.stage)) continue
    const host = p.stage === 'Transfer' && typeof p.host === 'string' ? p.host : ''
    const target = !host ? undefined : ['music.youtube.com', 'youtubei.googleapis.com'].includes(host)
      ? 'player' : /(^|\.)googlevideo\.com$/i.test(host) ? 'cdn' : 'other'
    calls.push({ stage: p.stage, target, ms: Number.isInteger(elapsedMs) && elapsedMs >= 0 && elapsedMs <= 300000 ? elapsedMs : undefined,
      http: Number.isInteger(p.http) && p.http >= 100 && p.http < 600 ? p.http : undefined, result: decode(p.businessCode) })
  }
  return calls
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const path = process.argv[2]
    if (!statSync(path).isFile() || statSync(path).size > 16 * 1024 * 1024) throw Error()
    console.log(JSON.stringify(summarize(readFileSync(path)), null, 2))
  } catch {
    console.error('Expected a Coda export ZIP with one coda.jsonl up to 16 MiB.')
    process.exitCode = 1
  }
}
