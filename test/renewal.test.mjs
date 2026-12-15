import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host, manifest, prefix, reply } from './host.mjs'
import { decode } from '../scripts/inspect-export.mjs'

function confirmedIssue(e, issue) {
  const code = e.details.code
  const packed = manifest.version.includes('-rc.') && [934, 940].includes(issue)
  return e.details.issue === issue && (packed ? code < 0 && decode(code)?.issue === issue : code === issue)
}

const song = { id: 'abcdefghijk' }
const source = app => app.caps['playback.audio@1'].getAudioSource(song, 'higher')
const options = app => app.caps['playback.audio@1'].qualityOptions(song)
const auth = { userid: '@private', api: 'private-api', sid: 'private-sid', authUser: '2' }
const mime = 'audio/mp4; codecs="mp4a.40.2"'
const expiry = Math.floor(Date.now() / 1000) + 3600
const audio = n => ({ itag: 140, mimeType: mime, bitrate: 128000, contentLength: '50000',
  approxDurationMs: '180000', audioTrack: { id: 'private-original', audioIsDefault: true },
  url: 'https://media.googlevideo.com/videoplayback?id=private&mime=audio%2Fmp4&itag=140&sig=private' + n +
    '&expire=' + expiry })
const player = (n, tracks = [audio(n)]) => ({
  playabilityStatus: { status: 'OK' },
  videoDetails: { videoId: song.id, musicVideoType: 'MUSIC_VIDEO_TYPE_UGC', lengthSeconds: '180' },
  streamingData: { expiresInSeconds: '3600', adaptiveFormats: tracks },
  playbackTracking: { videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback?take=' + n } }
})

function fixture({ read = player, media = () => prefix(), clock } = {}) {
  let reads = 0, probes = 0
  return host(c => {
    if (c.path === '/api/stats/playback') return reply('')
    if (c.path === 'player') return reply(read(++reads))
    if (c.path === '/videoplayback') return media(++probes)
    throw Error('unexpected request')
  }, { platform: 'android', clock })
}

const gone = n => n === 1 ? reply('', 410) : prefix()

test('renew an expired link once under the same content, account, track and quality before handing it to the host', async () => {
  const app = fixture({ media: gone })
  await app.caps['auth@1'].restoreSession(auth)
  const result = await source(app)
  assert.equal(result.url, audio(2).url)
  assert.equal((await source(app)).url, result.url)
  await options(app)
  assert.deepEqual(app.calls.map(c => c.path), ['player', '/videoplayback', 'player', '/videoplayback'])
  const [first, , second] = app.calls
  assert.equal(first.json.videoId, song.id)
  assert.deepEqual(first.json, second.json)
  assert.equal(second.headers.Cookie, first.headers.Cookie)
  assert.equal(second.headers['X-Goog-AuthUser'], '2')
  for (const check of app.calls.filter(c => c.path === '/videoplayback')) {
    assert.deepEqual({ ...check.headers }, { Range: 'bytes=0-4095' })
    assert.equal(check.cookies, false)
  }
  assert.deepEqual(Object.keys(result).sort(), ['bitrate', 'boundedRanges', 'durationMs', 'format', 'quality', 'size', 'title', 'url'])
  await app.caps['reports@1'].reportPlayback({ song, type: 'start' })
  assert.ok(app.calls.at(-1).url.endsWith('?take=2'))
  assert.doesNotMatch(JSON.stringify(app.logs), /private|videoplayback|https?:|cookie/i)
})

test('a refreshed response cannot switch media, account, language, duration or the original recording', async () => {
  for (const [change, code] of [
    [d => { d.videoDetails.videoId = 'abcdefghij0' }, 902],
    [d => { delete d.videoDetails.videoId }, 934],
    [d => { d.videoDetails.musicVideoType = 'MUSIC_VIDEO_TYPE_ATV' }, 902],
    [d => { d.responseContext.mainAppWebResponseContext.isPremium = true }, 910],
    [d => { d.responseContext.mainAppWebResponseContext.datasyncId = 'private-replacement' }, 910],
    [d => { d.streamingData.isAd = true }, 902],
    [d => { d.streamingData.drmParams = 'private' }, 921],
    [d => { d.playabilityStatus.status = 'LOGIN_REQUIRED' }, 910],
    [d => { d.streamingData.adaptiveFormats = [audio(1)] }, 929],
    [(_, f) => { f.audioTrack.id = 'private-other' }, 930],
    [(_, f) => { f.isDrc = true }, 930],
    [(_, f) => { f.contentLength = '50120' }, 930],
    [(_, f) => { f.approxDurationMs = '180500' }, 930],
    [(_, f) => { f.bitrate = 64000 }, 930],
    [(_, f) => { f.url = f.url.replace('itag=140', 'itag=139'); f.itag = 139 }, 930]
  ]) {
    const app = fixture({ media: gone, read(n) {
      const d = player(n)
      d.responseContext = { mainAppWebResponseContext: { loggedOut: false, isPremium: false, datasyncId: 'private-initial' } }
      if (n > 1) change(d, d.streamingData.adaptiveFormats[0])
      return d
    } })
    await app.caps['auth@1'].restoreSession(auth)
    await assert.rejects(source(app), e => confirmedIssue(e, code) && !/private|googlevideo|https?:/i.test(JSON.stringify(e)))
    await app.caps['reports@1'].reportPlayback({ type: 'start', song })
    assert.equal(app.calls.length, 3)
    assert.doesNotMatch(JSON.stringify(app.logs), /private|https?:|abcdefghijk/)
  }
})

test('no reauthorization loop or client switching on denial, rate limits, permissions, 5xx or repeated 410', async () => {
  for (const status of [401, 403, 410, 429, 503]) {
    const app = fixture({ media: () => reply('', status) })
    await assert.rejects(source(app), e => e.details.structure.mediaHttp === status)
    assert.equal(app.calls.length, status === 410 ? 4 : 2)
  }
})

test('a slow check consumes the service lifetime from receipt, never from the end of probing', async () => {
  let now = Date.now()
  const app = fixture({ clock: class extends Date { static now() { return now } },
    read(n) {
      const data = player(n)
      if (n === 1) data.streamingData.expiresInSeconds = '61'
      return data
    }, media(n) { if (n === 1) now += 1500; return prefix() } })
  assert.match((await source(app)).url, /sig=private2&/)
  assert.equal(app.calls.length, 4)
})

test('coalesce the same host prefetch and foreground probe but never a pending promise', async () => {
  const app = fixture({ media: async () => {
    await new Promise(done => setTimeout(done, 100))
    return prefix()
  } })
  const [first, next] = await Promise.all([source(app), source(app), options(app)])
  assert.equal(first.url, next.url)
  assert.equal(app.calls.length, 2)
  assert.equal((await source(app)).url, first.url)
  assert.equal(app.calls.length, 2)
})

test('a missing original video ID cannot authorize delivery even with an audio renderer', async () => {
  const app = fixture({ read(n) {
    const data = player(n)
    data.playabilityStatus.audioOnlyPlayability = { audioOnlyPlayabilityRenderer: { audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED' } }
    delete data.videoDetails.videoId
    return data
  } })
  await assert.rejects(source(app), e => e.details.code === 902)
  assert.equal(app.calls.length, 1)
})

test('select the complete same-language file instead of a higher-rate preview and reject mismatched byte metadata', async () => {
  const app = fixture({ read: n => player(n, [
    { ...audio(n), bitrate: 170000, approxDurationMs: '30000' }, audio(n)]) })
  assert.equal((await source(app)).bitrate, 128000)
  for (const headers of [{ 'Content-Encoding': 'gzip' }, { 'Content-Type': 'text/html' },
    { 'Content-Length': '4095' }, { 'Content-Type': 'video/mp4' }]) {
    const bad = fixture({ media: () => ({ ...prefix(), headers: {
      get: name => headers[name] ?? prefix().headers.get(name)
    } }) })
    await assert.rejects(source(bad), e => confirmedIssue(e, 940))
  }
})

test('a missing public video file can use WEB once, without reusing a failed URL or changing tracks', async () => {
  for (const change of ['valid', 'duplicate', 'different', 'denied']) {
    const app = fixture({ read(n) {
      const d = player(change === 'duplicate' ? 1 : n)
      if (n > 1 && change === 'different') d.streamingData.adaptiveFormats[0].audioTrack.id = 'private-other'
      if (n > 1 && change === 'denied') d.playabilityStatus.status = 'LOGIN_REQUIRED'
      return d
    }, media: n => n === 1 ? reply('', 404) : prefix() })
    if (change === 'valid') {
      assert.equal((await source(app)).url, audio(2).url)
      assert.equal((await options(app))[0].restriction, undefined)
      assert.equal((await source(app)).url, audio(2).url)
    } else {
      const issue = { duplicate: 939, different: 930, denied: 910 }[change]
      await assert.rejects(source(app), e => e.details.issue === issue)
    }
    assert.deepEqual(app.calls.filter(c => c.path === 'player').map(c => c.json.context.client.clientName), ['WEB_REMIX', 'WEB'])
    assert.equal(app.calls.length, change === 'valid' ? 4 : 3)
    assert.doesNotMatch(JSON.stringify(app.logs), /private|https?:|abcdefghijk/)
  }
})

test('Android re-entry after host cache expiry requests fresh player data', async () => {
  let now = Date.now()
  const app = fixture({ clock: class extends Date { static now() { return now } } })
  assert.equal((await source(app)).url, audio(1).url)
  now += 16000
  assert.equal((await source(app)).url, audio(2).url)
  assert.equal(app.calls.length, 4)
})
