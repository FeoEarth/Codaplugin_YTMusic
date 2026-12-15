// Offline, synthetic verifier tests only. No public media, host audio or
// credentials. Generated files live in a private directory for this test.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { test } from 'node:test'
import { previewAds } from './ad-fixture.mjs'
import { fragmentedAAC } from './fragmented-aac.mjs'
import { host, reply } from './host.mjs'
import { guest } from '../scripts/guest.mjs'
import { fullMetadata, fullPlayback, mediaURL, rangeBytes, readMediaRange, sourceFormat } from '../scripts/playback-proof.mjs'

const id = 'abcdefghijk'
const url = 'https://test.googlevideo.com/videoplayback?itag=140&mime=audio%2Fmp4&sig=test&expire=4102444800'
const file = { itag: 140, url, mimeType: 'audio/mp4', approxDurationMs: '60000', contentLength: '1000000' }
const player = { playabilityStatus: { status: 'OK' }, videoDetails: { videoId: id, lengthSeconds: '60' },
  streamingData: { adaptiveFormats: [file] } }
const track = { url, format: 'm4a', size: 1000000, durationMs: 60000 }
const song = { id, durationMs: 60000 }
const meta = fullMetadata(song, player, track, track.size)

test('guest probe rejects alternate endpoints, redirects and private headers before curl', async () => {
  const api = 'https://youtubei.googleapis.com/youtubei/v1/player?prettyPrint=false'
  const base = { path: 'player', url: api, cookies: false, redirect: 'error', method: 'POST', headers: {} }
  for (const change of [
    { path: 'playlist/create' }, { url: api.replace('/player', '/other') }, { url: api + '&key=invalid' },
    { url: api.replace('https://', 'https://user@') }, { method: 'GET' }, { cookies: true }, { redirect: 'follow' },
    { headers: { Cookie: 'invalid' } }, { headers: { Authorization: 'invalid' } }, { headers: { Host: 'other.invalid' } }
  ]) await assert.rejects(guest({ ...base, ...change }), /Disallowed/)
})

test('proof locks the selected video, successful player response and exact CDN source', () => {
  assert.equal(sourceFormat(player, id, url + '&cver=1.20261210.01.00&cpn=abcdefghijklmnop'), file)
  assert.equal(sourceFormat(player, 'otherVideo1', url), undefined)
  assert.equal(sourceFormat({ ...player, playabilityStatus: { status: 'LOGIN_REQUIRED' } }, id, url), undefined)
  assert.equal(sourceFormat({ ...player, playabilityStatus: { status: 'OK', audioOnlyPlayability: {} } }, id, url), undefined)
  for (const suffix of ['&extra=1', '&itag=18', '&sig=more', '&range=10-20', '&cver=x', 'x']) {
    assert.equal(sourceFormat(player, id, url + suffix), undefined)
  }
  for (const invalid of [url.replace('https', 'http'), url.replace('.com/', '.com.other/'), url.replace('test.', 'user@test.'),
    url.replace('videoplayback', 'other'), url + '#x', url + '\n', url + '"', url + 'a'.repeat(16384)]) {
    assert.equal(mediaURL(invalid), false)
  }
})

test('full validation requires finite bounded metadata and agreement on identity, size and duration', () => {
  assert.equal(meta.duration, 60000)
  assert.throws(() => fullMetadata(song, player, track, track.size - 1))
  assert.throws(() => fullMetadata(song, player, { ...track, format: 'opus' }, track.size))
  assert.throws(() => fullMetadata({ ...song, durationMs: 55000 }, player, track, track.size))
  assert.throws(() => fullMetadata(song, { ...player, videoDetails: { videoId: id } }, track, track.size))
  assert.throws(() => fullMetadata(song, { ...player, videoDetails: { ...player.videoDetails, isLive: true } }, track, track.size))
  for (const [size, duration] of [[0, 60000], [64 * 1024 * 1024 + 1, 60000], [1000000, 11000], [1000000, 901000]]) {
    assert.throws(() => fullMetadata({ id }, { ...player, videoDetails: { videoId: id, lengthSeconds: duration / 1000 },
      streamingData: { adaptiveFormats: [{ ...file, approxDurationMs: duration, contentLength: size }] } },
    { ...track, size, durationMs: duration }, size))
  }
})

test('only an exact 206 range with a consistent total is evidence of a seek', () => {
  const range = { status: 206, contentRange: 'bytes 20-29/100', media: Buffer.alloc(10) }
  assert.equal(rangeBytes(range, 20, 29, 100), 100)
  assert.equal(rangeBytes({ ...range, contentRange: 'bytes 90-99/100' }, 90, 109), 100)
  for (const status of [200, 302, 401, 403, 429]) assert.throws(() => rangeBytes({ ...range, status }, 20, 29))
  for (const contentRange of ['bytes 0-9/100', 'bytes 20-28/100', 'bytes 20-29/*', 'bytes 20-29/101', 'bytes 20-29/25']) {
    assert.throws(() => rangeBytes({ ...range, contentRange }, 20, 29, 100))
  }
  assert.throws(() => rangeBytes({ ...range, media: Buffer.alloc(9) }, 20, 29, 100))
})

const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 5000 }).stdout || ''
const synthetic = format => {
  const dir = mkdtempSync('.playback-test-')
  try {
    const path = dir + '/synthetic'
    const build = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
      'aevalsrc=0.1*sin(2*PI*(230*t+7*t*t)):s=' + (format === 'm4a' ? 44100 : 48000) + ':d=60',
      ...(format === 'mp4' ? ['-f', 'lavfi', '-i', 'testsrc2=s=80x48:r=2:d=60', '-c:v', 'mpeg4', '-g', '4'] : []),
      '-b:a', '128k', ...(format === 'opus'
        ? ['-c:a', 'libopus', '-f', 'webm', '-cluster_time_limit', '1000', '-cues_to_front', '1']
        : ['-c:a', 'aac', '-movflags', ...(format === 'fragmented'
          ? ['dash+global_sidx', '-frag_duration', '2000000'] : ['faststart']), '-f', 'mp4']), path], { timeout: 20000 })
    assert.equal(build.status, 0, 'Synthetic fixture generation failed')
    return readFileSync(path)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

for (const format of ['m4a', 'fragmented', 'mp4', 'opus']) {
  const skip = !encoders.includes(format === 'opus' ? 'libopus' : ' aac ') && 'FFmpeg encoder unavailable'
  test('synthetic ' + format + ' decodes full audio after cold forward and backward FFmpeg ranges', { skip }, async () => {
    const media = synthetic(format)
    const calls = []
    const read = (start, end) => {
      calls.push([start, end])
      const result = { status: 206, contentRange: 'bytes ' + start + '-' + end + '/' + media.length,
        media: media.subarray(start, end + 1) }
      rangeBytes(result, start, end, media.length)
      return result.media
    }
    let consume = read
    let info = { ...meta, size: media.length, format }
    if (format !== 'mp4') {
      // Feed the very same generated object to the packaged resolver and
      // decoder. m4a exercises a non-audio MIME and a split moov box.
      const opus = format === 'opus'
      const mime = opus ? 'audio/webm' : format === 'fragmented' ? 'audio/mp4' : 'application/mp4'
      if (format === 'fragmented') {
        assert.ok(media.includes('moof') && media.includes('sidx'))
        assert.equal(media.subarray(4, 8).toString(), 'ftyp')
      }
      const itag = opus ? 251 : 140
      const mediaUrl = 'https://test.googlevideo.com/videoplayback?expire=4102444800&id=test&itag=' + itag +
        '&mime=' + encodeURIComponent(mime) + '&sparams=id,expire,itag,mime&sig=test'
      const item = format === 'fragmented' ? fragmentedAAC(media, '48000', 1) : { ...file, itag, contentLength: String(media.length), url: mediaUrl,
        mimeType: mime + '; codecs="' + (opus ? 'opus' : 'mp4a.40.2') + '"', audioQuality: 'AUDIO_QUALITY_MEDIUM' }
      const data = { ...player, ...previewAds(), playabilityStatus: { status: 'OK', audioOnlyPlayability: {
        audioOnlyPlayabilityRenderer: { audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED' }
      } }, streamingData: { [format === 'm4a' ? 'formats' : 'adaptiveFormats']: [item] } }
      const target = mediaUrl.replace('test.googlevideo', 'edge.googlevideo') + '&redirect_counter=1'
      const hops = []
      const app = host(call => {
        if (call.path === 'player') return reply(data)
        assert.equal(call.redirect, 'manual')
        if (format === 'fragmented') {
          const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(call.headers.Range).map(Number)
          assert.ok(start >= 4096 && end === start + 4095 && end < media.length)
          return reply(media.subarray(start, end + 1), 206, { 'Content-Range': 'bytes ' + start + '-' + end + '/' + media.length })
        }
        if (call.url === mediaUrl) {
          hops.push({ from: call.url, status: 302, location: target })
          return reply('', 302, { Location: target })
        }
        assert.equal(call.url, target)
        const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(call.headers.Range).map(Number)
        assert.ok(!start && (end === 4095 || end === 131071) ||
          start === 888832 && end === Math.min(media.length - 1, 1150975))
        return reply(media.subarray(start, end + 1), 206, { 'Content-Type': mime,
          'Content-Range': 'bytes ' + start + '-' + end + '/' + media.length })
      }, { platform: 'android' })
      const prepared = await app.caps['playback.audio@1'].getAudioSource(song, 'higher')
      assert.equal(prepared.format, opus ? 'opus' : 'm4a')
      if (format === 'fragmented') {
        assert.equal(app.calls.length, 2)
        assert.equal(app.calls[1].url, prepared.url)
        assert.ok(prepared.url.startsWith(item.url + '&cver='))
        const edge = prepared.url.replace('test.googlevideo', 'edge.googlevideo') + '&redirect_counter=1'
        const get = async (url, start, end) => {
          if (url === prepared.url) return { status: 302, location: edge }
          assert.equal(url, edge)
          return { status: 206, contentRange: 'bytes ' + start + '-' + end + '/' + media.length,
            media: media.subarray(start, end + 1) }
        }
        const head = await readMediaRange(prepared.url, 0, 4095, 'verify', media.length, get)
        assert.equal(head.media.toString('ascii', 4, 8), 'ftyp')
        consume = async (start, end, phase) => {
          calls.push([start, end])
          return (await readMediaRange(prepared.url, start, end, phase, media.length, get)).media
        }
      } else {
        assert.equal(prepared.url, target)
        assert.equal(hops.length, 1)
        assert.equal(sourceFormat(data, id, target), undefined)
        assert.equal(sourceFormat(data, id, target, [{ ...hops[0], status: 403 }]), undefined)
        assert.equal(sourceFormat(data, id, target, [{ ...hops[0], location: mediaUrl }]), undefined)
        assert.equal(sourceFormat(data, id, target, [{ ...hops[0], from: target }]), undefined)
        assert.ok(app.calls.slice(2).every(c => c.url === target))
      }
      info = fullMetadata(song, data, prepared, media.length, hops)
      app.dispose()
    }
    const { pcm, ranges } = await fullPlayback(info, consume)
    assert.ok(Math.abs(pcm.length / 2 - 60 * 48000) < 2048)
    assert.ok(ranges >= 4)
    assert.equal(calls.length, ranges + 1)
    assert.deepEqual(calls.at(-1), [0, media.length - 1])
    assert.ok(calls.slice(0, -1).every(([start, end]) => end - start < 524288))
    if (format === 'mp4') {
      await assert.rejects(fullPlayback({ ...info, duration: 62000 }, read), /Incomplete duration/)
      await assert.rejects(fullPlayback(info, (start, end) => {
        const bytes = read(start, end)
        if (bytes.length !== media.length) return bytes
        const changed = Buffer.from(bytes)
        changed[10] ^= 1
        return changed
      }), /Object changed/)
    }
  })
}

test('synthetic upstream denial stops the decoder after one read', { skip: !encoders && 'FFmpeg unavailable' }, async () => {
  let attempts = 0
  await assert.rejects(fullPlayback(meta, () => { attempts++; throw Error('Denied') }), /Range read failed/)
  assert.equal(attempts, 1)
})
