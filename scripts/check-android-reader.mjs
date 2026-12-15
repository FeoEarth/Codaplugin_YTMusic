// Offline comparison of the installed entry and I against one local AAC
// fixture. Only the Kotlin random-access reader and duration check are real
// host code. The HTTP policy and extractor access pattern are test inputs.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { delimiter, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fragmentedAAC } from '../test/fragmented-aac.mjs'
import { host, manifest, reply } from '../test/host.mjs'
import { durationMatches } from '../src/indexed-audio.ts'
import { sourceFormat } from './playback-proof.mjs'

const sniff = process.argv.includes('--sniff')
if (sniff) assert.ok(process.env.AOSP_SNIFF_DIR, 'See docs/ANDROID_READER.md for the four pinned AOSP files')
const android = process.env.CODA_ANDROID_ROOT
assert.ok(android, 'Set CODA_ANDROID_ROOT to a trusted, read-only Coda_Android checkout')
mkdirSync('dist', { recursive: true })
const dir = mkdtempSync(resolve('dist/android-reader-'))
const path = dir + '/sample.m4a'

function compileReader() {
  const base = resolve(android, 'app/src/main/java/org/feoearth/coda')
  const duration = readFileSync(base + '/PlaybackRouting.kt', 'utf8').match(/^internal object PlaybackDuration \{[\s\S]*?^\}/m)
  assert.ok(duration, 'Expected the standalone PlaybackDuration declaration')
  const predicate = dir + '/Duration.kt'
  writeFileSync(predicate, 'package org.feoearth.coda\nimport kotlin.math.abs\n' + duration[0])
  const args = [base + '/BoundedAudioRangeReader.kt', predicate, 'scripts/android-reader/ReaderCheck.kt',
    ...(sniff ? ['scripts/android-reader/SniffCheck.kt'] : []), '-d', dir + '/probe.jar']
  const lib = process.env.KOTLIN_LIB
  if (!lib) {
    execFileSync('kotlinc', ['-include-runtime', ...args], { timeout: 90000 })
    return dir + '/probe.jar'
  }
  const stdlib = readdirSync(lib).find(file => /^kotlin-stdlib(?:-[\d.]+)?\.jar$/.test(file))
  assert.ok(stdlib, 'Expected Kotlin stdlib in KOTLIN_LIB')
  execFileSync('java', ['-Djava.io.tmpdir=' + dir, '-cp', lib + '/*', 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
    '-no-stdlib', '-no-reflect', '-classpath', lib + '/' + stdlib, ...args], { timeout: 90000 })
  return dir + '/probe.jar' + delimiter + lib + '/' + stdlib
}

function checkDurations(classpath) {
  // Both sides of each threshold, including non-integral ratios, short
  // clips, ordinary songs and the cap for long recordings.
  const cases = []
  for (const ms of [0, 1, 1875, 15000, 29999, 30000, 66000, 99001, 165000, 3600000]) {
    for (const n of [1, 125, 1000, 2000, 3000, 5000]) {
      for (const diff of [n, n + 1, -n, -n - 1]) {
        cases.push([ms, ms + diff, durationMatches(ms, ms + diff)].join(' '))
      }
    }
  }
  execFileSync('java', ['-cp', classpath, 'org.feoearth.coda.ReaderCheckKt', 'duration'],
    { input: cases.join('\n'), timeout: 10000 })
  console.log('PASS PlaybackDuration.matches checks', cases.length)
}

function sample() {
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=60:sample_rate=44100',
    '-ac', '2', '-c:a', 'aac', '-b:a', '128k', '-movflags', 'dash+global_sidx', '-frag_duration', '2000000', '-f', 'mp4', path])
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_name,sample_rate,channels,duration', '-of', 'json', path]))
  assert.equal(streams.length, 1)
  const [audio] = streams
  assert.equal(audio.codec_name, 'aac')
  assert.equal(audio.channels, 2)
  assert.equal(audio.sample_rate, '44100')
  const bytes = readFileSync(path)
  const format = fragmentedAAC(bytes, audio.sample_rate, audio.channels)
  return { bytes, format, actualMs: Math.round(Number(audio.duration) * 1000) }
}

async function replay(classpath, { bytes, format, actualMs }, variant, denyRepeat) {
  const song = { id: 'abcdefghijk', durationMs: 60000 }
  const legacy = variant === 'legacyI'
  const denied = denyRepeat && legacy
  let prefixes = 0, ranges = 0
  const server = createServer((req, res) => {
    const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '')
    if (req.method !== 'GET' || req.url !== '/audio' || !range || req.headers.cookie || req.headers.authorization ||
        req.headers['user-agent'] !== 'Coda Android') return res.writeHead(400).end()
    const start = Number(range[1]), end = Number(range[2])
    if (end < start || end >= bytes.length || end - start >= 32768) return res.writeHead(416).end()
    if (!start) {
      if (end !== 4095) return res.writeHead(416).end()
      if (++prefixes > 1 && denyRepeat) return res.writeHead(403).end()
    } else ranges++
    res.writeHead(206, { 'Content-Range': 'bytes ' + start + '-' + end + '/' + bytes.length,
      'Content-Type': 'audio/mp4', 'Content-Length': end - start + 1 }).end(bytes.subarray(start, end + 1))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  const player = {
    videoDetails: { videoId: song.id, lengthSeconds: '60' }, streamingData: { adaptiveFormats: [format] },
    playabilityStatus: { status: 'OK', audioOnlyPlayability: { audioOnlyPlayabilityRenderer: {
      audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED'
    } } }
  }
  const app = host(async c => {
    if (c.path === 'player' && c.json.videoId === song.id) return reply(player)
    assert.ok(sourceFormat(player, song.id, c.url) === format)
    assert.ok(c.method === 'GET' && c.cookies === false && c.redirect === 'manual')
    assert.deepEqual({ ...c.headers }, { Range: legacy ? 'bytes=0-4095' : 'bytes=262144-266239' })
    return fetch('http://127.0.0.1:' + port + '/audio', { redirect: 'manual', headers: { ...c.headers, 'User-Agent': c.userAgent } })
  }, { platform: 'android', variant })
  try {
    const source = await app.caps['playback.audio@1'].getAudioSource(song, 'higher')
    assert.ok(sourceFormat(player, song.id, source.url) === format)
    assert.ok(source.format === 'm4a' && source.quality === 'higher')
    assert.equal(source.size, bytes.length)
    assert.equal(source.bitrate, format.bitrate)
    assert.equal(source.durationMs, song.durationMs)
    assert.equal(prefixes, Number(legacy), 'Unexpected plugin prefix count')
    await promisify(execFile)('java', ['-cp', classpath, 'org.feoearth.coda.ReaderCheckKt', path, String(port),
      String(song.durationMs), String(source.durationMs), String(actualMs), denied ? 'denied' : 'ok'], { timeout: 15000 })
    assert.equal(prefixes, legacy ? 2 : 1)
    assert.equal(ranges, denied ? 0 : legacy ? 4 : 5)
    console.log('PASS', legacy ? 'I' : manifest.version, 'deny duplicate', denyRepeat, 'prefix GETs', prefixes,
      'host prefix status', denied ? 403 : 206, 'nonzero 206 reads', ranges)
  } finally {
    app.dispose()
    server.close()
    server.closeAllConnections()
  }
}

try {
  const classpath = compileReader()
  checkDurations(classpath)
  const fixture = sample()
  console.log('Synthetic AAC only. Duplicate rejection is injected. No Android MediaExtractor, device or YouTube playback.')
  for (const variant of ['legacyI', 'web']) {
    for (const denied of [false, true]) await replay(classpath, fixture, variant, denied)
  }
  if (sniff) {
    const { checkSniffers } = await import('./android-reader/sniff.mjs')
    checkSniffers(dir, classpath, path)
  }
} finally { rmSync(dir, { recursive: true, force: true }) }
