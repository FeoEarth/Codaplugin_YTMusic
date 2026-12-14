// Real, anonymous Music search -> packaged plugin -> CDN Range -> PCM.
// No fixtures, account state, media files, redirects or signed URLs in argv.
import { spawnSync } from 'node:child_process'
import { host, reply } from '../test/host.mjs'
import { guest } from './guest.mjs'

const render = process.argv.includes('--play')
const tools = render ? ['curl', 'ffmpeg', 'ffplay'] : ['curl', 'ffmpeg']
for (const tool of tools) {
  if (spawnSync(tool, [tool === 'curl' ? '--version' : '-version'], { stdio: 'ignore' }).status !== 0) {
    console.error('Missing tool:', tool)
    process.exit(1)
  }
}

const stdio = ['pipe', 'pipe', 'ignore']
let stopped = false, prefixes = 0, verified = 0
function range(url, prefix) {
  if (stopped || url.length > 16384 ||
      !/^https:\/\/(?:[a-z0-9-]+\.)+googlevideo\.com\/videoplayback\?[^"\\\s#\x00-\x1f\x7f]+$/i.test(url)) throw Error()
  const agent = platform === 'android' ? ['--user-agent', 'Coda Android'] : []
  const chunk = spawnSync('curl', ['-q', '-s', '--config', '-', '--proto', '=https', ...agent,
    '--range', prefix ? '0-4095' : '0-524287', '--max-filesize', prefix ? '8192' : '1048576',
    '--max-time', prefix ? '3.5' : '12', '-w', '\n%{http_connect}%{http_code}:%header{content-range}'],
  { input: 'url = ' + JSON.stringify(url) + '\n', stdio, timeout: prefix ? 4000 : 14000, maxBuffer: prefix ? 16384 : 1100000 })
  const out = chunk.stdout
  const end = out?.lastIndexOf(10)
  const codes = out?.subarray(end + 1).toString().match(/^(\d{3})(\d{3}):([^\r\n]*)$/)
  const connect = Number(codes?.[1] || 0), status = Number(codes?.[2] || 0)
  console.log(prefix ? '  CDN prefix' : '  CDN sample', 'CONNECT', connect, 'HTTP', status, 'curl', chunk.status)
  if ([401, 403, 429].includes(status) || connect >= 400) stopped = true
  if (!codes || chunk.status !== 0 || !status) throw Object.assign(Error('Media transport'), { code: 'network' })
  return { status, media: out.subarray(0, end), contentRange: codes[3] }
}

function sample({ url, format }) {
  if (!['m4a', 'opus'].includes(format)) throw Error()
  let result
  try { result = range(url, false) } catch { return false }
  const { media, status } = result
  if (![200, 206].includes(status) || !media.length) return false
  reads++
  const pcm = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'pipe', '-f',
    format === 'm4a' ? 'mov' : 'matroska', '-i', 'pipe:0', '-map', '0:a:0', '-t', '3',
    '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'], { input: media, stdio, timeout: 9000 })
  const frames = (pcm.stdout?.length || 0) / 2
  const valid = pcm.status === 0 && frames >= 96000 && pcm.stdout.some(x => x)
  console.log('  media bytes', media.length, 'mono frames', frames, 'decode', valid)
  if (valid) decodes++
  if (!valid || !render) return valid
  const play = spawnSync('ffplay', ['-v', 'quiet', '-autoexit', '-nodisp', '-f', 's16le', '-ar', '48000', '-i', 'pipe:0'],
    { input: pcm.stdout, stdio, timeout: 9000 })
  console.log('  ffplay exit', play.status)
  if (play.status === 0) outputs++
  return play.status === 0
}

const platform = process.env.YTM_PLATFORM || 'android'
if (!['android', 'ios', 'macos'].includes(platform)) throw Error('Use android, ios or macos')
let calls = 0, matches = 0, resolved = 0, attempts = 0
let reads = 0, decodes = 0, outputs = 0
let wrappedTracks = []
const app = host(async call => {
  if (call.path === '/videoplayback') {
    if (platform !== 'android' || call.method !== 'GET' || call.cookies !== false || call.redirect !== 'error' ||
        call.userAgent !== 'Coda Android' || Object.keys(call.headers).length !== 1 || call.headers.Range !== 'bytes=0-4095') throw Error()
    prefixes++
    const fields = new URL(call.url).searchParams
    console.log('  Music', fields.get('c') === 'WEB_REMIX', 'client version', fields.has('cver'), 'playback nonce', fields.has('cpn'))
    const { media, status, contentRange } = range(call.url, true)
    return reply(media, status, { 'Content-Range': contentRange })
  }
  if (!['search', 'music/get_queue', 'player'].includes(call.path)) throw Error()
  const { data, status } = await guest(call)
  if (call.path === 'player') {
    calls++
    const media = data?.streamingData
    wrappedTracks = [...(media?.adaptiveFormats || []), ...(media?.formats || [])]
      .filter(f => f?.mimeType?.startsWith('audio/'))
      .map(f => new URLSearchParams(f.signatureCipher || f.signature_cipher || f.cipher || ''))
      .filter(form => form.has('s') && form.has('url'))
    const details = data?.videoDetails
    const statusOK = data?.playabilityStatus?.status === 'OK'
    const matched = details?.videoId === call.json.videoId
    if (matched) matches++
    console.log('Player', calls, 'HTTP', status, 'OK', statusOK, 'matched', matched,
      'params', !!call.json.params, 'poll', !!data?.playabilityStatus?.liveStreamability, 'finite', !!Number(details?.lengthSeconds),
      'slots', data?.adSlots?.length || 0, 'breaks', data?.adPlacements?.length || 0)
    if (statusOK && (!matched || call.json.context.client.clientName !== 'WEB_REMIX' || !call.json.isAudioOnly)) throw Error()
  }
  return reply(data, status)
}, { platform })
const audio = app.caps['playback.audio@1']
try {
  const search = app.caps['search@1']
  const { items } = await search.searchSongs('video: Audio Library instrumental music', 12, 0)
  console.log('Guest', platform, 'video results', items.length)
  for (const song of items) {
    const start = Date.now()
    try {
      // Exercise the host's actual source member first. Quality lookups
      // intentionally have no UI and can stop before source resolution.
      const track = await audio.getAudioSource(song, 'exhigh')
      const options = await audio.qualityOptions(song)
      const permitted = options.filter(o => !o.restriction)
      if (!permitted.some(o => o.quality === track.quality)) throw Error()
      if (platform === 'android') {
        if (app.calls.at(-1)?.url !== track.url) throw Error()
        verified++
      }
      resolved++
      const restored = wrappedTracks.some(f => track.url.startsWith(f.get('url') + '&' + (f.get('sp') || 'signature') + '='))
      console.log('  eligible tiers', permitted.length, 'resolution ms', Date.now() - start, 'unpacked', restored)
      attempts++
      if (sample(track) || stopped || attempts >= 3) break
    } catch (e) {
      if (!['network', 'no-stream', 'membership-required', 'region-blocked', 'auth-required', 'verification-required', 'refused'].includes(e.code)) throw e
      console.log('  limited', Number(e.details?.code) || 0)
      if (e.code === 'verification-required') {
        console.log('  verification notice', app.logs.some(row => row[0].startsWith('[913]')))
      }
      if (stopped || e.code === 'network' || ['auth-required', 'verification-required', 'refused', 'region-blocked'].includes(e.code)) break
    }
  }
} catch {
  console.error('FAIL public playback probe')
  process.exitCode = 1
} finally {
  app.dispose()
  console.log('Player requests', calls, 'matched', matches, 'prefix requests', prefixes, 'prefix checks passed', verified, 'descriptors', resolved, 'media requests', attempts,
    'non-empty reads', reads, 'PCM decodes', decodes, 'ffplay completions', render ? outputs : 'not requested')
  console.log('Coda audio output untested')
  if ((!decodes || render && !outputs) && !process.exitCode) process.exitCode = 2
}
