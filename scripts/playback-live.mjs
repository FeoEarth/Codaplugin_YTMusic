// Real, anonymous Music search -> packaged plugin -> CDN Range -> PCM.
// No account state or media files. No curl auto-follow, signed URLs in argv or URL logging.
import { redirectCodes } from '../src/media-url.ts'
import { normalizeMediaN } from '../src/media-n.ts'
import { execFile, spawnSync } from 'node:child_process'
import { host, reply, manifest } from '../test/host.mjs'
import { guest } from './guest.mjs'
import { fullMetadata, fullPlayback, mediaURL, ProofError, rangeBytes, readMediaRange, sourceFormat } from './playback-proof.mjs'

const render = process.argv.includes('--play')
const full = process.argv.includes('--full')
const platform = process.env.YTM_PLATFORM || 'android'
const requested = process.env.YTM_VIDEO_ID
if (!['android', 'ios', 'macos'].includes(platform) || requested != null && !/^[\w-]{11}$/.test(requested) ||
    process.argv.slice(2).some(x => !['--play', '--full'].includes(x))) throw Error('Invalid probe options')
const tools = render ? ['curl', 'ffmpeg', 'ffplay'] : ['curl', 'ffmpeg']
for (const tool of tools) {
  if (spawnSync(tool, [tool === 'curl' ? '--version' : '-version'], { stdio: 'ignore' }).status !== 0) {
    console.error('Missing tool:', tool)
    process.exit(1)
  }
}

let stopped = false, prefixes = 0, verified = 0, calls = 0, matches = 0, resolved = 0
let attempts = 0, reads = 0, decodes = 0, outputs = 0
let selected, player, prefix, hops = []

function stop() {
  stopped = true
  throw Object.assign(Error('Media transport'), { code: 'network' })
}

async function request(url, start, end, phase, size) {
  if (stopped || !mediaURL(url) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < 0 || end < start || end >= 64 * 1024 * 1024) stop()
  const limit = end - start + 1
  const seconds = phase === 'prefix' ? (platform === 'ios' ? 2 : 3.5) : phase === 'full' ? 90 : 12
  const agent = platform === 'android' ? ['--user-agent', 'Coda Android', '-H', 'Accept-Encoding: identity'] :
    platform === 'ios' ? ['-H', 'Accept-Encoding: identity', '-H', 'Icy-MetaData: 1'] : []
  attempts++
  const { out, code } = await new Promise(resolve => {
    const proc = execFile('curl', ['-q', '-s', '--globoff', '--config', '-', '--proto', '=https', ...agent,
      '--range', start + '-' + end, '--max-filesize', String(limit), '--max-time', String(seconds),
      '-w', '\nCoda-HTTP:%{http_connect}%{http_code}\n%header{content-range}\n%header{content-type}\n' +
        '%header{content-length}\n%header{content-encoding}\n%header{etag}\n%header{location}'],
    { encoding: 'buffer', timeout: seconds * 1000 + 500, killSignal: 'SIGKILL', maxBuffer: limit + 18432 },
    (err, out) => resolve({ out, code: err ? Number(err.code) || -1 : 0 }))
    proc.stdin.on('error', () => {})
    proc.stdin.end('url = ' + JSON.stringify(url) + '\n')
  })
  const at = out?.lastIndexOf('\nCoda-HTTP:') ?? -1
  if (at < 0) stop()
  const [line, contentRange, type, length, encoding, etag, location] = out.subarray(at + 1).toString().split('\n')
  const codes = line.match(/^Coda-HTTP:(\d{3})(\d{3})$/)
  const connect = Number(codes?.[1] || 0), status = Number(codes?.[2] || 0)
  console.log('  CDN', phase, 'CONNECT', connect, 'HTTP', status, 'curl', code)
  if (!codes || !status || connect && connect !== 200) stop()
  if (!code && redirectCodes.includes(status)) {
    return { status, location }
  }
  if (status !== 206) {
    if (phase === 'prefix' && status >= 300) {
      const renewable = status === 403 && (platform === 'ios' || platform === 'android' && start === 888832 && prefix?.status === 206)
      stopped = !renewable && ![404, 408, 410, 416, 500, 502, 503, 504].includes(status)
      return { status, media: Buffer.alloc(0) }
    }
    stop()
  }
  if (code) stop()
  const headers = { 'Content-Range': contentRange, 'Content-Type': type, 'Content-Length': length || undefined,
    'Content-Encoding': encoding, ETag: etag }
  const result = { status, start, media: out.subarray(0, at), contentRange, headers }
  if (phase === 'prefix') {
    try { result.total = rangeBytes(result, start, end, size) } catch { stop() }
  }
  if (prefix) {
    const offset = prefix.start ?? 0
    const from = Math.max(offset, start), to = Math.min(offset + prefix.media.length, end + 1)
    if (from < to && !result.media.subarray(from - start, to - start).equals(prefix.media.subarray(from - offset, to - offset))) stop()
  }
  return result
}

async function range(url, start, end, phase, size) {
  const result = await readMediaRange(url, start, end, phase, size, request)
  reads++
  return result
}

const stdio = ['pipe', 'pipe', 'ignore']
async function check(track, song) {
  if (platform === 'android') {
    // This anonymous transport models the host's first bounded read.
    // It cannot establish that Android MediaExtractor accepts the object.
    const head = await range(track.url, 0, 4095, 'verify', prefix?.total ?? track.size)
    if (track.format === 'm4a' ? head.media.toString('ascii', 4, 8) !== 'ftyp' :
      head.media.length < 4 || head.media.readUInt32BE(0) !== 0x1a45dfa3) throw new ProofError('Wrong container')
    prefix ??= head
  }
  if (full) {
    const size = prefix?.total ?? track.size ?? (await range(track.url, 0, 4095, 'size')).total
    const meta = fullMetadata(song, player, track, size, hops)
    const result = await fullPlayback(meta, async (start, end, phase) =>
      (await range(track.url, start, end, phase, size)).media)
    console.log('  complete bytes', size, 'expected ms', meta.duration, 'mono frames', result.pcm.length / 2,
      'cold seek ranges', result.ranges, 'forward and backward PCM matched')
    return result.pcm
  }
  const { media } = await range(track.url, 0, 524287, 'sample', prefix?.total ?? track.size)
  const pcm = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'pipe', '-f',
    track.format === 'opus' ? 'matroska' : 'mov', '-i', 'pipe:0', '-map', '0:a:0', '-t', '3',
    '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'], { input: media, stdio, timeout: 9000 })
  const frames = (pcm.stdout?.length || 0) / 2
  const valid = pcm.status === 0 && frames >= 96000 && pcm.stdout.some(x => x)
  console.log('  sample bytes', media.length, 'mono frames', frames, 'decode', valid)
  if (valid) return pcm.stdout
}

const app = host(async call => {
  if (stopped) stop()
  if (call.path === '/videoplayback') {
    const expanded = call.headers.Range === 'bytes=0-131071'
    // An alternate after a failed container check must start with
    // another URL found in this exact player response.
    const seek = /^bytes=([1-9]\d*)-(\d+)$/.exec(call.headers.Range)
    const start = Number(seek?.[1] || 0)
    const ios = platform === 'ios'
    const window = platform === 'android' && start === 888832
    const follow = expanded || window || ios && seek
    if (follow && (prefix?.status !== 206 || app.calls.at(-2)?.url !== call.url)) stop()
    if (!follow && prefix && sourceFormat(player, selected, call.url)) hops = []
    const file = sourceFormat(player, selected, call.url, hops)
    const end = window ? Math.min(prefix.total - 1, start + 262143) : expanded ? 131071 : start + 4095
    if (seek && (platform === 'macos' || !window && start > 262144 || window && prefix.total <= 1048576 ||
        start % 4096 || Number(seek[2]) !== end)) stop()
    if (ios && (call.headers.Accept !== '*/*' || call.headers['Accept-Encoding'] !== 'identity' ||
        call.headers['Icy-MetaData'] !== '1')) stop()
    if (!file || call.method !== 'GET' || call.cookies !== false || call.redirect !== 'manual' ||
        call.userAgent !== (platform === 'android' ? 'Coda Android' : undefined) ||
        Object.keys(call.headers).length !== (ios ? 4 : 1) || !expanded && !seek && call.headers.Range !== 'bytes=0-4095' ||
        platform === 'macos' && !/^(application|video)\/mp4/.test(file.mimeType) ||
        ios && !/^(audio|application|video)\/mp4/.test(file.mimeType)) stop()
    prefixes++
    const fields = new URL(call.url).searchParams
    console.log('  offset', start, 'Music', fields.get('c') === 'WEB_REMIX', 'client version', fields.has('cver'), 'playback nonce', fields.has('cpn'))
    if (!follow) prefix = undefined
    const answer = await request(call.url, start, end, 'prefix', prefix?.total)
    if (redirectCodes.includes(answer.status)) {
      if (!answer.location || hops.length >= 3) stop()
      hops.push({ from: call.url, status: answer.status, location: answer.location })
      return reply('', answer.status, { Location: answer.location })
    }
    prefix = answer
    if (answer.status === 206) reads++
    return reply(prefix.media, prefix.status, prefix.headers)
  }
  if (!['search', 'music/get_queue', 'player'].includes(call.path)) stop()
  if (requested && call.path !== 'player' && (call.path !== 'music/get_queue' ||
      call.json.videoIds?.length !== 1 || call.json.videoIds[0] !== requested)) stop()
  if (call.path === 'player' && (!selected || selected !== call.json.videoId ||
      !['WEB_REMIX', 'WEB'].includes(call.json.context?.client?.clientName) || call.json.isAudioOnly !== true)) stop()
  let response
  try { response = await guest(call) } catch { stop() }
  const { data, status } = response
  if (status !== 200 || !data || data.error) stopped = true
  if (call.path === 'player') {
    calls++
    player = data
    hops = []
    prefix = undefined
    const details = data?.videoDetails
    const statusOK = data?.playabilityStatus?.status === 'OK'
    const matched = details?.videoId === selected
    if (matched) matches++
    console.log('Player', calls, 'HTTP', status, 'OK', statusOK, 'matched', matched,
      'params', !!call.json.params, 'poll', !!data?.playabilityStatus?.liveStreamability, 'finite', !!Number(details?.lengthSeconds),
      'slots', data?.adSlots?.length || 0, 'breaks', data?.adPlacements?.length || 0)
    if (!statusOK) stopped = true
    if (statusOK && !matched) stop()
  }
  return reply(data, status)
}, { platform })
const audio = app.caps['playback.audio@1']
try {
  const search = app.caps['search@1']
  const query = requested ? 'https://music.youtube.com/watch?v=' + requested : 'video: Audio Library instrumental music'
  const { items } = await search.searchSongs(query, requested ? 1 : 12, 0)
  if (requested && (items.length !== 1 || items[0].id !== requested)) throw Error()
  console.log('Guest', platform, manifest.version, full ? 'full' : 'sample', 'exact selection', !!requested, 'video results', items.length)
  for (const song of items) {
    const start = Date.now()
    selected = song.id
    player = prefix = undefined
    try {
      const track = await audio.getAudioSource(song, 'exhigh')
      const original = sourceFormat(player, selected, track.url, hops)
      if (!original || !['m4a', 'opus'].includes(track.format)) throw Error()
      if (prefix) {
        if (app.calls.at(-1)?.url !== track.url || prefix.status !== 206) throw Error()
        verified++
      } else if (platform === 'android') {
        const prepared = app.logs.findLast(row => row[0] === 'YTM route' && row[2] === 'prepared')
        if (!prepared || prepared[4] !== 'native' || JSON.parse(prepared[6]).native !== true ||
            track.format !== 'm4a' || !track.size || !track.durationMs || hops.length) throw Error()
        console.log('  Android native AAC, no plugin prefix')
      }
      resolved++
      const options = await audio.qualityOptions(song)
      const permitted = options.filter(o => !o.restriction)
      if (!permitted.some(o => o.quality === track.quality) || original !== sourceFormat(player, selected, track.url, hops)) throw Error()
      const form = new URLSearchParams(original.signatureCipher || original.signature_cipher || original.cipher || '')
      const base = form.get('url') || original.url
      const first = hops[0]?.from ?? track.url
      const normalized = !first.startsWith(base)
      const restored = form.has('s') && first.startsWith((normalized ? normalizeMediaN(base) : base) +
        '&' + (form.get('sp') || 'signature') + '=')
      console.log('  eligible tiers', permitted.length, 'format', track.format, 'resolution ms', Date.now() - start, 'unpacked', restored, 'normalized n', normalized, 'redirects', hops.length)
      // Never replace a selected descriptor after a read or decode failure.
      let pcm
      try { pcm = await check(track, song) } catch (e) {
        console.log('  verification failed', e instanceof ProofError ? e.message : 'Media transport')
      }
      if (!pcm) break
      decodes++
      if (render) {
        const play = spawnSync('ffplay', ['-v', 'quiet', '-autoexit', '-nodisp', '-f', 's16le', '-ar', '48000', '-i', 'pipe:0'],
          { input: pcm, stdio, timeout: 9000 + Math.ceil(pcm.length / 96) })
        console.log('  local ffplay exit', play.status)
        if (play.status === 0) outputs++
      }
      break
    } catch (e) {
      if (!['network', 'no-stream', 'membership-required', 'region-blocked', 'auth-required',
        'verification-required', 'refused', 'rate-limited', 'not-found'].includes(e.code)) throw e
      const s = e.details?.structure
      console.log('  limited', Number(e.details?.issue || e.details?.code) || 0, 'export', Number(e.details?.code) || 0)
      if (s) console.log('  AAC/Opus/MP4/mixed', s.aac, s.opus, s.mp4, s.muxed,
        'in-stream/breaks', s.instream, s.breaks, 'preview overlays', s.previews, 'separate audio', s.separateAd === true, 'normalized n', !!s.normalizedN,
        'signatures held/unresolved/unpacked', s.cipherHeld, s.cipherUnresolved, s.unpacked)
      if (e.code === 'verification-required') {
        console.log('  verification notice', app.logs.some(row => row[0].startsWith('[913]')))
      }
      if (stopped || resolved || attempts || e.code !== 'no-stream' || e.details?.code === 917) break
    }
  }
} catch {
  console.error('FAIL public playback probe')
  process.exitCode = 1
} finally {
  app.dispose()
  console.log('Player requests', calls, 'matched', matches, 'prefix requests', prefixes, 'prefix checks passed', verified,
    'descriptors', resolved, 'CDN requests', attempts, 'verified ranges', reads, full ? 'full PCM + both seeks' : 'PCM samples',
    decodes, 'local ffplay completions', render ? outputs : 'not requested')
  console.log('FFmpeg only. Native Coda playback, device output and listening acceptance untested.')
  if ((!decodes || render && !outputs) && !process.exitCode) process.exitCode = 2
}
