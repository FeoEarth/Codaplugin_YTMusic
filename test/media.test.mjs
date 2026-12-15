import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host, androidIssue, prefix, reply } from './host.mjs'

const song = { id: 'abcdefghijk' }
const session = { userid: '@private', api: 'private-api', sid: 'private-sid', authUser: '2' }
const base = 'https://media.googlevideo.com/videoplayback?id=private-object&expire=' + (Math.floor(Date.now() / 1000) + 3600)
const params = '&lsig=private-lsig&sparams=expire%2Cid%2Citag%2Cmime&n=private%2Bopaque&sig=private-sig&c=WEB_REMIX'
const aac = { itag: 140, mimeType: 'audio/mp4', bitrate: 128000, contentLength: '50000',
  url: base + '&itag=140&mime=audio%2Fmp4' + params }
const opus = { itag: 251, mimeType: 'audio/webm', bitrate: 150000, contentLength: '50000',
  url: base + '&itag=251&mime=audio%2Fwebm' + params }
function appFor(check, tracks = [aac], options = {}) {
  return host(c => {
    if (c.path === '/videoplayback') return check(c)
    if (c.path === '/api/stats/playback') return reply('')
    if (c.path !== 'player') throw Error('unexpected transport')
    return reply({
      playabilityStatus: { status: 'OK' }, videoDetails: { videoId: song.id },
      streamingData: { adaptiveFormats: tracks },
      playbackTracking: { videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback?private-stat' } }
    })
  }, { platform: 'android', ...options })
}
const tiers = app => app.caps['playback.audio@1'].qualityOptions(song)
const source = app => app.caps['playback.audio@1'].getAudioSource(song, 'higher')
const start = app => app.caps['reports@1'].reportPlayback({ type: 'start', song })
function safe(app, extra) {
  assert.doesNotMatch(JSON.stringify([app.logs, extra]), /private|https?:|cookie|SAPISID|authorization|abcdefghijk/i)
}

test('Android verifies the exact selected URL once, with the player version, an isolated nonce and no credentials', async () => {
  const app = appFor(() => prefix())
  await app.caps['auth@1'].restoreSession(session)
  assert.equal((await tiers(app))[0].restriction, undefined)
  assert.equal(app.calls.length, 1)
  const item = await source(app)
  assert.equal((await source(app)).url, item.url)
  assert.equal(app.calls.length, 2)
  const [player, media] = app.calls
  assert.ok(player.headers.Cookie && player.headers.Authorization)
  assert.ok(item.url.startsWith(aac.url + '&cver=' + player.json.context.client.clientVersion + '&cpn='))
  const cpn = new URL(item.url).searchParams.get('cpn')
  assert.match(cpn, /^[\w-]{16}$/)
  assert.equal(media.url, item.url)
  assert.equal(media.method, 'GET')
  assert.equal(media.userAgent, 'Coda Android')
  assert.equal(player.userAgent, media.userAgent)
  assert.deepEqual({ ...media.headers }, { Range: 'bytes=0-4095' })
  assert.ok(media.timeout > 0 && media.timeout <= 3500)
  assert.equal(media.cookies, false)
  assert.equal(media.redirect, 'manual')
  assert.ok(!media.body && !media.json && !media.query && !item.context && !item.cpn)
  await start(app)
  await start(app)
  assert.equal(app.calls.length, 3)
  assert.equal(app.calls[2].query.cpn, cpn)
  assert.equal(app.calls[2].headers.Cookie, undefined)
  assert.ok(!JSON.stringify(app.logs).includes(cpn))
  safe(app)
})

test('existing, signed, foreign or ambiguous delivery parameters cannot be overwritten', async () => {
  for (const url of [aac.url + '&cpn=original&cver=original', aac.url + '&lsparams=cpn%2Ccver',
    aac.url.replace('id%2Citag', 'id%2Ccpn%2Ccver%2Citag'), aac.url.replace('WEB_REMIX', 'WEB')]) {
    const app = appFor(() => prefix(), [{ ...aac, url }])
    assert.equal((await source(app)).url, url)
    assert.equal(app.calls[1].url, url)
  }
  for (const url of [aac.url + '&%63=WEB_REMIX', aac.url.replace('.com/', '.com@other.example/'),
    aac.url.replace('https:', 'http:'), aac.url.replace('videoplayback?', 'redirect?')]) {
    const app = appFor(() => prefix(), [{ ...aac, url }])
    await assert.rejects(source(app), e => e.details.code === 928)
    assert.equal(app.calls.length, 1)
  }
  const apple = appFor(c => prefix('m4a', c.headers.Range), [aac], { platform: 'ios' })
  const selected = await source(apple)
  assert.ok(selected.url.startsWith(aac.url + '&cver='))
  assert.deepEqual(apple.calls.slice(1).map(c => c.url), [selected.url, selected.url])
  const mac = appFor(() => assert.fail(), [aac], { platform: 'macos' })
  assert.ok((await source(mac)).url.startsWith(aac.url + '&cver='))
  assert.equal(mac.calls.length, 1)
})

test('permission denial is not a CDN response and can be resolved without a new login', async () => {
  for (const lang of ['en', 'zh-Hans', 'zh-Hant']) {
    let grant = false
    const app = appFor(() => {
      if (!grant) throw { code: 'permission-denied', details: { status: 403 }, message: 'private-token' }
      return prefix()
    }, [aac], { lang })
    await app.caps['auth@1'].restoreSession(session)
    await assert.rejects(source(app), e => {
      assert.equal(e.code, 'permission-denied')
      assert.ok(androidIssue(e, 936))
      assert.equal(e.details.structure.mediaHttp, 0)
      assert.match(e.message, /\*\.googlevideo\.com/)
      safe(app, [e.message, e.details])
      return true
    })
    await start(app)
    assert.equal(app.calls.length, 2)
    grant = true
    assert.equal((await source(app)).format, 'm4a')
    assert.equal(app.calls.length, 3)
  }
})

test('CDN refusals stop delivery across formats, suppress reports and never launch a player', async () => {
  for (const status of [401, 403]) {
    const opened = []
    const app = appFor(() => reply('private-details', status), [aac, opus], { openExternal: async url => opened.push(url) })
    await app.caps['auth@1'].restoreSession(session)
    for (let n = 0; n < 2; n++) await assert.rejects(source(app), e => {
      assert.ok(androidIssue(e, 937))
      assert.equal(e.details.structure.mediaHttp, status)
      safe(app, [e.details, e.message])
      return true
    })
    const restriction = (await tiers(app))[0].restriction
    assert.match(restriction, /^\[937\]/)
    assert.equal(app.logs.filter(([s]) => s.startsWith('[937]')).length, 1)
    await start(app)
    assert.equal(app.calls.length, 2)
    assert.equal(opened.length, 0)
    assert.doesNotMatch(restriction, /ytopen|https?:/i)
    safe(app)
  }
})

test('transport errors, invalid ranges and wrong containers cannot count as media', async () => {
  for (const [check, issue, http] of [
    [() => { throw { code: 'network', details: { status: 403 } } }, 938, 0],
    [() => reply('private', 429), 939, 429], [() => reply('private', 500), 939, 500],
    [() => reply(new Uint8Array(50000)), 940, 200], [() => prefix('opus'), 940, 206],
    [async () => reply((await prefix().bytes()).slice(0, 20), 206, { 'Content-Range': 'bytes 0-19/50000' }), 940, 206],
    [() => reply([0,1], 206), 940, 206], [() => reply(new Uint8Array(500), 200), 940, 200],
    ...['bytes 5-16/50000', 'bytes 0-11/1000', 'bytes 0-15/50000', ''].map(range => [
      () => ({ ...prefix(), headers: { get: key => key === 'Content-Range' ? range : null } }), 940, 206])
  ]) {
    const app = appFor(check)
    await assert.rejects(source(app), e => androidIssue(e, issue) && e.details.structure.mediaHttp === http)
    assert.equal(app.calls.length, 2)
    safe(app)
  }
})

test('a corrupt read selects another container or downgrades to the actual lower tier', async () => {
  const app = appFor(() => prefix(), [opus, aac])
  const chosen = await source(app)
  assert.equal(chosen.format, 'm4a')
  assert.equal(chosen.quality, 'higher')
  assert.equal(app.calls.length, 3)
  assert.ok(app.calls[1].url.startsWith(opus.url))
  assert.equal(chosen.url, app.calls[2].url)
  assert.match((await tiers(app))[0].title, /^AAC/)
  assert.equal((await source(app)).url, chosen.url)
  assert.equal(app.calls.length, 3)
  const lower = appFor(() => prefix(), [opus, { ...aac, bitrate: 64000 }])
  const degraded = await source(lower)
  assert.equal(degraded.quality, 'standard')
  assert.equal(degraded.bitrate, 64000)
  assert.equal(lower.calls.length, 3)
  assert.ok((await tiers(lower)).find(t => t.quality === 'higher').restriction)
})

test('an outstanding media read cannot block a second caller or survive an account change', async () => {
  let release, first = true, entered
  const started = new Promise(resolve => { entered = resolve })
  const app = appFor(() => {
    if (!first) return prefix()
    first = false
    return new Promise(resolve => { release = resolve; entered() })
  })
  const old = source(app)
  await started
  const current = await source(app)
  await app.caps['auth@1'].restoreSession(session)
  release(prefix())
  await assert.rejects(old, e => e.code === 'cancelled')
  assert.notEqual((await source(app)).url, current.url)
  assert.equal(app.calls.filter(c => c.path === '/videoplayback').length, 3)
})

test('a validated Content-Range supplies missing file size without mistaking chunk length for total', async () => {
  const track = { ...aac, contentLength: undefined }
  const app = appFor(() => prefix(), [track])
  assert.equal((await source(app)).size, 50000)
  const unknown = appFor(() => ({ ...prefix(), headers: { get: key => key === 'Content-Range' ? 'bytes 0-4095/*' : null } }), [track])
  await assert.rejects(source(unknown), e => e.details.issue === 940)
  for (const total of ['11', '0', '9007199254740992']) {
    const invalid = appFor(() => ({ ...prefix(), headers: { get: key => key === 'Content-Range' ? 'bytes 0-4095/' + total : null } }), [track])
    await assert.rejects(source(invalid), e => androidIssue(e, 940))
  }
})

test('a faster track cannot silently change the default language on selection or format fallback', async () => {
  const primary = { ...aac, audioTrack: { id: 'private-original', audioIsDefault: true } }
  const alternate = { ...opus, audioTrack: { id: 'private-other' } }
  const app = appFor(() => prefix(), [alternate, primary])
  const chosen = await source(app)
  assert.equal(chosen.format, 'm4a')
  assert.ok(!chosen.trackId && !chosen.defaultTrack)
  assert.match((await tiers(app))[0].title, /^AAC/)
  const wrong = appFor(() => prefix('opus'), [primary, alternate])
  await assert.rejects(source(wrong), e => androidIssue(e, 940))
  assert.equal(wrong.calls.length, 2)
  safe(wrong)
  const same = appFor(() => prefix('opus'), [primary, { ...opus, audioTrack: { id: 'private-original' } }])
  assert.equal((await source(same)).format, 'opus')
  assert.equal(same.calls.length, 3)
  safe(same)
})

test('Android prefers documented AAC in tier and can recover a missing HTTP total with the original Opus track', async () => {
  const tracks = [opus, aac].map(f => ({ ...f, approxDurationMs: '60000' }))
  const selected = appFor(() => prefix(), tracks)
  const item = await source(selected)
  assert.equal(item.format, 'm4a')
  assert.equal(item.bitrate, 128000)
  assert.equal(item.quality, 'higher')
  assert.match((await tiers(selected))[0].title, /^AAC 128/)
  assert.equal(selected.calls.length, 2)
  const fallback = appFor(c => c.url.startsWith(opus.url) ? prefix('opus') :
    { ...prefix(), headers: { get: key => key === 'Content-Range' ? 'bytes 0-4095/*' : null } }, tracks)
  const alternate = await source(fallback)
  assert.equal(alternate.format, 'opus')
  assert.equal(alternate.bitrate, 150000)
  assert.match((await tiers(fallback))[0].title, /^Opus 150/)
  assert.equal(fallback.calls.length, 3)
  const high = appFor(() => prefix('opus'), [{ ...tracks[0], bitrate: 260000 }, tracks[1]])
  assert.equal((await high.caps['playback.audio@1'].getAudioSource(song, 'exhigh')).format, 'opus')
  const drc = appFor(() => prefix('opus'), [tracks[0], { ...tracks[1], isDrc: true }])
  assert.equal((await source(drc)).format, 'opus')
  assert.equal(drc.calls.length, 2)
})

test('each CDN hop has a new isolated grant, correct range and one final cached URL, including signed-in sessions', async () => {
  const redirected = aac.url.replace('media.', 'edge.').replace('private-lsig', 'edge-lsig') + '&redirect_counter=1'
  const final = redirected.replace('edge.', 'end.').replace('private%2Bopaque', 'private%2Froute')
  const app = appFor(c => c.url === final ? prefix() :
    reply('private', c.url === redirected ? 307 : 302, { Location: c.url === redirected ? final.slice(6) : redirected }))
  await app.caps['auth@1'].restoreSession(session)
  assert.equal((await source(app)).url, final)
  assert.equal((await source(app)).url, final)
  assert.equal(app.calls.length, 4)
  const [player, initial, ...followed] = app.calls
  assert.equal(player.redirect, 'error')
  assert.ok(player.headers.Authorization)
  assert.deepEqual(followed.map(c => c.url), [redirected, final])
  for (const call of app.calls.slice(1)) {
    assert.equal(call.redirect, 'manual')
    assert.equal(call.method, 'GET')
    assert.equal(call.cookies, false)
    assert.equal(call.userAgent, 'Coda Android')
    assert.deepEqual({ ...call.headers }, { Range: 'bytes=0-4095' })
    assert.equal(call.body, undefined)
  }
  assert.equal(app.logs.filter(row => row[2] === 'redirect').length, 2)
  assert.equal(JSON.parse(app.logs.at(-1)[6]).redirects, 2)
  await start(app)
  const stat = app.calls.at(-1)
  assert.equal(stat.redirect, 'error')
  assert.equal(stat.query.cpn, new URL(initial.url).searchParams.get('cpn'))
  safe(app)
})

test('CDN edge refusals, permission denial, rate limits and hidden redirects cannot select another format or start a report', async () => {
  for (const [issue, answer] of [
    [936, () => { throw { code: 'permission-denied' } }], [937, () => reply('', 403)],
    [939, () => reply('', 429)], [948, () => ({ ...prefix('opus'), redirected: true })]
  ]) {
    const app = appFor(c => c.url.includes('redirect_counter=1') ? answer() :
      reply('', 302, { Location: c.url + '&redirect_counter=1' }), [opus, aac])
    await app.caps['auth@1'].restoreSession(session)
    await assert.rejects(source(app), e => {
      assert.equal(e.details.issue, issue)
      assert.equal(e.details.structure.redirects, 1)
      safe(app, [e.message, e.details])
      return true
    })
    if (issue === 937) await assert.rejects(source(app), e => e.details.issue === issue)
    await start(app)
    assert.equal(app.calls.length, 3)
  }
})

test('a cancelled account cannot follow a late Location on the new account', async () => {
  let release, entered
  const sent = new Promise(resolve => { entered = resolve })
  const app = appFor(() => new Promise(resolve => { entered(); release = resolve }))
  const pending = source(app)
  await sent
  await app.caps['auth@1'].restoreSession(session)
  release(reply('', 302, { Location: aac.url.replace('media.', 'edge.') }))
  await assert.rejects(pending, e => e.code === 'cancelled')
  assert.equal(app.calls.length, 2)
  safe(app)
})

test('candidate queue deduplicates exact URLs, limits retries and reports the delivered tier', async () => {
  const lower = { ...aac, bitrate: 64000, url: aac.url + '&lower=1' }
  const tracks = [opus, { ...opus }, aac, lower, { ...lower, url: lower.url + '&backup=1' }]
  for (const status of [404, 408, 416, 502, 503, 504, 0]) {
    const app = appFor(c => {
      if (c.url.startsWith(lower.url)) return prefix()
      if (!status) throw { code: 'network' }
      return reply('', status)
    }, tracks)
    const result = await source(app)
    assert.equal(result.quality, 'standard')
    assert.equal(result.bitrate, 64000)
    assert.equal(app.calls.length, 4)
    assert.equal(JSON.parse(app.logs.at(-1)[6]).downgrade, true)
    assert.equal((await source(app)).url, result.url)
    assert.equal(app.calls.length, 4)
    safe(app)
  }
  const failed = appFor(() => reply('', 404), tracks)
  await assert.rejects(source(failed), e => e.details.issue === 939 && e.details.structure.reads === 3)
  assert.equal(failed.calls.length, 4)
})
