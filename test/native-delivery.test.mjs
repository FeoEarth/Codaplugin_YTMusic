// The bridge observes plugin requests only. Native MediaExtractor is outside
// this process. See check-android-reader.mjs for the separate reader replay.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { androidIssue, host, prefix, reply } from './host.mjs'
import { decode } from '../scripts/inspect-export.mjs'
import { previewAds } from './ad-fixture.mjs'
import { testEnvelope } from './envelope.mjs'
import { readMediaRange, sourceFormat } from '../scripts/playback-proof.mjs'

const song = { id: 'abcdefghijk', durationMs: 60000 }
const session = { userid: '@private', api: 'private-api', sid: 'private-sid', authUser: '2' }
const file = () => ({
  url: 'https://test.googlevideo.com/videoplayback?id=private&itag=140&mime=audio%2Fmp4&expire=4102444800' +
    '&clen=1000000&dur=60.000&lmt=1780000000000000&sparams=id,expire,itag,mime,clen,dur,lmt&c=WEB_REMIX&sig=private',
  itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', audioQuality: 'AUDIO_QUALITY_MEDIUM',
  audioSampleRate: '44100', audioChannels: 2, lastModified: '1780000000000000',
  contentLength: '1000000', approxDurationMs: '60000', bitrate: 128000,
  initRange: { start: '0', end: '722' }, indexRange: { start: '723', end: '1102' }
})
const player = (f = file()) => ({
  videoDetails: { videoId: song.id, lengthSeconds: '60' },
  playabilityStatus: { status: 'OK', audioOnlyPlayability: { audioOnlyPlayabilityRenderer: {
    audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED'
  } } },
  streamingData: { adaptiveFormats: [f], expiresInSeconds: '3600' }
})
const media = async c => reply(await prefix().bytes(), 206, {
  'Content-Range': c.headers.Range.replace('=', ' ') + '/1000000'
})
const run = (data, opts, probe = media) => host(c => c.path === 'player' ? reply(data) : probe(c), { platform: 'android', ...opts })
const api = app => app.caps['playback.audio@1']
const source = (app, track = song) => api(app).getAudioSource(track, 'higher')
const paths = app => app.logs.filter(r => r[0] === 'YTM route' && r[2] === 'prepared')
const clean = value => assert.doesNotMatch(JSON.stringify(value), /private|googlevideo|https?:|Cookie|Bearer|abcdefghijk|SAPISID|1780000000000000/i)

const windowRange = 'bytes=888832-1150975'
const fullSong = { ...song, durationMs: 240000 }
function longFile(sig = 'old', size = 4000000) {
  const track = file()
  return { ...track, contentLength: String(size), approxDurationMs: '240000',
    url: track.url.replace('clen=1000000', 'clen=' + size).replace('dur=60.', 'dur=240.').replace('sig=private', 'sig=' + sig) }
}
function longPlayer(track = longFile()) {
  const data = player(track)
  data.videoDetails.lengthSeconds = '240'
  return data
}
function segment(c, tag = '"one"') {
  const range = c.headers.Range
  const size = Number(new URL(c.url).searchParams.get('clen'))
  const [from, to] = range.slice(6).split('-').map(Number)
  if (!from) return prefix(c.url.includes('itag=251') ? 'opus' : 'm4a', range, size)
  return reply(new Uint8Array(to - from + 1), 206, { 'Content-Range': range.replace('=', ' ') + '/' + size, ETag: tag })
}

test('Android checks the actual continuation window on the final CDN edge, with a finite end and no credentials', async () => {
  for (const size of [4000000, 1100000]) {
    const app = run(longPlayer(longFile('old', size)), {}, c => c.url.includes('test.googlevideo')
      ? reply('', 302, { Location: c.url.replace('test.', 'edge.') }) : segment(c))
    await app.caps['auth@1'].restoreSession(session)
    await api(app).qualityOptions(fullSong)
    assert.equal(app.calls.length, 1)
    const ready = await source(app, fullSong)
    assert.equal(ready.boundedRanges, true)
    assert.equal(ready.size, size)
    assert.equal((await source(app, fullSong)).url, ready.url)
    assert.deepEqual(app.calls.slice(1).map(c => c.headers.Range), ['bytes=262144-266239', 'bytes=262144-266239',
      size === 4000000 ? windowRange : 'bytes=888832-1099999'])
    for (const c of app.calls.slice(2)) {
      assert.equal(c.url, ready.url)
      assert.equal(c.cookies, false)
      assert.equal(c.userAgent, 'Coda Android')
      assert.deepEqual(Object.keys(c.headers), ['Range'])
    }
    assert.ok(paths(app).every(p => JSON.parse(p[6]).continuation))
    clean(app.logs)
    app.dispose()
  }
})

test('Android confirms fresh signed media after a partial 403, without changing recordings or replaying a refused address', async () => {
  for (const mode of ['rotate', 'other', 'removed', 'same', 'repeat', 'login', 'wrong', 'language', '401', '429', 'initial']) {
    let loads = 0
    const app = host(c => {
      if (c.path === 'player') {
        const fresh = ++loads === 2
        const data = longPlayer(longFile(fresh && mode !== 'same' && mode !== 'other' ? 'new' : 'old'))
        if (fresh && mode === 'login') data.playabilityStatus.status = 'LOGIN_REQUIRED'
        if (fresh && mode === 'wrong') data.videoDetails.videoId = 'wrongVideo1'
        if (fresh && mode === 'language') data.streamingData.adaptiveFormats[0].audioTrack = { id: 'dub', audioIsDefault: true }
        if (mode === 'other' || mode === 'removed') {
          const alt = longFile(fresh ? 'other2' : 'other1')
          Object.assign(alt, { itag: 251, mimeType: 'audio/webm; codecs="opus"',
            url: alt.url.replace('itag=140', 'itag=251').replace('audio%2Fmp4', 'audio%2Fwebm') })
          if (fresh && mode === 'removed') data.streamingData.adaptiveFormats.length = 0
          data.streamingData.adaptiveFormats.push(alt)
        }
        return reply(data)
      }
      if (mode === 'initial' || c.headers.Range === windowRange && (loads === 1 || mode === 'repeat')) {
        return reply('', Number(mode) || 403)
      }
      return segment(c)
    }, { platform: 'android' })
    await app.caps['auth@1'].restoreSession(session)
    if (mode === 'rotate' || mode === 'other' || mode === 'removed') {
      const item = await source(app, fullSong)
      assert.equal(item.format, mode === 'rotate' ? 'm4a' : 'opus')
      assert.ok(item.url.includes(mode === 'rotate' ? 'sig=new' : 'sig=other2'))
      const trace = JSON.parse(paths(app)[0][6])
      assert.ok(trace.renewed && trace.continuation && trace.lastHttp === 403)
      assert.equal(app.calls.at(-1).headers.Range, windowRange)
      assert.equal((await source(app, fullSong)).format, item.format)
      assert.ok((await api(app).qualityOptions(fullSong)).some(t => !t.restriction && t.title === item.title))
      assert.equal(app.calls.length, 6)
    } else {
      const issue = ({ login: 910, wrong: 902, language: 930, 429: 939 })[mode] ?? 937
      await assert.rejects(source(app, fullSong), e => androidIssue(e, issue))
      assert.equal(paths(app).length, 0)
      if (mode === 'same' || mode === 'repeat') {
        await assert.rejects(source(app, fullSong), e => androidIssue(e, 937))
        assert.equal(app.calls.length, mode === 'same' ? 4 : 6)
      }
    }
    assert.equal(loads, Number(mode) || mode === 'initial' ? 1 : 2)
    assert.ok(app.calls.filter(c => c.path === 'player').every(c => c.json.videoId === song.id &&
      c.headers.Cookie === app.calls[0].headers.Cookie && c.json.context.client.clientName === 'WEB_REMIX'))
    clean(app.logs)
    app.dispose()
  }
  assert.deepEqual(decode(-315), { issue: 937, http: 403, phase: 'continuation', renewed: true, format: 'aac' })
})

test('Android preserves the address only for the same grant after 55s, and rechecks bytes on every renewal', async () => {
  let now = Date.now(), sig = 'old', tag = '"one"'
  const app = host(c => c.path === 'player' ? reply(longPlayer(longFile(sig))) :
    segment(c, c.headers.Range === windowRange ? tag : '"one"'),
  { platform: 'android', clock: class extends Date { static now() { return now } } })
  const initial = await source(app, fullSong)
  now += 55000
  assert.equal((await source(app, fullSong)).url, initial.url)
  assert.equal(app.calls.length, 6)
  const explicit = { ...fullSong, refreshAudio: true }
  assert.equal((await source(app, explicit)).url, initial.url)
  assert.equal(app.calls.length, 9)
  sig = 'new'
  const next = await source(app, explicit)
  assert.notEqual(next.url, initial.url)
  await app.caps['auth@1'].restoreSession(session)
  assert.notEqual((await source(app, fullSong)).url, next.url)
  tag = '"changed"'
  await assert.rejects(source(app, explicit), e => androidIssue(e, 940))
  clean(app.logs)
  app.dispose()
})

test('Android never hands off an invalid, redirected or incomplete continuation', async () => {
  for (const mode of ['redirect', 'short', 'wrong', '416']) {
    const app = run(longPlayer(), {}, c => {
      if (c.headers.Range !== windowRange) return segment(c)
      if (mode === 'redirect') return reply('', 302, { Location: c.url.replace('test.', 'edge.') })
      if (mode === '416') return reply('', 416)
      const range = mode === 'short' ? 'bytes=888832-1150974' : 'bytes=0-262143'
      return reply(new Uint8Array(mode === 'short' ? 262143 : 262144), 206, { 'Content-Range': range.replace('=', ' ') + '/4000000', ETag: '"one"' })
    })
    await assert.rejects(source(app, fullSong), e => androidIssue(e, mode === 'redirect' ? 948 : mode === '416' ? 939 : 940))
    assert.equal(app.calls.length, 3)
    assert.equal(paths(app).length, 0)
    app.dispose()
  }
})

test('iOS checks the header and a disjoint seek on the same anonymous URL, then reuses only a recent proof', async () => {
  let now = Date.now()
  const app = run(player(), { platform: 'ios', clock: class extends Date { static now() { return now } } })
  await app.caps['auth@1'].restoreSession(session)
  await api(app).qualityOptions(song)
  assert.equal(app.calls.length, 1)
  const [a, b] = await Promise.all([source(app), source(app)])
  assert.equal(a.url, b.url)
  assert.equal(a.boundedRanges, undefined)
  assert.ok(app.calls[0].headers.Authorization)
  const checks = app.calls.slice(1)
  assert.deepEqual(checks.map(c => c.headers.Range), ['bytes=0-4095', 'bytes=262144-266239'])
  for (const c of checks) {
    assert.equal(c.url, a.url)
    assert.equal(c.redirect, 'manual')
    assert.equal(c.cookies, false)
    assert.equal(c.userAgent, undefined)
    assert.ok(c.timeout > 0 && c.timeout <= 2000)
    assert.deepEqual({ ...c.headers }, { Range: c.headers.Range, Accept: '*/*', 'Icy-MetaData': '1', 'Accept-Encoding': 'identity' })
  }
  assert.equal((await source(app)).url, a.url)
  assert.equal(app.calls.length, 3)
  now += 5100
  await source(app)
  assert.equal(app.calls.length, 5)
  now += 3100
  await source(app)
  assert.equal(app.calls.length, 8)
  clean(app.logs)
})

test('iOS renews a stale player before filtering qualities or selecting a file, with no retry loop', async () => {
  for (const mode of ['options', 'source', 'stale', 'track', 'denied']) {
    let loads = 0
    const app = host(c => {
      if (c.path !== 'player') return mode === 'denied' ? reply('', 403) : media(c)
      const data = player()
      if (++loads === 1 || mode === 'stale') data.streamingData.expiresInSeconds = '59'
      else if (mode === 'track' && loads === 2) {
        data.streamingData.adaptiveFormats[0].audioTrack = { id: 'other', audioIsDefault: true }
      }
      return reply(data)
    }, { platform: 'ios' })
    if (mode === 'options') {
      assert.equal((await api(app).qualityOptions(song))[0].restriction, undefined)
      assert.equal(app.calls.length, 2)
    }
    const issue = { stale: 929, track: 930, denied: 937 }[mode]
    if (issue) await assert.rejects(source(app), e => e.details.issue === issue)
    else assert.equal((await source(app)).format, 'm4a')
    assert.equal(loads, 2)
    assert.equal(app.calls.length, issue ? mode === 'denied' ? 3 : 2 : 4)
    if (mode === 'track') {
      await source(app)
      assert.equal(loads, 3)
    }
    clean(app.logs)
    app.dispose()
  }
})

test('iOS limits reads on small or unknown files and never retries an unsigned denial', async () => {
  for (const size of [undefined, 6144, 1000000]) {
    const track = { ...file(), url: 'https://test.googlevideo.com/videoplayback?itag=140', contentLength: size }
    const app = run(player(track), { platform: 'ios' }, c =>
      size === 1000000 ? reply('', 403) : prefix('m4a', c.headers.Range, size))
    if (size === 1000000) await assert.rejects(source(app), e => e.details.issue === 937)
    else assert.equal((await source(app)).size, size)
    assert.equal(app.calls.length, size ? 2 : 1)
    app.dispose()
  }
})

test('iOS refreshes a denied signed URL only once, preserving the recording and the player session', async () => {
  for (const mode of ['fresh', 'unchanged', 'denied', 'track', 'login', '401', '429']) {
    let loads = 0
    const app = host(c => {
      if (c.path === 'player') {
        const data = player()
        if (++loads === 2) {
          const track = data.streamingData.adaptiveFormats[0]
          track.url = mode === 'unchanged' ? track.url + '&cpn=changed' : track.url.replace('sig=private', 'sig=new')
          if (mode === 'track') track.audioTrack = { id: 'dub', audioIsDefault: true }
          if (mode === 'login') data.playabilityStatus.status = 'LOGIN_REQUIRED'
        }
        return reply(data)
      }
      if (loads === 1 && c.headers.Range !== 'bytes=0-4095') return reply('', Number(mode) || 403)
      return mode === 'denied' && loads === 2 ? reply('', 403) : media(c)
    }, { platform: 'ios' })
    await app.caps['auth@1'].restoreSession(session)
    if (mode === 'fresh') {
      assert.ok((await source(app)).url.includes('&sig=new'))
      const shape = JSON.parse(paths(app).at(-1)[6])
      assert.ok(shape.renewed && shape.seekRange && shape.lastHttp === 403 && shape.reads === 4)
    } else {
      const issue = ({ track: 930, login: 910, 429: 939 })[mode] ?? 937
      await assert.rejects(source(app), e => e.details.issue === issue)
      assert.equal(paths(app).length, 0)
      if (mode === 'unchanged' || mode === 'denied') {
        await assert.rejects(source(app), e => e.details.issue === 937)
        assert.match((await api(app).qualityOptions(song))[0].restriction, /^\[937\]/)
      }
    }
    assert.equal(loads, Number(mode) ? 1 : 2)
    const queries = app.calls.filter(c => c.path === 'player')
    assert.ok(queries.every(c => c.json.videoId === song.id && c.headers.Cookie === queries[0].headers.Cookie &&
      c.json.context.client.clientName === 'WEB_REMIX'))
    assert.equal(app.calls.length - loads, mode === 'fresh' ? 4 : mode === 'denied' ? 3 : 2)
    clean(app.logs)
  }
})

test('iOS rejects mismatched seek data and falls back to another same-track AAC at its true tier', async () => {
  for (const failure of ['offset', 'size', 'etag', '200', '416', 'timeout']) {
    const data = player()
    const low = file()
    Object.assign(low, { itag: 139, audioQuality: 'AUDIO_QUALITY_LOW', bitrate: 48000,
      url: low.url.replace('itag=140', 'itag=139') })
    data.streamingData.adaptiveFormats.push(low)
    const app = run(data, { platform: 'ios' }, async c => {
      if (c.url.includes('itag=139')) return media(c)
      const seek = c.headers.Range !== 'bytes=0-4095'
      if (seek && failure === 'timeout') throw { code: 'timeout' }
      if (seek && Number(failure)) return reply('', Number(failure))
      const range = seek && failure === 'offset' ? 'bytes 0-4095' : c.headers.Range.replace('=', ' ')
      return reply(await prefix().bytes(), 206, { 'Content-Range': range + (seek && failure === 'size' ? '/999999' : '/1000000'),
        ETag: seek && failure === 'etag' ? '"changed"' : '"original"' })
    })
    const result = await source(app)
    assert.equal(result.quality, 'standard')
    assert.equal(result.bitrate, 48000)
    assert.equal(app.calls.length, 5)
    assert.ok(JSON.parse(paths(app)[0][6]).downgrade)
    assert.equal((await source(app)).url, result.url)
    assert.equal(app.calls.length, 5)
    clean(app.logs)
  }
})

test('indexed AAC checks a nonzero range once and leaves the first read to Android', async () => {
  for (const variant of ['legacyI', 'web']) {
    const f = file()
    const data = player(f)
    const app = run(data, { variant })
    const [a, b] = await Promise.all([source(app), source(app)])
    assert.equal(a.url, b.url)
    assert.equal(a.format, 'm4a')
    assert.equal(sourceFormat(data, song.id, a.url), f)
    assert.equal(a.bitrate, 128000)
    assert.equal(a.durationMs, 60000)
    assert.equal(a.size, 1000000)
    const current = variant === 'web'
    const fields = ['bitrate', 'durationMs', 'format', 'quality', 'size', 'title', 'url']
    if (current) fields.push('boundedRanges')
    assert.deepEqual(Object.keys(a).sort(), fields.sort())
    if (current) assert.equal(a.boundedRanges, true)
    assert.equal(app.calls.filter(c => c.path === 'player').length, 1)
    assert.equal(app.calls.filter(c => c.path === '/videoplayback').length, 1)
    assert.equal(app.calls[1].headers.Range, current ? 'bytes=262144-266239' : 'bytes=0-4095')
    assert.equal(app.calls[1].url, a.url)
    if (current) assert.ok(paths(app).every(r => r[4] === 'native' && JSON.parse(r[6]).native))
    clean(app.logs)
  }
})

test('original signed AAC survives envelope, preview-only ads, three session types and a fresh nonce per account', async () => {
  const f = file()
  const { wire } = testEnvelope(30, 30)
  f.signatureCipher = 'url=' + encodeURIComponent(f.url.replace('&sig=private', '&n=abcdefghijklmnopqr')) +
    '&sp=sig&s=' + encodeURIComponent(wire)
  delete f.url
  for (const premium of [false, true]) {
    const data = { ...player(f), ...previewAds() }
    const app = run(data)
    const guest = await source(app)
    assert.equal(app.calls.length, 2)
    assert.equal(app.calls[0].headers.Cookie, undefined)
    data.responseContext = { mainAppWebResponseContext: { isPremium: premium } }
    await app.caps['auth@1'].restoreSession(session)
    const member = await source(app)
    assert.equal(app.calls.length, 4)
    assert.ok(app.calls[2].headers.Authorization)
    const params = a => new URL(a.url).searchParams
    assert.notEqual(params(guest).get('cpn'), params(member).get('cpn'))
    for (const item of [guest, member]) {
      assert.equal(sourceFormat(data, song.id, item.url), f)
      assert.equal(params(item).get('n'), 'f6FCi5s67ARMHK')
      assert.equal(params(item).getAll('sig').length, 1)
      assert.equal(params(item).getAll('cpn').length, 1)
    }
    clean(app.logs)
  }
})

test('ambiguous AAC metadata retains the bounded probe, including missing signed timing and re-voiced tracks', async () => {
  for (const change of [
    f => { delete f.indexRange }, f => { f.initRange.start = '1' },
    f => { f.initRange.end = '722x' }, f => { f.indexRange.start = 722 }, f => { f.indexRange.end = 131072 },
    f => { f.indexRange.end = Number.MAX_SAFE_INTEGER + 1 }, f => { f.audioChannels = 6 },
    f => { f.audioSampleRate = 0 }, f => { f.isDrc = true }, f => { f.isVb = true },
    f => { f.isVb = 'true' }, f => { f.isDrc = 'true' }, f => { f.xtags = 'vb=1' }, f => { f.mimeType = 'audio/mp4' },
    f => { delete f.lastModified }, f => { delete f.contentLength },
    f => { f.url = f.url.replace(',dur,lmt', ',lmt') }, f => { f.url += '&n=unknown' },
    f => { f.url = f.url.replace(',clen,dur', ',dur') }, f => { f.url = f.url.replace('&sig=private', '') }
  ]) {
    const f = file()
    change(f)
    const app = run(player(f))
    await source(app)
    assert.equal(app.calls.length, 2, change.toString())
    assert.equal(app.calls[1].headers.Range, 'bytes=0-4095')
    assert.equal(paths(app).at(-1)[4], 'range')
    clean(app.logs)
  }
})

test('only adaptive audio renditions use the native first read', async () => {
  const data = player()
  data.streamingData = { formats: [file()] }
  const app = run(data)
  await source(app)
  assert.equal(app.calls.length, 2)
  assert.equal(paths(app).at(-1)[4], 'range')
  clean(app.logs)
})

test('signed size, length, version and track rights are checked before native handoff', async () => {
  for (const [change, issue] of [
    [f => { f.url = f.url.replace('dur=60.', 'dur=15.') }, 902],
    [f => { f.lastModified = '1780000000000001' }, 928],
    [f => { f.contentLength = '2000000' }, 928],
    [f => { f.url += '&dur=60' }, 928],
    [f => { f.url += '&range=0-4095' }, 925],
    [f => { f.url += '&sabr=1' }, 924],
    [f => { f.drmFamilies = ['private'] }, 921],
    [(_, d) => { d.videoDetails.videoId = 'ABCDEFGHIJK' }, 902],
    [(_, d) => { d.playabilityStatus = { status: 'LOGIN_REQUIRED' } }, 910],
    [(_, d) => { d.playabilityStatus.audioOnlyPlayability = {} }, 917],
    [(_, d) => { d.videoDetails.isAd = true }, 902]
  ]) {
    const f = file(), data = player(f)
    change(f, data)
    const app = run(data)
    await assert.rejects(source(app), e => e.details.issue === issue)
    assert.equal(app.calls.length, 1)
    assert.equal(paths(app).length, 0)
    clean(app.logs)
  }
})

test('Android duration mismatch is per invocation, never rewritten, and an earlier refusal wins across tiers', async () => {
  const wrong = { ...song, durationMs: 64000 }
  const app = run(player())
  await assert.rejects(source(app, wrong), e => e.details.issue === 902)
  assert.match((await api(app).qualityOptions(wrong))[0].restriction, /^\[902\]/)
  assert.equal((await source(app)).durationMs, 60000)
  assert.equal((await api(app).qualityOptions(song))[0].restriction, undefined)
  assert.equal(app.calls.length, 2)
  const low = { ...file(), itag: 139, audioQuality: 'AUDIO_QUALITY_LOW', url: file().url.replace('itag=140', 'itag=139') }
  delete low.initRange
  const data = player()
  data.streamingData.adaptiveFormats.push(low)
  const blocked = run(data, {}, () => reply('', 403))
  await assert.rejects(api(blocked).getAudioSource(song, 'standard'), e => e.details.issue === 937)
  await assert.rejects(source(blocked), e => e.details.issue === 937)
  assert.equal(blocked.calls.length, 2)
  clean(blocked.logs)
})

test('native read verifier checks every redirect before requesting exactly the requested bytes', async () => {
  const first = file().url, next = first.replace('test.', 'edge.')
  const calls = []
  const answer = await readMediaRange(first, 500, 599, 'forward', 1000000, async (url, start, end, phase) => {
    calls.push([start, end, phase])
    if (url === first) return { status: 302, location: next }
    assert.equal(url, next)
    return { status: 206, media: Buffer.alloc(100), contentRange: 'bytes 500-599/1000000' }
  })
  assert.equal(answer.total, 1000000)
  assert.deepEqual(calls, [[500, 599, 'forward'], [500, 599, 'forward']])
  for (const target of [first, next.replace('id=private', 'id=other'), next.replace('googlevideo.com', 'invalid.example')]) {
    let attempts = 0
    await assert.rejects(readMediaRange(first, 0, 4095, 'verify', 1000000, () => {
      attempts++
      return { status: 302, location: target }
    }), /Unconfirmed media redirect/)
    assert.equal(attempts, 1)
  }
})

test('a wrong AAC seek interval cannot reach the player and a same-tier Opus file can recover', async () => {
  const data = player()
  const url = 'https://test.googlevideo.com/videoplayback?itag=251&mime=audio%2Fwebm&expire=4102444800&sig=private'
  data.streamingData.adaptiveFormats.push({ itag: 251, mimeType: 'audio/webm', bitrate: 155000, url })
  for (const answer of [prefix(), reply('', 416), reply('', 503)]) {
    const app = run(data, {}, c => c.url === url ? prefix('opus') : answer)
    assert.equal((await source(app)).format, 'opus')
    assert.equal((await source(app)).url, url)
    assert.deepEqual(app.calls.slice(1).map(c => c.headers.Range), ['bytes=262144-266239', 'bytes=0-4095'])
    const trace = JSON.parse(paths(app)[0][6])
    assert.equal(trace.fallback, true)
    assert.equal(trace.lastHttp, answer.status)
    assert.equal(trace.mediaHttp, 206)
    assert.equal(trace.selected, 2)
    clean(app.logs)
  }
  const blocked = run(data, {}, () => reply('', 403))
  await assert.rejects(source(blocked), e => e.details.issue === 937 && e.details.structure.seekRange)
  assert.equal(blocked.calls.length, 2)
})

test('a native HTTP failure renews only that recording and rechecks the fresh grant', async () => {
  let count = 0
  const app = host(c => {
    if (c.path !== 'player') return media(c)
    const data = player()
    data.videoDetails.videoId = c.json.videoId
    data.streamingData.adaptiveFormats[0].url += '&v=' + (++count)
    if (count === 4) data.playabilityStatus.status = 'LOGIN_REQUIRED'
    return reply(data)
  }, { platform: 'android' })
  const other = { ...song, id: 'secondSong1' }
  const first = await source(app)
  const second = await source(app, other)
  const fresh = { ...song, refreshAudio: true }
  const changed = await source(app, fresh)
  assert.notEqual(changed.url, first.url)
  assert.equal(changed.boundedRanges, true)
  assert.equal((await source(app, other)).url, second.url)
  assert.equal((await source(app)).url, changed.url)
  assert.equal(count, 3)
  assert.equal(app.calls.length, 6)
  assert.ok(paths(app).some(r => JSON.parse(r[6]).hostRefresh))
  await assert.rejects(source(app, fresh), e => e.details.issue === 910)
  assert.equal(app.calls.length, 7)
  clean(app.logs)
  const apple = run(player(), { platform: 'ios' })
  await source(apple)
  assert.equal((await source(apple, fresh)).boundedRanges, undefined)
  assert.deepEqual(apple.calls.map(c => c.path), ['player', '/videoplayback', '/videoplayback'])
})

test('a player refresh cannot switch the handed-off recording to another audio language', async () => {
  let reads = 0
  const app = host(c => {
    if (c.path !== 'player') return media(c)
    const f = file()
    f.audioTrack = { id: ++reads === 1 ? 'original' : 'alternate', audioIsDefault: true }
    return reply(player(f))
  }, { platform: 'android' })
  await source(app)
  await assert.rejects(source(app, { ...song, refreshAudio: true }), e => e.details.issue === 930)
  assert.equal(app.calls.length, 3)
})
