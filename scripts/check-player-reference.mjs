// Developer-only differential test. The host runs our packaged entry against
// synthetic player responses. Only an isolated QuickJS process sees EJS and
// the pinned public player source. No downloads or reference code in the plugin.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { testEnvelope } from '../test/envelope.mjs'

const wheelSha = '26645e3c6ef8cf9fe1ecd99fbbc56c4e2571ee00d0e405bf042b8ceeed55659b'
const playerSha = '5db14faed09c3f208e4c9d165c01026d571a90a32368689bdbcd570c7da8c258'
const digest = data => createHash('sha256').update(data).digest()
class CheckError extends Error {}

function pinned(path, hash, label) {
  try {
    const file = statSync(path)
    if (file.isFile() && file.size <= 8 * 1024 * 1024) {
      const bytes = readFileSync(path)
      if (digest(bytes).toString('hex') === hash) return bytes
    }
  } catch { /* No local paths in diagnostics. */ }
  throw new CheckError('Missing or unrecognized ' + label)
}

// Exercise each supported n length with all 16 pairs of DER integer lengths.
// Vary payload bytes without changing DER framing. Neither the envelope helper
// nor the plugin can supply the expected answers.
function vector(i) {
  const bytes = digest('synthetic-' + i)
  const n = bytes.toString('base64url').slice(0, 17 + i % 4)
  const { wire } = testEnvelope(30 + ((i >> 2) % 4), 30 + (i >> 4), data => {
    data.splice(0, 5, ...bytes.subarray(0, 5))
    data.splice(15, 16, ...bytes.subarray(5, 21))
    data.splice(50, 11, ...bytes.subarray(21))
  })
  return { n, wire }
}

function reference(wheel, player, samples) {
  const solver = unzipSync(wheel)
  const read = part => Buffer.from(solver['yt_dlp_ejs/yt/solver/' + part + '.min.js']).toString()
  const task = { type: 'player', player: player.toString(), output_preprocessed: false, requests: [
    { type: 'n', challenges: samples.map(v => v.n) }, { type: 'sig', challenges: samples.map(v => v.wire) }
  ] }
  // Meriyah clones plain identifier/string nodes. QuickJS lacks structuredClone.
  const input = [
    'globalThis.structuredClone ??= v => JSON.parse(JSON.stringify(v))',
    read('lib'), 'const require = name => lib.lib[name]', read('core'),
    'const task = ' + JSON.stringify(task),
    'const result = jsc.default(task)',
    'const values = result.responses.map((r, i) => task.requests[i].challenges.map(c => r.data[c]))',
    'print(JSON.stringify(values))'
  ].join('\n;\n')
  const run = spawnSync('bwrap', [
    '--unshare-all', '--unshare-user', '--disable-userns', '--clearenv', '--cap-drop', 'ALL',
    '--die-with-parent', '--new-session', '--ro-bind', '/lib', '/lib', '--ro-bind-try', '/lib64', '/lib64',
    '--ro-bind', realpathSync(process.env.QJS), '/qjs', '--ro-bind-data', '0', '/check.js', '--remount-ro', '/',
    '--', '/qjs', '--memory-limit', '805306368', '--stack-size', '4194304', '--script', '/check.js'
  ], { input, env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 65536 })
  if (run.status !== 0) throw new CheckError('Isolated QuickJS reference unavailable or failed')
  const answers = JSON.parse(run.stdout)
  if (answers.length !== 2 || !answers.every((list, i) => Array.isArray(list) && list.length === samples.length &&
      list.every(v => typeof v === 'string' && (i ? /^[\w-]{94,104}={0,2}$/ : /^[\w-]{13,16}$/).test(v)))) {
    throw new CheckError('Invalid reference output')
  }
  return answers
}

function response(videoId, { n, wire }) {
  const url = 'https://test.googlevideo.com/videoplayback?id=test&itag=140&mime=audio%2Fmp4&expire=4102444800' +
    '&clen=1000000&dur=60.000&lmt=1780000000000000&sparams=id,expire,itag,mime,clen,dur,lmt&c=WEB_REMIX&n=' + n
  return {
    videoDetails: { videoId, lengthSeconds: '60' },
    playabilityStatus: { status: 'OK', audioOnlyPlayability: {
      audioOnlyPlayabilityRenderer: { audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED' }
    } },
    streamingData: { adaptiveFormats: [{
      itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', audioSampleRate: '44100', audioChannels: 2,
      audioQuality: 'AUDIO_QUALITY_MEDIUM', bitrate: 128000, contentLength: '1000000', approxDurationMs: '60000',
      lastModified: '1780000000000000', initRange: { start: '0', end: '722' }, indexRange: { start: '723', end: '1102' },
      signatureCipher: 'url=' + encodeURIComponent(url) + '&sp=sig&s=' + encodeURIComponent(wire)
    }] }
  }
}

async function check() {
  if (process.argv.length !== 4 || !process.env.QJS) {
    throw new CheckError('Usage: QJS=/path/to/qjs node scripts/check-player-reference.mjs <wheel> <player>')
  }
  const wheel = pinned(process.argv[2], wheelSha, 'yt-dlp-ejs 0.9.0 wheel')
  const player = pinned(process.argv[3], playerSha, 'public player 6a2b8527 en_GB')
  const samples = Array.from({ length: 64 }, (_, i) => vector(i))
  const [ns, signatures] = reference(wheel, player, samples)
  const { host, manifest, prefix, reply } = await import('../test/host.mjs')
  const id = 'abcdefghijk'
  for (const platform of ['android', 'ios']) {
    let reads = 0
    for (const [i, sample] of samples.entries()) {
      const app = host(async call => {
        if (call.path === 'player' && call.json.videoId === id &&
            call.json.playbackContext?.contentPlaybackContext?.signatureTimestamp === 20796) {
          return reply(response(id, sample))
        }
        if (call.path === '/videoplayback' && call.headers.Range === 'bytes=0-4095') {
          reads++
          return reply(await prefix().bytes(), 206, { 'Content-Range': 'bytes 0-4095/1000000' })
        }
        throw new CheckError('Unexpected bridge operation')
      }, { platform })
      try {
        const source = await app.caps['playback.audio@1'].getAudioSource({ id, durationMs: 60000 }, 'higher')
        const params = new URL(source.url).searchParams
        if (params.getAll('n').length !== 1 || params.get('n') !== ns[i] ||
            params.getAll('sig').length !== 1 || params.get('sig') !== signatures[i]) {
          throw new CheckError('Reference mismatch at synthetic case ' + (i + 1))
        }
      } catch (error) {
        if (error instanceof CheckError) throw error
        throw new CheckError('Packaged ' + platform + ' entry failed at synthetic case ' + (i + 1))
      } finally { app.dispose() }
    }
    console.log(manifest.version, platform, 'matched yt-dlp-ejs 0.9.0 on', samples.length,
      'synthetic n and signature pairs. Simulated media reads', reads)
  }
}

check().catch(error => {
  console.error(error instanceof CheckError ? error.message : 'Packaged entry or reference check failed')
  process.exitCode = 1
})
