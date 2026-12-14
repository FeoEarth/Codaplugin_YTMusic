import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host, reply } from './host.mjs'

const song = { id: 'abcdefghijk' }
const privateUrl = 'https://test.googlevideo.com/videoplayback?key=private-value'
const aac = (overrides = {}) => ({ bitrate: 128000, mimeType: 'audio/mp4; codecs="mp4a.40.2"', url: privateUrl, ...overrides })
const opus = aac({ mimeType: 'audio/webm; codecs="opus"', bitrate: 155000 })
const signed = aac({ signatureCipher: 'private-signature', url: undefined })
const ok = { status: 'OK', audioOnlyPlayability: { audioOnlyPlayabilityRenderer: {
  audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED'
} } }
const player = (tracks, extra = {}) => ({
  playabilityStatus: ok, videoDetails: { videoId: song.id }, streamingData: { adaptiveFormats: tracks }, ...extra
})
const appFor = (data, platform = 'ios', status = 200) => host(() => reply(data, status), { platform })
const source = (app, tier = 'higher') => app.caps['playback.audio@1'].getAudioSource(song, tier)
const options = app => app.caps['playback.audio@1'].qualityOptions(song)
function safe(app, ...details) {
  assert.doesNotMatch(JSON.stringify([app.logs, ...details]), /private-|https?:|googlevideo|abcdefghijk|@|Bearer|SAPISID/i)
}
async function denied(app, diagnostic, kind = 'no-stream', action = source) {
  await assert.rejects(action(app), e => {
    assert.equal(e.code, kind)
    assert.equal(e.details.code, diagnostic)
    assert.ok(e.message.startsWith('[' + diagnostic + '] '))
    assert.ok(Object.values(e.details.structure).every(v => typeof v === 'boolean' || Number.isInteger(v)))
    safe(app, e.message, e.details)
    return true
  })
}

test('authorization failure, age verification and an explicit audio-only restriction override direct URLs', async () => {
  for (const [status, diagnostic, kind] of [
    [{ status: 'LOGIN_REQUIRED' }, 910, 'auth-required'],
    [{ status: 'UNPLAYABLE', errorScreen: { playerErrorMessageRenderer: { subreason: { simpleText: 'Premium' } } } }, 911, 'membership-required'],
    [{ status: 'UNPLAYABLE', reason: '当前地区' }, 912, 'region-blocked'],
    [{ status: 'AGE_CHECK_REQUIRED' }, 913, 'verification-required'],
    [{ status: 'CONTENT_CHECK_REQUIRED' }, 913, 'verification-required'],
    [{ status: 'ERROR', reason: 'removed' }, 914, 'not-found'],
    [{ status: 'OTHER', reason: 'private-reason' }, 915, 'no-stream'],
    [{ status: 'OK', audioOnlyPlayability: { audioOnlyPlayabilityRenderer: { audioOnlyAvailability: 'FEATURE_AVAILABILITY_DISABLED' } } }, 917, 'no-stream'],
    [{ status: 'OK', audioOnlyPlayability: {} }, 917, 'no-stream']
  ]) {
    const app = appFor(player([aac()], { playabilityStatus: status }))
    await denied(app, diagnostic, kind)
    await denied(app, diagnostic, kind, options)
    assert.equal(app.calls.length, 1)
    assert.equal(app.calls[0].json.context.client.clientName, 'WEB_REMIX')
  }
  await denied(appFor({}, 'android', 403), 916, 'refused')
  await denied(appFor({ error: { code: 401, message: 'private-account' } }), 910, 'auth-required')
})

test('distinguish malformed player responses, a different video, muxed video and manifest-only media', async () => {
  for (const [data, diagnostic] of [
    [[], 900], [{ streamingData: {} }, 901], [player([aac()], { videoDetails: { videoId: 'private-other' } }), 902],
    [{ playabilityStatus: ok }, 903], [player([]), 904], [player([{ mimeType: 'video/mp4', url: privateUrl }]), 905],
    [player([aac({ bitrate: 0 })]), 906], [player([{}]), 907], [player([aac()], { videoDetails: { isLive: true } }), 918],
    [player([], { streamingData: { serverAbrStreamingUrl: privateUrl } }), 924],
    [player([], { streamingData: { hlsManifestUrl: privateUrl } }), 925],
    [player([], { streamingData: { dashManifestUrl: privateUrl } }), 925]
  ]) {
    const app = appFor(data)
    await denied(app, diagnostic, diagnostic <= 907 && diagnostic !== 905 ? 'invalid-response' : 'no-stream')
    assert.equal(app.calls.length, 1)
  }
})

test('ten source calls and four quality queries for a blocked track share data but return no playable descriptor', async () => {
  const data = player([signed, { ...signed, bitrate: 64000 }, { ...signed, bitrate: 132000, isDrc: true }, {
    ...opus, url: undefined, cipher: 'private-cipher' }], {
    adSlots: [{}, {}], playerAds: [{ 'private-key': 'private-text' }],
    playbackTracking: { videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback?private-hidden' } }
  })
  const app = appFor(data, 'android')
  await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-1', sid: 'private-2' })
  for (let i = 0; i < 10; i++) await denied(app, 923)
  for (let i = 0; i < 4; i++) {
    const tiers = await options(app)
    assert.equal(tiers.length, 2)
    assert.ok(tiers.every(x => x.restriction.startsWith('[923] ') && !x.url))
    safe(app, tiers)
  }
  const shape = JSON.parse(app.logs.find(row => row[0] === 'YTM player')[2])
  assert.equal(shape.cipher, 4)
  assert.equal(shape.direct, 0)
  assert.equal(shape.adSlots, 2)
  assert.equal(shape.audio, 4)
  await app.caps['reports@1'].reportPlayback({ song, type: 'start' })
  assert.equal(app.calls.length, 1)
})

test('protected or unusable formats have separate fail-closed diagnostics and never trigger a fallback client', async () => {
  for (const [track, code] of [
    [aac({ drmFamilies: ['private-drm'] }), 921], [aac({ fairPlayKeyUri: privateUrl }), 921],
    [aac({ licenseInfos: [{}] }), 921], [signed, 922], [aac({ cipher: 'private-sig' }), 922],
    [aac({ url: undefined }), 926], [opus, 927], [aac({ mimeType: 'audio/mp4; codecs="mp4a.40.2, avc1"' }), 927],
    [aac({ url: 'https://test.googlevideo.com.example.com/videoplayback?private-key' }), 928],
    [aac({ url: privateUrl + '&expire=1' }), 929], [aac({ url: privateUrl + '&expire=invalid' }), 929],
    [aac({ audioTrack: { audioIsDefault: false } }), 930], [aac({ requiredHeaders: ['private-auth'] }), 931]
  ]) {
    const app = appFor(player([track]))
    await denied(app, code)
    assert.equal(app.calls.length, 1)
  }
  for (const [extra, code] of [[{ adSlots: [{}] }, 920], [{ adPlacements: [{}] }, 920], [{ playerAds: [{}] }, 920],
    [{ streamingData: { adaptiveFormats: [aac()], licenseInfos: [{}] } }, 921],
    [{ streamingData: { adaptiveFormats: [aac()], expiresInSeconds: '10' } }, 929]]) {
    const app = appFor(player([aac()], extra))
    await denied(app, code)
    assert.ok((await options(app)).every(t => t.restriction.startsWith('[' + code + ']')))
  }
})

test('audio-only formats, DRC fallback, real bitrate and per-device restrictions produce consistent quality choices', async () => {
  const normal = aac({ url: privateUrl + '&expire=' + (Math.floor(Date.now() / 1000) + 3600), averageBitrate: 122000 })
  const drc = aac({ isDrc: true, bitrate: 156000, averageBitrate: 'invalid' })
  const data = player([], { streamingData: { formats: [normal, { mimeType: 'video/mp4', url: privateUrl }],
    adaptiveFormats: [drc, { ...signed, bitrate: 256000 }, { ...opus, bitrate: 80000 }] } })
  const app = appFor(data)
  const tiers = await options(app)
  assert.equal(tiers.length, 3)
  assert.match(tiers[0].restriction, /^\[927\]/)
  assert.equal(tiers[1].restriction, undefined)
  assert.match(tiers[2].restriction, /^\[922\]/)
  safe(app, tiers)
  const resolved = await source(app, 'exhigh')
  assert.equal(resolved.quality, 'higher')
  assert.equal(resolved.bitrate, 122000)
  assert.equal(resolved.url, normal.url)
  assert.equal(resolved.format, 'm4a')
  assert.equal(app.calls.length, 1)
  assert.equal((await source(appFor(player([drc])))).bitrate, 156000)
  assert.equal((await source(appFor(data, 'android'), 'standard')).format, 'opus')
})

test('a credentialed player reply that explicitly reports guest cannot authorize a track', async () => {
  const app = appFor(player([aac()], { responseContext: { mainAppWebResponseContext: { loggedOut: true } } }))
  await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-1', sid: 'private-2', cookieScope: 'youtube.com' })
  await denied(app, 910, 'auth-required')
  assert.equal(app.calls.length, 1)
  assert.equal(new URL(app.calls[0].url).origin, 'https://music.youtube.com')
})

test('guest and signed player permissions are separate from service denial, with no retries or stale failure cache', async () => {
  for (const [user, domain, code] of [[false, 'youtubei.googleapis.com', 932], [true, 'music.youtube.com', 933]]) {
    let granted = false
    const app = host(() => {
      if (!granted) throw { code: 'permission-denied', message: 'private-error', details: { status: 403 } }
      return reply(player([aac()]))
    }, { platform: 'android' })
    if (user) await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-1', sid: 'private-2' })
    await denied(app, code, 'permission-denied')
    await denied(app, code, 'permission-denied', options)
    assert.equal(app.calls.length, 2)
    assert.ok(app.calls.every(c => new URL(c.url).hostname === domain))
    granted = true
    assert.equal((await source(app)).format, 'm4a')
    assert.equal((await options(app)).length, 1)
    assert.equal(app.calls.length, 3)
    safe(app)
  }
})

test('only usable per-format metadata can estimate a missing rate, without changing playback gates', async () => {
  const sized = aac({ bitrate: undefined, contentLength: '3200000', approxDurationMs: '200000' })
  const app = appFor(player([sized]))
  const option = (await options(app))[0]
  const result = await source(app)
  assert.equal(option.title, 'AAC ≈128 kbps')
  assert.equal(result.title, option.title)
  assert.equal(result.bitrate, 128000)
  assert.equal(result.size, 3200000)
  assert.equal(result.durationMs, 200000)
  assert.equal(result.quality, 'higher')
  assert.equal(result.url, privateUrl)
  assert.equal(app.calls.length, 1)
  const normal = await source(appFor(player([{ ...sized, bitrate: 99000, averageBitrate: '96000' }])))
  assert.equal(normal.title, 'AAC 96 kbps')
  const limited = appFor(player([{ ...sized, ...signed, bitrate: undefined }], { adSlots: [{}] }))
  assert.match((await options(limited))[0].restriction, /^\[923\]/)
  await denied(limited, 923)
  const shape = JSON.parse(limited.logs.find(row => row[0] === 'YTM player')[2])
  assert.equal(shape.tiers, 1)
  assert.equal(shape.playable, 0)
  assert.equal(shape.restricted, 1)
  assert.equal(shape.estimated, 1)
  for (const invalid of [0, -1, true, [200000], {}, '0x1000', '1e6', '9007199254740992', null]) {
    await denied(appFor(player([{ ...sized, approxDurationMs: invalid }])), 906, 'invalid-response')
    await denied(appFor(player([{ ...sized, contentLength: invalid }])), 906, 'invalid-response')
  }
  await denied(appFor(player([aac({ url: privateUrl.padEnd(16385, 'x') })])), 928)
})
