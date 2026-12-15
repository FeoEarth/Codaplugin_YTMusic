import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host, prefix, reply } from './host.mjs'
import { previewAds } from './ad-fixture.mjs'
import { testEnvelope } from './envelope.mjs'

const song = { id: 'abcdefghijk' }
const privateUrl = 'https://test.googlevideo.com/videoplayback?key=private-value'
const aac = (overrides = {}) => ({ bitrate: 128000, mimeType: 'audio/mp4; codecs="mp4a.40.2"', url: privateUrl, ...overrides })
const opus = aac({ mimeType: 'audio/webm; codecs="opus"', bitrate: 155000 })
const signed = aac({ signatureCipher: 's=private-signature&sp=sig&url=' + encodeURIComponent(privateUrl), url: undefined })
const ok = { status: 'OK', audioOnlyPlayability: { audioOnlyPlayabilityRenderer: {
  audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED'
} } }
const player = (tracks, extra = {}) => ({
  playabilityStatus: ok, videoDetails: { videoId: song.id }, streamingData: { adaptiveFormats: tracks }, ...extra
})
const appFor = (data, platform = 'ios', status = 200) => host(c => c.path === '/videoplayback'
  ? prefix('m4a', c.headers.Range, data.streamingData.adaptiveFormats[0].contentLength) : reply(data, status), { platform })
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
    ...opus, url: undefined, cipher: signed.signatureCipher }], {
    adSlots: [{}, {}], playerAds: [{ 'private-key': 'private-text' }],
    playbackTracking: { videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback?private-hidden' } }
  })
  const app = appFor(data, 'android')
  await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-1', sid: 'private-2' })
  for (let i = 0; i < 10; i++) await denied(app, 922)
  for (let i = 0; i < 4; i++) {
    const tiers = await options(app)
    assert.equal(tiers.length, 2)
    assert.ok(tiers.every(x => x.restriction.startsWith('[922] ') && !x.url))
    safe(app, tiers)
  }
  const shape = JSON.parse(app.logs.find(row => row[0] === 'YTM route' && row[2] === 'rejected')[6])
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
    [aac({ licenseInfos: [{}] }), 921], [signed, 922], [aac({ cipher: 'private-sig' }), 935],
    [aac({ url: undefined }), 926], [opus, 927], [aac({ mimeType: 'audio/mp4; codecs="mp4a.40.2, avc1"' }), 927],
    [aac({ url: 'https://test.googlevideo.com.example.com/videoplayback?private-key' }), 928],
    [aac({ url: privateUrl + '&expire=1' }), 929], [aac({ url: privateUrl + '&expire=invalid' }), 929],
    [aac({ audioTrack: { audioIsDefault: false } }), 930], [aac({ requiredHeaders: ['private-auth'] }), 931]
  ]) {
    const app = appFor(player([track]))
    await denied(app, code)
    assert.equal(app.calls.length, 1)
  }
  for (const [extra, code] of [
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
  const android = host(c => c.path === '/videoplayback' ? prefix('opus') : reply(data), { platform: 'android' })
  assert.equal((await source(android, 'standard')).format, 'opus')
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
    const app = host(c => {
      if (c.path === '/videoplayback') return prefix()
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
    assert.equal(app.calls.length, 4)
    assert.equal(app.calls.at(-1).path, '/videoplayback')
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
  assert.deepEqual(app.calls.slice(1).map(c => c.headers.Range), ['bytes=0-4095', 'bytes=262144-266239'])
  const normal = await source(appFor(player([{ ...sized, bitrate: 99000, averageBitrate: '96000' }])))
  assert.equal(normal.title, 'AAC 96 kbps')
  const limited = appFor(player([{ ...sized, ...signed, bitrate: undefined }], { adSlots: [{}] }))
  assert.match((await options(limited))[0].restriction, /^\[922\]/)
  await denied(limited, 922)
  const shape = JSON.parse(limited.logs.find(row => row[0] === 'YTM route' && row[2] === 'rejected')[6])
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

test('guest, free, Premium and unknown plans use one Music request and the same per-track authorization', async () => {
  for (const plan of ['guest', 'free', 'premium', 'unknown']) {
    const account = plan !== 'guest'
    const premium = plan === 'unknown' ? undefined : plan === 'premium'
    const responseContext = { mainAppWebResponseContext: { loggedOut: !account, isPremium: premium } }
    for (const [tracks, extra, code] of [
      [[signed], { adSlots: [{}, {}], playerAds: [{}] }, 922],
      [[aac({ itag: 140, url: privateUrl + '&itag=140&id=file&expire=4102444800&mime=audio%2Fmp4&sparams=id,itag,expire,mime&sig=private' })],
        previewAds(), 0],
      [[aac()], { adPlacements: [{}] }, 0],
      [[signed], {}, 922],
      [[aac()], {}, 0]
    ]) {
      const app = host(c => c.path === '/videoplayback' ? prefix() : c.path === 'account/account_menu'
        ? reply({ responseContext, activeAccountHeaderRenderer: { channelHandle: '@private', accountName: 'private-name' } })
        : reply(player(tracks, { responseContext, ...extra })), { platform: 'android', lang: 'zh-Hans' })
      if (account) {
        const credentials = { userid: '@private', api: 'private-api', sid: 'private-sid', authUser: '2' }
        await app.caps['auth@1'].restoreSession(credentials)
        assert.equal((await app.caps['auth@1'].getMembership(credentials)).isMember, premium)
      }
      const tiers = await options(app)
      assert.equal(tiers.length, 1)
      if (code) {
        assert.ok(tiers[0].restriction.startsWith('[' + code + '] '))
        assert.doesNotMatch(tiers[0].restriction, /Premium|会员/)
        assert.ok(!tiers[0].url && !tiers[0].actual)
        for (let i = 0; i < 3; i++) await denied(app, code)
      } else {
        assert.equal(tiers[0].restriction, undefined)
        assert.equal((await source(app)).url, tracks[0].url)
        const read = app.calls.at(-1)
        assert.equal(read.cookies, false)
        assert.deepEqual(Object.keys(read.headers), ['Range'])
      }
      assert.equal(app.calls.length, (account ? 2 : 1) + Number(!code))
      const call = app.calls.find(c => c.path === 'player')
      assert.equal(call.path, 'player')
      assert.equal(new URL(call.url).hostname, account ? 'music.youtube.com' : 'youtubei.googleapis.com')
      assert.equal(!!call.headers.Cookie, account)
      assert.equal(!!call.headers.Authorization, account)
      assert.equal(call.headers['X-Goog-AuthUser'], account ? '2' : undefined)
      assert.equal(call.json.context.client.clientName, 'WEB_REMIX')
      assert.equal(call.headers['X-YouTube-Client-Name'], '67')
      assert.equal(call.json.isAudioOnly, true)
      assert.equal(call.json.videoId, song.id)
      assert.ok(Number.isInteger(call.json.playbackContext?.contentPlaybackContext?.signatureTimestamp))
      assert.deepEqual(Object.keys(call.json).sort(), ['context', 'isAudioOnly', 'playbackContext', 'videoId'])
      assert.equal(call.cookies, false)
      assert.equal(call.redirect, 'error')
      safe(app, tiers)
    }
  }
})

test('an upsell in an error never overrides a login, verification, removal or generic refusal', async () => {
  for (const [status, reason, code, kind] of [
    ['LOGIN_REQUIRED', 'Sign in to try Premium', 910, 'auth-required'],
    ['AGE_CHECK_REQUIRED', 'Premium', 913, 'verification-required'],
    ['UNPLAYABLE', 'Removed. Try Premium.', 914, 'not-found'],
    ['UNPLAYABLE', 'Try YouTube Music Premium', 915, 'no-stream'],
    ['UNPLAYABLE', 'Your subscription changed', 915, 'no-stream'],
    ['UNPLAYABLE', 'No subscription required', 915, 'no-stream'],
    ['UNPLAYABLE', '此功能不需要会员', 915, 'no-stream'],
    ['UNPLAYABLE', 'YouTube Music Premium is required', 911, 'membership-required'],
    ['UNPLAYABLE', 'Members-only content', 911, 'membership-required'],
    ['UNPLAYABLE', '此内容仅限会员播放', 911, 'membership-required'],
    ['UNPLAYABLE', '請試用 Premium', 915, 'no-stream']
  ]) {
    const app = appFor(player([aac()], { playabilityStatus: { status, reason } }))
    await denied(app, code, kind)
    await denied(app, code, kind, options)
    assert.equal(app.calls.length, 1)
  }
})

test('DRM and unconfirmed generic addresses remain blocked even for apparent high quality', async () => {
  const high = aac({ audioQuality: 'AUDIO_QUALITY_HIGH', bitrate: 256000 })
  for (const [data, code] of [
    [player([high], { playabilityStatus: { status: 'OK' } }), 934],
    [player([high], { streamingData: { adaptiveFormats: [high], drmParams: 'private-license' } }), 921],
    [player([{ ...high, drmParams: 'private-license' }]), 921],
    [player([high], { streamingData: { formats: [high], headers: { foo: 'private-header' } } }), 931],
    [player([signed], { playabilityStatus: { status: 'OK' }, adSlots: [{}] }), 922]
  ]) {
    const app = appFor(data)
    const [option] = await options(app)
    assert.ok(option.restriction.startsWith('[' + code + '] '))
    await denied(app, code)
    safe(app, option)
  }
  const app = appFor(player([high, { ...signed, bitrate: 64000 }]))
  await denied(app, 922, 'no-stream', a => source(a, 'standard'))
  assert.equal((await source(app, 'exhigh')).quality, 'exhigh')
  assert.equal(app.calls.length, 1)
})

test('a short-lived player descriptor loses its cache entry before the safety margin', async () => {
  const app = appFor(player([], { streamingData: { adaptiveFormats: [aac()], expiresInSeconds: '61' } }))
  assert.equal((await options(app))[0].restriction, undefined)
  await new Promise(resolve => setTimeout(resolve, 1050))
  assert.equal((await source(app)).format, 'm4a')
  assert.equal(app.calls.length, 2)
})

test('a cached response cannot deliver playback or quality data after the account changes', async () => {
  const app = appFor(player([aac()]))
  const auth = app.caps['auth@1']
  await auth.restoreSession({ userid: '@private', api: 'private-api', sid: 'private-sid' })
  await options(app)
  const track = source(app)
  const tiers = options(app)
  await auth.logout()
  await assert.rejects(track, e => e.code === 'cancelled')
  await assert.rejects(tiers, e => e.code === 'cancelled')
  assert.equal(app.calls.length, 1)
  await options(app)
  assert.equal(app.calls.length, 2)
  assert.ok(!app.calls[1].headers.Cookie && !app.calls[1].headers.Authorization)
  safe(app)
})

test('finite Music videos with a polling UI are VOD, but live broadcasts and segmented resources are not files', async () => {
  const poll = { liveStreamabilityRenderer: { videoId: song.id, pollDelayMs: 10000, displayEndscreen: true } }
  const data = player([aac({ contentLength: '3200000', approxDurationMs: '200000' })], {
    videoDetails: { videoId: song.id, isLive: false, lengthSeconds: '200' },
    playabilityStatus: { ...ok, liveStreamability: poll }
  })
  assert.equal((await source(appFor(data))).format, 'm4a')
  for (const record of [
    { ...data, videoDetails: { isLive: true, lengthSeconds: '200' } },
    { ...data, videoDetails: { lengthSeconds: '0' } },
    { ...data, microformat: { playerMicroformatRenderer: { liveBroadcastDetails: { isLiveNow: true } } } },
    player([aac({ url: privateUrl + '&source=yt_live_broadcast' })]),
    player([aac({ url: privateUrl + '&live=1' })])
  ]) await denied(appFor(record), 918)
  await denied(appFor(player([aac({ type: 'FORMAT_STREAM_TYPE_OTF' })])), 925)
  await denied(appFor(player([aac({ targetDurationSec: 5 })])), 925)
  await denied(appFor(player([], { streamingData: { formats: [aac({ url: undefined })], serverAbrStreamingUrl: privateUrl } })), 924)
})

test('advertising metadata does not select media or suppress the original signed recording', async () => {
  const inactive = { playerLegacyDesktopWatchAdsRenderer: { showInstream: false, showCompanion: false, useGut: false } }
  const forecast = { adPlacementRenderer: { renderer: { clientForecastingAdRenderer: {} } } }
  const config = { playerAds: [inactive], adPlacements: [forecast] }
  assert.equal((await source(appFor(player([aac()], config)))).format, 'm4a')
  await denied(appFor(player([signed], config)), 922)
  const layout = { adSlotRenderer: { fulfilledLayout: {
    playerBytesAdLayoutRenderer: { instreamVideoAdRenderer: { skipOffsetMilliseconds: 5000 } }
  } } }
  for (const active of [
    { adSlots: [layout] }, { adSlots: [{ adSlotRenderer: { adSlotMetadata: {} } }] },
    { playerAds: [{ playerLegacyDesktopWatchAdsRenderer: { showInstream: true } }] },
    { playerAds: [{ ...inactive, skipAdRenderer: {} }] },
    { adPlacements: [forecast, { adPlacementRenderer: { renderer: { adBreakServiceRenderer: {} } } }] },
    { adBreaks: [{}] }, { playerAds: [null] }
  ]) {
    const { track, url, signature } = encodedMedia()
    const app = appFor(player([track], { ...config, ...active }))
    assert.equal((await source(app)).url, url + '&sig=' + encodeURIComponent(signature))
    assert.equal(app.calls.length, 1)
    safe(app)
    await denied(appFor(player([signed], { ...config, ...active })), 922)
  }
  await denied(appFor(player([{ ...signed, drmFamilies: ['protected'] }], { adSlots: [layout] })), 921)
})

const expires = () => Math.floor(Date.now() / 1000) + 3600
const base = () => privateUrl + '&n=keep%2Bthis%3D&mime=audio%2Fmp4&itag=140&expire=' + expires()
test('completed direct and form signatures keep byte order, including n and percent escapes', async () => {
  const url = base()
  const form = 'url=' + encodeURIComponent(url)
  const finished = url + '&sig=abc.xyz%3D'
  for (const track of [
    aac({ url: finished }), aac({ url: finished, cipher: 's=unfinished' }),
    aac({ url: undefined, cipher: 'url=' + encodeURIComponent(finished) }),
    aac({ url: undefined, signatureCipher: form + '&sig=abc.xyz%3D&sp=sig' })
  ]) {
    const app = appFor(player([track], { playabilityStatus: { status: 'OK' } }))
    assert.equal((await options(app))[0].restriction, undefined)
    assert.equal((await source(app)).url, finished)
    safe(app)
  }
  const plain = aac({ url: undefined, cipher: form + '&signature=abc.xyz' })
  assert.equal((await source(appFor(player([plain])))).url, url + '&signature=abc.xyz')
  for (const suffix of ['&s=abc', '&sig=a&sig=b', '&sp=n&sig=abc', '&sig=abc%26s%3Dother',
    '&url=bad&sig=x', '&sig=%ZZ', '&%73ig=x', '&sig=x&signature=y', '&sig=x&s=y']) {
    await denied(appFor(player([aac({ url: undefined, signatureCipher: form + suffix })])), suffix === '&s=abc' ? 922 : 935)
  }
  await denied(appFor(player([aac({ url: finished + '&s=challenge' })])), 922)
  await denied(appFor(player([aac({ url: finished + '&%65xpire=1' })])), 929)
  await denied(appFor(player([aac({ url: finished.replace('audio%2F', 'video%2F') })])), 928)
  await denied(appFor(player([aac({ url: finished, itag: 141 })])), 928)
})

test('a missing audio renderer needs a matching signed audio resource and can never override an explicit refusal', async () => {
  const url = base() + '&sig=abc'
  const implicit = { playabilityStatus: { status: 'OK' } }
  const data = player([aac({ url })], implicit)
  await denied(appFor({ ...data, videoDetails: {} }), 934)
  await denied(appFor(player([aac({ url: base() })], implicit)), 934)
  await denied(appFor(player([aac({ url: privateUrl + '&sig=abc&expire=' + expires() })], implicit)), 934)
  await denied(appFor({ ...data, playabilityStatus: { status: 'OK', audioOnlyPlayability: {
    audioOnlyPlayabilityRenderer: { audioOnlyAvailability: 'FEATURE_AVAILABILITY_DISABLED' }
  } } }), 917)
  await denied(appFor({ ...data, playabilityStatus: { status: 'UNPLAYABLE',
    reason: 'Only available with YouTube Music Premium' } }), 911, 'membership-required')
  const tier = aac({ url, bitrate: undefined, mimeType: 'audio/mp4', itag: 140, audioQuality: 'AUDIO_QUALITY_MEDIUM' })
  const app = appFor(player([tier], implicit))
  assert.equal((await options(app))[0].title, 'AAC')
  assert.equal((await source(app)).bitrate, undefined)
  assert.equal((await source(app)).quality, 'higher')
  await denied(appFor(player([{ ...tier, mimeType: 'audio/mp4; codecs="avc1"' }])), 927)
  await denied(appFor(player([{ ...tier, mimeType: 'audio/mp4; codecs="mp4a.40.2"; codecs="avc1"' }])), 927)
})

test('quality and playback share a slow healthy read, and remain independent after a lost owner or a search burst', async () => {
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const app = host(async c => {
    if (c.path === 'player') { await pause(280); return reply(player([aac()])) }
    return reply({ contents: { musicShelfRenderer: { contents: [] } } })
  })
  await Promise.all([options(app), source(app), options(app)])
  assert.equal(app.calls.length, 1)
  for (let i = 0; i < 11; i++) await app.caps['search@1'].searchSongs('other' + i, 1, 0)
  await source(app)
  assert.equal(app.calls.filter(c => c.path === 'player').length, 1)
  let release
  const lost = host(() => !release ? new Promise(done => { release = done }) : reply(player([aac()])))
  const owner = options(lost)
  assert.equal((await Promise.race([source(lost), pause(1400)]))?.format, 'm4a')
  release(reply(player([signed])))
  await owner
  assert.equal((await source(lost)).format, 'm4a')
  assert.equal(lost.calls.length, 2)
})

test('CDN absolute expiry can invalidate a long-lived player response and the next read renews it', async () => {
  let now = Date.now(), requests = 0
  const clock = class extends Date { static now() { return now } }
  const app = host(() => {
    const url = privateUrl + '&expire=' + (Math.floor(now / 1000) + (++requests === 1 ? 68 : 3600))
    return reply(player([], { streamingData: { adaptiveFormats: [aac({ url })], expiresInSeconds: '3600' } }))
  }, { clock })
  const first = await source(app)
  now += 5000
  assert.equal((await source(app)).url, first.url)
  now += 4000
  const next = await source(app)
  assert.notEqual(next.url, first.url)
  now += 7000
  assert.equal((await source(app)).url, next.url)
  assert.equal(requests, 2)
  now += 1100
  await source(app)
  assert.equal(requests, 3)
})

test('delivery resolves redundant completed media signatures and rejects ambiguous envelopes and local signatures alone', async () => {
  const url = base() + '&lsig=local'
  const ready = url + '&sig=finished%3D'
  const form = 'url=' + encodeURIComponent(url) + '&sig=finished%3D&sp=sig'
  const wrapped = 'url=' + encodeURIComponent(ready)
  const implicit = { playabilityStatus: { status: 'OK' } }
  for (const extra of [
    { url, signatureCipher: form }, { url, signature_cipher: 'sp=sig&sig=finished%3D' },
    { url: undefined, signature_cipher: form }, { url: undefined, signatureCipher: form, cipher: wrapped },
    { url: undefined, cipher: wrapped + '&sig=finished%3D&sp=sig' }
  ]) {
    const app = appFor(player([aac(extra)], implicit))
    assert.equal((await source(app)).url, ready)
    safe(app)
  }
  for (const extra of [
    { url: undefined, cipher: wrapped + '&sig=other' }, { url: undefined, cipher: wrapped + '&sp=signature&sig=finished%3D' },
    { url, signatureCipher: form + '&s=x' }, { url, cipher: 'sp=sig&sig=' },
    { url: undefined, signature_cipher: 's=missing-url' }, { url: undefined, signature_cipher: 'url=' + encodeURIComponent(url) },
    { url: undefined, signatureCipher: form, cipher: form.replace('finished', 'other') },
    { url, signature_cipher: form.replace('local', 'different') }
  ]) await denied(appFor(player([aac(extra)])), 935)
  await denied(appFor(player([aac({ url: undefined, signature_cipher: 's=private-way&sp=sig&url=' + encodeURIComponent(url) })])), 922)
  const forecast = appFor(player([aac({ url: ready })], { adPlacements: [{ adPlacementRenderer: {
    renderer: { clientForecastingAdRenderer: {} }, config: { adPlacementConfig: { kind: 'AD_PLACEMENT_KIND_START' } }
  } }] }))
  assert.equal((await source(forecast)).url, ready)
})

const challenge = player([], { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in',
  errorScreen: { playerErrorMessageRenderer: { reason: { runs: [{ text: 'Sign in to confirm you’re not a bot' }] },
    subreason: { simpleText: 'private-details' }, url: 'https://invalid.example/private-value' } } } })
const origin = 'https://music.youtube.com'

test('Android confirmation clears the denied result only through a fresh, same-account, same-video player read', async () => {
  for (const signedIn of [false, true]) {
    const prompts = []
    let reads = 0
    const app = host(c => c.path === '/videoplayback' ? prefix() : reply(++reads === 1 ? { ...challenge,
      responseContext: { mainAppWebResponseContext: { loggedOut: true } } } : player([aac()])), {
      platform: 'android', openWebSession: async request => {
        prompts.push(request)
        return { url: origin, cookies: [{ name: 'SID', value: 'private-discard', domain: 'youtube.com' }] }
      }
    })
    if (signedIn) await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-api', sid: 'private-sid', authUser: '2' })
    await denied(app, 913, 'verification-required', options)
    assert.equal(prompts.length, 0)
    assert.equal((await source(app)).format, 'm4a')
    assert.equal(prompts.length, 1)
    assert.equal(prompts[0].url, origin + '/watch?v=' + song.id)
    assert.deepEqual(Object.keys(prompts[0]).sort(), ['finish','title','url'])
    assert.deepEqual(Object.keys(prompts[0].finish), ['button'])
    assert.ok(prompts[0].finish.button && prompts[0].title)
    assert.equal((await options(app))[0].restriction, undefined)
    assert.equal(app.calls.length, 3)
    assert.equal(app.calls[2].path, '/videoplayback')
    for (const c of app.calls.slice(0, 2)) {
      assert.equal(c.json.videoId, song.id)
      assert.equal(c.headers.Cookie, app.calls[0].headers.Cookie)
      assert.equal(!!c.headers.Cookie, signedIn)
      assert.equal(c.headers['X-Goog-AuthUser'], signedIn ? '2' : undefined)
      assert.doesNotMatch(JSON.stringify(c), /private-discard|private-details/)
    }
    safe(app)
  }
})

test('verification denial or unsupported UI preserves 913 and one redacted hint without looping or auto-opening an external page', async () => {
  for (const lang of ['en','zh-Hans','zh-Hant']) for (const outcome of ['unsupported', 'offsite', 'still-required']) {
    let opened = 0, prompts = 0
    const app = host(() => reply(challenge), { platform: 'android', lang,
      openExternal: async () => { opened++ }, openWebSession: async () => {
        prompts++
        if (outcome === 'unsupported') throw { code: 'permission-denied', message: 'private-error' }
        return { url: origin + (outcome === 'offsite' ? '.example.org' : ''), cookies: [] }
      }
    })
    await denied(app, 913, 'verification-required')
    await denied(app, 913, 'verification-required')
    assert.equal(prompts, 1)
    assert.equal(app.calls.length, outcome === 'still-required' ? 2 : 1)
    assert.equal(opened, 0)
    const hints = app.logs.filter(row => row[0].startsWith('[913]'))
    assert.equal(hints.length, 1)
    assert.ok(hints[0][0].length <= 150)
    assert.doesNotMatch(hints[0][0], /ytopen|private|https?:/i)
  }
})

test('a browser cannot authorize a different video or account, upgrade a guest or suppress a player restriction', async () => {
  for (const [data, code, kind] of [
    [player([aac()], { videoDetails: { videoId: '12345678901' } }), 902, 'invalid-response'],
    [player([aac()], { responseContext: { mainAppWebResponseContext: { loggedOut: true } } }), 910, 'auth-required'],
    [player([signed]), 922, 'no-stream'], [player([signed], { adSlots: [{}] }), 922, 'no-stream'],
    [player([aac()], { playabilityStatus: { status: 'UNPLAYABLE', reason: 'Premium required' } }), 911, 'membership-required']
  ]) {
    const app = host(() => reply(app.calls.length === 1 ? challenge : data),
      { platform: 'android', openWebSession: async () => ({ url: origin, cookies: [] }) })
    await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-a', sid: 'private-b' })
    await denied(app, code, kind)
    assert.equal(app.calls.length, 2)
  }
})

test('cancelled and concurrent verification cannot leak across account changes or block other callers', async () => {
  const cancelled = host(() => reply(challenge), { platform: 'android',
    openWebSession: async () => { throw { code: 'cancelled', message: 'private' } } })
  await assert.rejects(source(cancelled), e => e.code === 'cancelled' && !e.message.includes('private'))
  assert.equal(cancelled.calls.length, 1)
  let release, signal, prompts = 0
  const shown = new Promise(done => { signal = done })
  const app = host(() => reply(challenge), { platform: 'android', openWebSession: () => new Promise(done => {
    prompts++
    release = done
    signal()
  }) })
  const first = source(app)
  await shown
  await denied(app, 913, 'verification-required')
  assert.equal(prompts, 1)
  await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-a', sid: 'private-b' })
  release({ url: origin, cookies: [] })
  await assert.rejects(first, e => e.code === 'cancelled')
  assert.equal(app.calls.length, 1)
  safe(app)
})

test('plain sign-in, signed formats and ads never prompt, and Apple and advanced builds never use business WebView', async () => {
  for (const [data, code, kind, platform, variant] of [
    [player([], { playabilityStatus: { status: 'LOGIN_REQUIRED' } }), 910, 'auth-required', 'android'],
    [player([signed]), 922, 'no-stream', 'android'], [player([signed], { adSlots: [{}] }), 922, 'no-stream', 'android'],
    [challenge, 913, 'verification-required', 'android', 'import'], [challenge, 913, 'verification-required', 'ios'],
    [challenge, 913, 'verification-required', 'macos']
  ]) {
    let prompts = 0
    const app = host(() => reply(data), { platform, variant, openWebSession: () => { prompts++ } })
    await denied(app, code, kind)
    assert.equal(prompts, 0)
  }
})

function encodedMedia(...args) {
  const { signature, wire } = testEnvelope(...args)
  const url = base() + '&id=test&lsig=untouched&sparams=id%2Cexpire%2Citag%2Cmime'
  const signatureCipher = 's=' + encodeURIComponent(wire) + '&sp=sig&url=' + encodeURIComponent(url)
  return { signature, url, track: aac({ itag: 140, url: undefined, signatureCipher }) }
}

test('the selected player version restores the original service bytes only for bound, eligible audio', async () => {
  for (const [r, s] of [[30, 30], [32, 31], [32, 32], [33, 32], [32, 33], [33, 33]]) {
    const { signature, url, track } = encodedMedia(r, s)
    const app = appFor(player([track]), 'android')
    assert.equal((await options(app))[0].restriction, undefined)
    const resolved = await source(app)
    assert.equal(resolved.url, url + '&sig=' + encodeURIComponent(signature))
    assert.equal(app.calls[0].json.playbackContext.contentPlaybackContext.signatureTimestamp, 20796)
    assert.equal(app.calls.length, 2)
    assert.equal(app.calls[1].url, resolved.url)
    assert.equal(resolved.format, 'm4a')
    safe(app)
    assert.ok(!JSON.stringify(app.logs).includes(signature))
  }
})

test('signature framing never authorizes an ad asset, protected media, denied audio or a different session', async () => {
  const { track } = encodedMedia()
  for (const [data, code, kind] of [
    [player([track], { videoDetails: { videoId: song.id, isAd: true } }), 902, 'invalid-response'],
    [player([{ ...track, drmFamilies: ['test'] }]), 921, 'no-stream'],
    [player([{ ...track, requiredHeaders: ['test'] }]), 931, 'no-stream'],
    [player([track], { videoDetails: {} }), 922, 'no-stream'],
    [player([track], { videoDetails: { videoId: '01234567890' } }), 902, 'invalid-response'],
    [player([track], { playabilityStatus: { status: 'OK', audioOnlyPlayability: {} } }), 917, 'no-stream'],
    [player([track], { playabilityStatus: { status: 'LOGIN_REQUIRED' } }), 910, 'auth-required'],
    [player([track], { playabilityStatus: { status: 'UNPLAYABLE', reason: 'Premium required' } }), 911, 'membership-required']
  ]) await denied(appFor(data), code, kind)
  const app = appFor(player([track], { responseContext: { mainAppWebResponseContext: { loggedOut: true } } }))
  await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-api', sid: 'private-sid' })
  await denied(app, 910, 'auth-required')
})

test('unsupported or malformed layouts, missing covered fields and mismatched metadata stay restricted', async () => {
  const { track } = encodedMedia()
  for (const damage of [
    bytes => bytes[5]++, bytes => bytes[6]--, bytes => bytes[7] = 9,
    bytes => bytes[8] = 2, bytes => bytes[9] = 0, bytes => bytes[9] = 254, bytes => bytes[41] = 7
  ]) await denied(appFor(player([encodedMedia(32, 32, damage).track])), 922)
  for (const replace of [
    v => v.replace('sparams', 'unrelated'), v => v.replace('id%252Cexpire', 'id%252Cother'),
    v => v.replace('s=', 's=longer-'), v => v.replace('s=', 's=%2F')
  ]) await denied(appFor(player([{ ...track, signatureCipher: replace(track.signatureCipher) }])), 922)
  await denied(appFor(player([{ ...track, itag: 141 }])), 928)
})

test('fulfilled WEB_REMIX layouts count in-stream content and overlay slots separately without exposing their data', async () => {
  const slot = fulfilledLayout => ({ adSlotRenderer: { fulfillmentContent: { fulfilledLayout } } })
  const adSlots = [
    slot({ playerBytesAdLayoutRenderer: { renderingContent: {
      instreamVideoAdRenderer: { playerVars: 'private-vars', pings: { skipPings: ['private-value'] } }
    } } }),
    slot({ inPlayerAdLayoutRenderer: { renderingContent: {
      instreamAdPlayerOverlayRenderer: { skipOrPreviewRenderer: { adPreviewRenderer: {} } }
    } } })
  ]
  for (const [format, code] of [[signed, 922], [aac(), 934]]) {
    const app = appFor(player([format], { adSlots }), 'android')
    await assert.rejects(source(app), e => {
      const fields = e.details.structure
      assert.equal(e.details.code, code)
      assert.equal(fields.adSlots, 2)
      assert.equal(fields.filled, 2)
      assert.equal(fields.instream, 1)
      assert.equal(fields.overlays, 1)
      assert.equal(fields.previews, 1)
      assert.equal(fields.separateAd, true)
      safe(app, e.details, e.message)
      return true
    })
    assert.equal(app.calls.length, 1)
  }
})

test('public video technical fallback uses one isolated WEB request and preserves the active session', async () => {
  const credentials = { userid: '@private', sid: 'private-sid', api: 'private-api', authUser: '2' }
  const videoDetails = { videoId: song.id, musicVideoType: 'MUSIC_VIDEO_TYPE_UGC' }
  const gap = player([], { videoDetails, streamingData: { serverAbrStreamingUrl: privateUrl } })
  for (const premium of [null, false, true]) {
    const signedIn = premium != null
    const responseContext = { mainAppWebResponseContext: { loggedOut: !signedIn, isPremium: premium } }
    const app = host(c => reply(c.json.context.client.clientName === 'WEB'
      ? player([aac()], { videoDetails, responseContext })
      : { ...gap, responseContext: { ...responseContext, visitorData: 'private-visitor' } }))
    if (signedIn) await app.caps['auth@1'].restoreSession({ ...credentials, cookieScope: 'youtube.com' })
    assert.equal((await options(app))[0].restriction, undefined)
    assert.equal((await source(app)).url, privateUrl)
    assert.equal(app.calls.length, 2)
    const [music, web] = app.calls
    assert.equal(music.json.context.client.clientName, 'WEB_REMIX')
    assert.equal(web.json.context.client.clientName, 'WEB')
    assert.equal(web.headers.Origin, 'https://www.youtube.com')
    assert.equal(web.json.videoId, song.id)
    assert.equal(new URL(web.url).hostname, signedIn ? 'www.youtube.com' : 'youtubei.googleapis.com')
    assert.equal(web.headers['X-Goog-AuthUser'], signedIn ? '2' : undefined)
    assert.equal(!!web.headers.Cookie, signedIn)
    assert.equal(!!web.headers.Authorization, signedIn)
    assert.equal(web.json.context.client.visitorData, undefined)
    assert.equal(web.headers['X-Goog-Visitor-Id'], undefined)
    assert.equal(web.json.playbackContext, undefined)
    assert.equal(web.json.params, undefined)
    assert.equal(web.cookies, false)
    safe(app)
  }
  const local = appFor(gap)
  await local.caps['auth@1'].restoreSession(credentials)
  await denied(local, 924)
  assert.equal(local.calls.length, 1)
  const lost = host(c => reply(c.json.context.client.clientName === 'WEB' ? player([aac()], { videoDetails }) : gap))
  await lost.caps['auth@1'].restoreSession({ ...credentials, cookieScope: 'youtube.com' })
  await denied(lost, 910, 'auth-required')
  assert.equal(lost.calls.length, 2)
  for (const [extra, issue] of [
    [{ videoDetails: { ...videoDetails, musicVideoType: 'MUSIC_VIDEO_TYPE_ATV' } }, 924],
    [{ streamingData: { drmParams: 'private' } }, 921],
    [{ playabilityStatus: { status: 'UNPLAYABLE' } }, 915]
  ]) {
    const app = appFor({ ...gap, ...extra })
    await denied(app, issue)
    assert.equal(app.calls.length, 1)
  }
})

test('only an explicitly premium-only rendition needs positive entitlement, regardless of bitrate', async () => {
  for (const premium of [null, false, true]) {
    const app = appFor(player([aac(), aac({ requiresPremium: true, bitrate: 256000, url: privateUrl + '&high=1' })],
      { responseContext: { mainAppWebResponseContext: { isPremium: premium, loggedOut: premium == null } } }))
    if (premium != null) await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-api', sid: 'private-sid' })
    const high = (await options(app)).find(o => o.quality === 'exhigh')
    assert.equal(!!high.restriction, !premium)
    assert.equal((await source(app, 'exhigh')).bitrate, premium ? 256000 : 128000)
    safe(app)
  }
})
