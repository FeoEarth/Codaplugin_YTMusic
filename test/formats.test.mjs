import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

// Inspect the same candidate plan that the packaged entry passes to media preflight.
const { outputFiles } = await build({
  entryPoints: ['src/audio.ts'], bundle: true, platform: 'neutral', format: 'esm', write: false
})
const { audio } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

const id = 'abcdefghijk'
const expiry = Math.floor(Date.now() / 1000) + 3600
const base = 'https://test.googlevideo.com/videoplayback?id=private&expire=' + expiry +
  '&sparams=id%2Citag%2Cmime%2Cexpire&sig=private'
const aac = { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128000,
  url: base + '&itag=140&mime=audio%2Fmp4' }
const opus = { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 155000,
  url: base + '&itag=251&mime=audio%2Fwebm' }
const mp4 = { itag: 18, mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
  width: 640, height: 360, audioQuality: 'AUDIO_QUALITY_LOW', audioSampleRate: '44100',
  approxDurationMs: '200000', contentLength: '32000000', averageBitrate: 1280000, bitrate: 1800000,
  url: base + '&itag=18&mime=video%2Fmp4' }
const allowed = { status: 'OK', audioOnlyPlayability: { audioOnlyPlayabilityRenderer: {
  audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED'
} } }
const player = (streamingData, extra = {}) => ({
  videoDetails: { videoId: id }, playabilityStatus: allowed, streamingData, ...extra
})
const pick = (streaming, extra) => audio(player(streaming, extra), true, id)
function blocked(result, reason) {
  assert.equal(result.playable.length, 0)
  assert.equal(result.choices.length, 0)
  assert.ok(result.best.every(t => t.blocked && !t.source))
  if (reason) assert.equal(result.reason, reason)
  assert.ok(Object.values(result.shape).every(v => Number.isInteger(v) || typeof v === 'boolean'))
  assert.doesNotMatch(JSON.stringify(result.shape), /private|abcdefghijk|googlevideo/i)
}

test('progressive AAC requires inspection and never inherits the video bitrate or size-based audio estimate', () => {
  const data = player({ formats: [mp4] })
  for (const android of [false, true]) {
    const plan = audio(data, android, id)
    assert.equal(plan.shape.pendingMP4, 1)
    assert.equal(plan.shape.playable, 0)
    assert.equal(plan.choices[0].inspect, true)
  }
  const { choices, shape } = audio(data, true, id)
  assert.equal(choices.length, 1)
  assert.equal(shape.muxed, 1)
  assert.equal(shape.signedAudio, 0)
  const [choice] = choices
  assert.equal(choice.muxed, true)
  assert.equal(choice.itag, 18)
  assert.equal(choice.expires, expiry * 1000)
  assert.equal(choice.estimated, false)
  assert.deepEqual(JSON.parse(JSON.stringify(choice.source)), {
    url: mp4.url, title: 'AAC (MP4)', format: 'mp4', quality: 'standard', size: 32000000, durationMs: 200000
  })
  for (const audioBitrate of [null, 0, 96, true, '1e5', []]) {
    const item = pick({ formats: [{ ...mp4, audioBitrate }] }).choices[0]
    assert.equal(item.bitrate, undefined)
  }
  const [impossible] = pick({ formats: [{ ...mp4, averageBitrate: 64000, audioBitrate: 96000 }] }).choices
  assert.equal(impossible.source.bitrate, undefined)
  blocked(pick({ formats: [{ ...mp4, audioQuality: undefined }] }), 906)
  const [withRate] = pick({ formats: [{ ...mp4, audioBitrate: '96000', audioQuality: undefined }] }).choices
  assert.equal(withRate.source.bitrate, 96000)
  assert.equal(withRate.source.quality, 'higher')
})

test('independent audio takes every usable tier before considering a progressive file', () => {
  const high = { ...mp4, audioQuality: 'AUDIO_QUALITY_HIGH' }
  const { choices, best } = pick({ formats: [high], adaptiveFormats: [aac, opus] })
  assert.deepEqual(choices.map(t => t.itag), [251, 140, 18])
  assert.ok(best.every(t => !t.muxed))
  const [fallback] = pick({ formats: [mp4], adaptiveFormats: [{ ...aac, url: undefined }] }).choices
  assert.equal(fallback.muxed, true)
  const apple = audio(player({ adaptiveFormats: [opus], formats: [mp4] }), false, id)
  assert.equal(apple.best.find(t => !t.muxed).blocked, 927)
  assert.equal(apple.shape.pendingMP4, 1)
  blocked(pick({ adaptiveFormats: [mp4] }), 905)
  for (const mimeType of ['video/mp4', 'video/mp4; codecs="avc1.42001E"', 'video/mp4; codecs="mp4a.40.2"',
    'video/mp4; codecs="avc1, unknown"', 'video/mp4; codecs="avc1,mp4a.40.2"; codecs="mp4a.40.2"',
    'video/mp4; codecs="mp4a.40.2,mp4a.40.5"', 'video/webm; codecs="vp9,opus"']) {
    blocked(pick({ formats: [{ ...mp4, mimeType }] }))
  }
  for (const video of ['avc1', 'av01.0.08M.08', 'vp09.00.20.08', 'hvc1.1.6.L93.B0']) {
    assert.equal(pick({ formats: [{ ...mp4, mimeType: 'video/mp4; codecs="mp4a.40.2, ' + video + '"' }] })
      .choices[0].source.format, 'mp4')
  }
})

test('an MP4 fallback requires exact content, explicit permission, signed format identity and no obligations', () => {
  for (const [extra, reason] of [
    [{ videoDetails: {} }, 934], [{ videoDetails: { videoId: 'zyxwvutsrqp' } }, 902],
    [{ playabilityStatus: { status: 'OK' } }, 934],
    [{ playabilityStatus: { status: 'OK', audioOnlyPlayability: {} } }, 917],
    [{ playabilityStatus: { status: 'LOGIN_REQUIRED' } }, 915],
    [{ videoDetails: { videoId: id, isLive: true } }, 918],
    [{ videoDetails: { videoId: id, isPostLiveDvr: true } }, 925],
    [{ videoDetails: { videoId: id, isAd: true } }, 902]
  ]) blocked(pick({ formats: [mp4] }, extra), reason)
  for (const [change, reason] of [
    [{ drmFamilies: ['protected'] }, 921], [{ headers: { token: 'private' } }, 931],
    [{ targetDurationSec: 5 }, 925], [{ type: 'FORMAT_STREAM_TYPE_OTF' }, 925],
    [{ url: base }, 934], [{ url: aac.url }, 928],
    [{ url: mp4.url.replace('sparams=', 'other=') }, 934],
    [{ url: mp4.url.replace('&sig=private', '') }, 934], [{ url: mp4.url.replace('&itag=18', '') }, 934],
    [{ url: mp4.url.replace('&mime=video%2Fmp4', '') }, 934], [{ url: mp4.url.replace('itag=18', 'itag=22') }, 928],
    [{ url: mp4.url.replace(String(expiry), '1') }, 929], [{ audioTrack: { audioIsDefault: false } }, 930]
  ]) blocked(pick({ formats: [{ ...mp4, ...change }] }), reason)
  blocked(pick({ formats: [mp4], adaptiveFormats: [{ ...aac, licenseInfos: [{}] }] }), 921)
  blocked(pick({ formats: [mp4], requiredHeaders: ['private'] }), 931)
})

test('SABR, HLS, DASH, OTF and fixed ranges stay separate from complete files', () => {
  for (const [key, issue] of [['serverAbrStreamingUrl', 924], ['hlsManifestUrl', 925], ['dashManifestUrl', 925]]) {
    blocked(pick({ [key]: aac.url, adaptiveFormats: [aac] }), issue)
    assert.equal(pick({ [key]: aac.url, adaptiveFormats: [opus] }).choices[0].itag, 251)
  }
  for (const [suffix, issue] of [['sabr=1', 924], ['ump=1', 924], ['otf=1', 925], ['sq=0', 925],
    ['%73q=3', 925], ['range=0-4095', 925]]) {
    blocked(pick({ adaptiveFormats: [{ ...aac, url: aac.url + '&' + suffix }] }), issue)
  }
  for (const mimeType of ['application/vnd.apple.mpegurl', 'application/dash+xml', 'audio/x-mpegurl']) {
    blocked(pick({ formats: [{ ...aac, mimeType }] }), 925)
  }
  blocked(pick({ formats: [{ ...aac, type: 'FORMAT_STREAM_TYPE_SABR' }] }), 924)
  for (const type of ['FORMAT_STREAM_TYPE_HLS', 'FORMAT_STREAM_TYPE_DASH']) {
    blocked(pick({ formats: [{ ...aac, type }] }), 925)
  }
  blocked(pick({ adaptiveFormats: [{ ...aac, maxDvrDurationSec: 1200 }] }), 925)
})

test('the media address must agree with the player file length and format identifiers', () => {
  const file = { ...aac, contentLength: '50400' }
  for (const suffix of ['clen=1', 'clen=-1', 'clen=abc', 'clen=50400&%63len=50400', 'clen=9007199254740992',
    'itag=140']) blocked(pick({ adaptiveFormats: [{ ...file, url: aac.url + '&' + suffix }] }), 928)
  for (const itag of [18, 251, 2147483648]) {
    blocked(pick({ adaptiveFormats: [{ ...aac, itag, url: aac.url.replace('itag=140', 'itag=' + itag) }] }), 928)
  }
  const [item] = pick({ adaptiveFormats: [{ ...aac, itag: undefined, url: aac.url + '&clen=50400' }] }).choices
  assert.equal(item.itag, 140)
  assert.equal(item.source.size, 50400)
  assert.equal(item.expires, expiry * 1000)
  assert.equal(item.muxed, false)
  for (const key of ['itag', 'trackId', 'expires', 'context', 'muxed', 'language', 'variant']) assert.ok(!(key in item.source))
})

test('unused DRM fields do not signal protection and all active protection markers block delivery', () => {
  const empty = { drmParams: '0', drmTrackType: '   ', drmFamilies: [], licenseInfos: [],
    widevine: false, playready: 0, fairplay: null, drmInfo: {}, drmFamily: 'false' }
  assert.equal(pick({ ...empty, adaptiveFormats: [{ ...aac, ...empty }] }).choices.length, 1)
  for (const key of ['drmParameters', 'contentProtection', 'contentProtectionIds', 'Widevine', 'FairPlay',
    'playReady', 'licenseInfo', 'licenseUrl', 'drmInfo', 'drmFamily', 'fairPlayKeyUri']) {
    blocked(pick({ adaptiveFormats: [aac], [key]: 'private' }), 921)
    blocked(pick({ adaptiveFormats: [{ ...aac, [key]: 'private' }] }), 921)
  }
})

// Synthetic FormatXTags protobuf. No live account or language choices.
function tags(content, lang, drc = '0') {
  const fields = Object.entries({ acont: content, lang, drc }).flatMap(([key, value]) => {
    const pair = [10, key.length, ...Buffer.from(key), 18, value.length, ...Buffer.from(value)]
    return [10, pair.length, ...pair]
  })
  return Buffer.from(fields).toString('base64url')
}

test('prefer the original over a dub, preserve language without track IDs and rank normal audio over DRC', () => {
  const original = { ...aac, xtags: tags('original', 'en-US') }
  for (const kind of ['dubbed', 'dubbed-auto', 'secondary', 'descriptive', 'original']) {
    const foreign = { ...opus, bitrate: 256000, xtags: tags(kind, 'fr') }
    const result = pick({ adaptiveFormats: [original, foreign] })
    assert.deepEqual(result.choices.map(t => t.itag), [140])
    assert.equal(result.best.length, 1)
    blocked(pick({ adaptiveFormats: [{ ...original, url: undefined }, foreign] }))
  }
  const dubbed = { ...opus, xtags: tags('dubbed', 'fr'), audioTrack: { id: 'private-dub', audioIsDefault: true } }
  const actual = { ...original, audioTrack: { id: 'private-original', audioIsDefault: false } }
  const [selected] = pick({ adaptiveFormats: [dubbed, actual] }).choices
  assert.equal(selected.trackId, 'private-original')
  assert.equal(selected.language, 'en-US')
  assert.equal(selected.variant, 'original')
  const compressed = { ...opus, xtags: tags('original', 'en-US', '1') }
  assert.deepEqual(pick({ adaptiveFormats: [compressed, original] }).choices.map(t => t.itag), [140, 251])
  const missing = { ...actual, url: undefined }
  blocked(pick({ adaptiveFormats: [missing], formats: [mp4] }))
  blocked(pick({ adaptiveFormats: [missing], formats: [{ ...mp4, xtags: actual.xtags, audioTrack: { id: 'other' } }] }))
  assert.equal(pick({ adaptiveFormats: [missing], formats: [{ ...mp4, xtags: actual.xtags, audioTrack: actual.audioTrack }] })
    .choices[0].itag, 18)
  for (const audioTrack of [{ id: 4 }, { audioIsDefault: false }, { audioIsDefault: 1 }, []]) {
    blocked(pick({ adaptiveFormats: [{ ...aac, audioTrack }], formats: [mp4] }), 930)
  }
  for (const xtags of ['!', '%GG', 'A', 'Cg8', 'x'.repeat(1025)]) {
    blocked(pick({ adaptiveFormats: [{ ...aac, xtags }] }), 930)
  }
})

test('preserve original track tags from a plain or wrapped address and reject conflicts', () => {
  const first = { ...aac, url: aac.url + '&xtags=lang%3Den%3Aacont%3Doriginal', audioTrack: { audioIsDefault: false } }
  const dubbed = { ...opus, url: opus.url + '&xtags=' + tags('dubbed', 'de'), audioTrack: { audioIsDefault: true } }
  for (const item of [first, { ...first, url: undefined, signatureCipher: 'url=' + encodeURIComponent(first.url) }]) {
    const { choices } = pick({ adaptiveFormats: [dubbed, item] })
    assert.equal(choices.length, 1)
    assert.equal(choices[0].language, 'en')
    assert.equal(choices[0].source.url, first.url)
  }
  for (const item of [dubbed, { ...first, xtags: tags('original', 'de') },
    { ...first, url: first.url + '&xtags=lang%3Dde' }, { ...first, xtags: 'lang=en&acont=dubbed-auto' }]) {
    blocked(pick({ adaptiveFormats: [item] }), 930)
  }
})

test('equivalent audio descriptions retain signed file checks and tolerate optional metadata', () => {
  const grant = { status: 'OK', audioOnlyPlayability: { audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED' } }
  for (const track of [
    { ...aac, mimeType: undefined, audioBitrate: 128000, bitrate: undefined },
    { ...aac, itag: undefined, mimeType: undefined, mime_type: "audio/x-m4a; codecs = 'mp4a.40.2'" },
    { ...aac, mimeType: 'AUDIO/MP4; rate=44100', codecs: 'mp4a.40.2', targetDurationSec: '0' }
  ]) {
    const plan = pick({ adaptive_formats: [track] }, { playabilityStatus: grant })
    assert.equal(plan.choices[0].source.bitrate, 128000)
    assert.equal(plan.choices[0].itag, 140)
    assert.equal(plan.shape.audioOnlyAllowed, true)
  }
  blocked(pick({ formats: [aac] }, { playabilityStatus: { ...grant, audioOnlyAvailability: 'FEATURE_AVAILABILITY_DISABLED' } }), 917)
  blocked(pick({ formats: [{ ...aac, content_protection: ['private'] }] }), 921)
  blocked(pick({ formats: [{ ...aac, targetDurationSec: 'invalid' }] }), 925)
  const lookup = { renderer: { adBreakServiceRenderer: { getAdBreakUrl: 'private', loggingDirectives: {} } } }
  const ads = adPlacementRenderer => ({ adPlacements: [{ adPlacementRenderer }] })
  const promo = { ...opus, isAd: true }
  for (const extra of [ads(lookup), ads({ ...lookup, config: { adTimeOffset: {} } }), { ...ads(lookup), adBreaks: [{}] }]) {
    const result = pick({ formats: [promo, aac] }, extra)
    assert.equal(result.shape.breaks, 1)
    assert.deepEqual(result.choices.map(c => c.source.url), [aac.url])
  }
})
