// Developer-side, offline. The export may contain other plugins and user
// data. Do not echo raw values, parse exceptions, hosts, spans or payloads.
import { readFileSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { unzipSync } from 'fflate'

export function decode(code) {
  if (!Number.isInteger(code) || code < -999 || code > 999) return
  const n = -code
  if (n >= 310 && n <= 317) return { issue: 937, http: 403, phase: 'continuation', renewed: n >= 314,
    format: ['unknown', 'aac', 'opus', 'mp4'][(n - 310) % 4] }
  if (600 <= n && n < 632) {
    const mask = (n - 600) % 16
    return { issue: n < 616 ? 923 : 920, mp4Candidate: !!(mask & 1), audioAllowed: !!(mask & 2),
      instream: !!(mask & 4), breakService: !!(mask & 8), phase: 'ad-gate' }
  }
  if (632 <= n && n < 664) {
    const mask = (n - 632) % 8
    return { issue: (n - 632) % 16 < 8 ? 922 : 934, ...(n >= 648 && { separateAd: true }),
      mp4Candidate: !!(mask & 1), audioAllowed: !!(mask & 2), signatureConfigured: !!(mask & 4), phase: 'selection' }
  }
  if (n >= 671 && n <= 689 && n % 10 >= 1) {
    return { issue: n < 680 ? 923 : 920, phase: 'ad-gate', audioAllowed: true, instream: n % 10 <= 6,
      hold: ['placement', 'layout', 'no-skip', 'timing', 'identity', 'pairing', 'scheduled', 'other-slot', 'configuration'][n % 10 - 1] }
  }
  if ((400 <= n && n < 560 || 700 <= n && n < 860) && n % 100 < 60 && n % 10 < 8) {
    return { issue: 936 + Math.floor(n % 100 / 10), ...(n < 600 && { normalizedN: true }),
      ...((n >= 800 || n >= 500 && n < 600) && { separateAd: true }),
      format: ['unknown', 'aac', 'opus', 'mp4'][n % 10 % 4],
      fallback: n % 10 >= 4, phase: 'media' }
  }
  if (code === 948 || 900 <= code && code <= 943) return { issue: code }
}

// The Android text export omits JSON fields. Accept only the known
// simplified-Chinese stage names and extract the same minimal evidence.
const stages = new Map([['能力调用', 'Call'], ['脚本执行与等待', 'QuickJS'], ['网络传输', 'Transfer']])
function textRecord(line) {
  const parts = line.split(' · ')
  const stage = stages.get(parts[3])
  if (!stage || parts[2] !== 'playback.audio@1.getAudioSource' || !/(?:^|\s)youtube-music$/.test(parts[0])) return {}
  return { elapsedMs: Number(parts[0].match(/\belapsedMs=(\d+)\b/)?.[1]), plugin: {
    id: 'youtube-music', member: parts[2], stage,
    host: parts.find(x => /^(?:[\w-]+\.)+(?:com|net)$/i.test(x)),
    http: Number(line.match(/ · HTTP (\d{3})(?: · |$)/)?.[1]),
    businessCode: Number(line.match(/ · 业务码 (-?\d{1,3})(?: · |$)/)?.[1])
  } }
}

export function summarize(zip) {
  const max = 16 * 1024 * 1024
  const compressed = zip[0] === 80 && zip[1] === 75
  let bytes = zip
  if (compressed) {
    let found = 0
    const data = unzipSync(zip, { filter: f => f.name === 'coda.jsonl' && ++found === 1 && f.originalSize <= max })
    bytes = data['coda.jsonl']
    if (found !== 1) throw Error()
  }
  if (!bytes || bytes.length > max) throw Error()
  const calls = []
  // Match host events only within the same trace. Other platforms
  // and later retries can share a timestamp. Never print the trace itself.
  const dispatched = new Set()
  for (const line of Buffer.from(bytes).toString().split(/\r?\n/)) {
    if (!line.trim()) continue
    const trace = !compressed && /(?:^|\s)trace=([\w-]{1,128})(?:\s|$)/.exec(line)?.[1]
    if (trace && dispatched.has(trace)) {
      const http = /\bERROR PLAYBACK plugin\.media\.http value=([1-5]\d\d)(?:\s|$)/.exec(line)
      const performance = /\bINFO PERFORMANCE player\.(first_audio|rebuffer)\s/.exec(line)
      if (http) {
        calls.push({ stage: 'HostStatus', http: Number(http[1]) })
      } else if (/\bINFO PLAYBACK media\.range\.confirmed value=206(?:\s|$)/.test(line)) {
        calls.push({ stage: 'HostRange', http: 206 })
      } else if (/\bERROR PLAYBACK player\.error value=2004(?:\s|$)/.test(line)) {
        calls.push({ stage: 'HostOpen', playerError: 2004 })
      } else if (performance) {
        const ms = Number(/\belapsedMs=(\d{1,6})(?:\s|$)/.exec(line)?.[1])
        calls.push({ stage: performance[1] === 'first_audio' ? 'FirstAudio' : 'Rebuffer', ...(ms <= 300000 && { ms }) })
      }
    }
    const { plugin: p, elapsedMs } = compressed ? JSON.parse(line) : textRecord(line)
    if (p?.id !== 'youtube-music' || p.member !== 'playback.audio@1.getAudioSource' ||
        !['Transfer', 'QuickJS', 'Call'].includes(p.stage)) continue
    if (trace && p.stage === 'Call' && / · 能力调用 · OK\s*$/.test(line)) dispatched.add(trace)
    const host = p.stage === 'Transfer' && typeof p.host === 'string' ? p.host : ''
    const target = !host ? undefined : host === 'www.youtube.com' ? 'video-player' : ['music.youtube.com', 'youtubei.googleapis.com'].includes(host)
      ? 'player' : /(^|\.)googlevideo\.com$/i.test(host) ? 'cdn' : 'other'
    calls.push({ stage: p.stage, target, ms: Number.isInteger(elapsedMs) && elapsedMs >= 0 && elapsedMs <= 300000 ? elapsedMs : undefined,
      http: Number.isInteger(p.http) && p.http >= 100 && p.http < 600 ? p.http : undefined, result: decode(p.businessCode) })
  }
  if (!compressed && !calls.length) throw Error()
  return calls
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const path = process.argv[2]
    if (!statSync(path).isFile() || statSync(path).size > 16 * 1024 * 1024) throw Error()
    console.log(JSON.stringify(summarize(readFileSync(path)), null, 2))
  } catch {
    console.error('Expected a Coda export ZIP with coda.jsonl or a zh-Hans playback TXT, up to 16 MiB.')
    process.exitCode = 1
  }
}
