// Invoke each archive's real manifest.main. All player/CDN responses here
// are controlled fixtures. They cannot establish service or device playback.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { zipSync } from 'fflate'
import { summarize, decode } from '../scripts/inspect-export.mjs'
import { sourceFormat } from '../scripts/playback-proof.mjs'
import { packageId } from '../scripts/package-id.mjs'
import { bundle, host, manifest, prefix, reply } from './host.mjs'
import { skippableAds } from './ad-fixture.mjs'
import { testEnvelope } from './envelope.mjs'
import { fixture } from './mp4-fixture.mjs'

const candidate = manifest.version.includes('-rc.')
const build = candidate ? 'RC-' + manifest.version.split('.').at(-1) : 'local'
const song = { id: 'abcdefghijk' }
const allowed = { status: 'OK', audioOnlyPlayability: { audioOnlyPlayabilityRenderer: {
  audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED'
} } }
function file(itag, mime, codec, bitrate) {
  const url = 'https://test.googlevideo.com/videoplayback?id=private&expire=4102444800&itag=' + itag +
    '&mime=' + encodeURIComponent(mime) + '&sparams=id,expire,itag,mime&sig=private'
  return { itag, url, mimeType: mime + '; codecs="' + codec + '"', audioQuality: 'AUDIO_QUALITY_MEDIUM', bitrate }
}
const opus = file(251, 'audio/webm', 'opus', 151000)
const aac = file(140, 'audio/mp4', 'mp4a.40.2', 128000)
const mp4 = file(140, 'application/mp4', 'mp4a.40.2', 1750000)
const mixed = file(18, 'video/mp4', 'avc1,mp4a.40.2', 2100000)
const wrap = ({ url, ...track }) => ({ ...track, signatureCipher: 'url=' +
  encodeURIComponent(url.split('&sig=')[0]) + '&s=private' })
const response = (adaptiveFormats, formats, extra) => ({
  videoDetails: { videoId: song.id }, playabilityStatus: allowed, streamingData: { adaptiveFormats, formats }, ...extra
})
function run(data, media = () => { throw Error('unexpected') }, config = {}) {
  return host(c => c.path === 'player' ? reply(data) : media(c), { platform: 'android', ...config })
}
const source = app => app.caps['playback.audio@1'].getAudioSource(song, 'higher')
const tiers = app => app.caps['playback.audio@1'].qualityOptions(song)
const paths = app => app.logs.filter(r => r[0] === 'YTM route')
const clean = x => assert.doesNotMatch(JSON.stringify(x), /private|ytopen|https?:|googlevideo|abcdefghijk|SAPISID|Cookie|Bearer|@/i)
const skip = !spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout?.includes(' aac ') &&
  'FFmpeg encoder unavailable'
function part(bytes, request, type = 'application/mp4') {
  assert.equal(request.cookies, false)
  assert.equal(request.redirect, 'manual')
  assert.deepEqual(Object.keys(request.headers), ['Range'])
  const end = Math.min(request.headers.Range === 'bytes=0-4095' ? 4095 : 131071, bytes.length - 1)
  return reply(bytes.subarray(0, end + 1), 206, {
    'Content-Range': 'bytes 0-' + end + '/' + bytes.length, 'Content-Type': type
  })
}

test('installed E digest identifies the exact old entry and its pre-CDN ad gate', async () => {
  const e = packageId(readFileSync('candidates/1.2.7-E/youtube-music.codaplugin'))
  assert.equal(e.archiveSha256, '65baeb7d1dcf37efc6f7b5a1d8e57d372a7d210fa1abf5893c2dcdec98df5a5d')
  assert.equal(e.installedSha256, 'caee306bba785284a9a1a70d586d93c5581291f3e671910e3a501ffc771ac74b')
  assert.equal(e.entrySha256, 'd29ae0930d022db33f9959af44dfb04986f4b58d09103f27106d8770a813d41f')
  assert.match(bundle('legacyE').file(e.main), /ytopen/)
  const app = run(response([wrap(aac)], [mixed], { adSlots: [{}] }), undefined,
    { variant: 'legacyE', openExternal: async () => assert.fail() })
  await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private', sid: 'private' })
  await assert.rejects(source(app), err => err.details.code === 923 && err.details.structure.muxed === 1 &&
    !err.details.structure.muxedEnabled)
  assert.equal(app.calls.length, 1)
  assert.equal(new URL(app.calls[0].url).host, 'music.youtube.com')
  assert.ok(app.logs.some(([message]) => message.startsWith('[923]') && message.includes('ytopen')))
})

test('entry build, ad decision, withheld signatures and branch code are consistent', async () => {
  const current = packageId(readFileSync(process.env.YTM_PACKAGE || 'dist/youtube-music.codaplugin'))
  assert.equal(current.version, manifest.version)
  if (candidate) assert.ok(current.sourceCommit.startsWith(build.slice(3)) && manifest.name.endsWith(build))
  assert.doesNotMatch(bundle().file(current.main), /ytopen|\.openExternal\(/)
  const data = response([wrap(opus), wrap(aac)], [wrap(mixed)], {
    adSlots: [{ adSlotRenderer: { fulfillmentContent: { fulfilledLayout: {
      playerBytesAdLayoutRenderer: { renderingContent: { instreamVideoAdRenderer: { title: 'private' } } }
    } } } }],
    adPlacements: [{ adPlacementRenderer: { renderer: { adBreakServiceRenderer: {} } } }]
  })
  for (const platform of ['android', 'ios', 'macos']) {
    const app = run(data, undefined, { platform })
    await assert.rejects(source(app), e => {
      assert.equal(e.details.issue, 923)
      assert.equal(e.details.code, platform === 'android' && candidate ? -673 : 923)
      if (candidate) {
        assert.equal(e.details.build, build)
        assert.ok(e.message.includes(build + ' A1O1M0V1 G1/1'))
      }
      const s = e.details.structure
      assert.equal(s.cipherHeld, 3)
      assert.equal(s.cipherUnresolved, 0)
      assert.equal(s.authorized, false)
      clean([app.logs, e.message, e.details])
      return true
    })
    assert.equal(app.calls.length, 1)
    assert.deepEqual(paths(app).map(row => row[2]), ['source', 'selection', 'rejected'])
    assert.ok(paths(app).every(row => row[1] === build))
  }
})

function wrappedTrack({ url, ...track }) {
  const wire = testEnvelope(33, 32).wire
  return { ...track, signatureCipher: 'url=' + encodeURIComponent(url.split('&sig=')[0]) +
    '&sp=sig&s=' + encodeURIComponent(wire) }
}

test('same signed song with paired ad controls stops in F but now selects only the original file', async () => {
  const data = response([wrappedTrack(aac)], [wrappedTrack(mixed)], skippableAds())
  const old = run(data, undefined, { variant: 'legacyF' })
  await assert.rejects(source(old), e => e.details.code === -615 && e.details.structure.cipherHeld === 2)
  assert.equal(old.calls.length, 1)
  const expected = aac.url.split('&sig=')[0] + '&sig=' + encodeURIComponent(testEnvelope(33, 32).signature)
  for (const platform of ['android', 'ios', 'macos']) {
    const app = run(data, () => prefix(), { platform, openExternal: async () => assert.fail() })
    const [option] = await tiers(app)
    assert.equal(option.restriction, undefined)
    assert.equal((await source(app)).url, expected)
    assert.equal((await source(app)).url, expected)
    assert.equal(app.calls[0].json.videoId, song.id)
    assert.deepEqual(app.calls.slice(1).map(c => c.url), platform === 'android' ? [expected] : [])
    const s = JSON.parse(paths(app).find(r => r[2] === 'selection')[6])
    assert.equal(s.separateAd, true)
    assert.equal(s.needsAdPlayer, false)
    assert.equal(s.unpacked, 2)
    clean(app.logs)
  }
})

test('skip UI must be paired and unambiguous; no ad, lookup or media requests on incomplete evidence', async () => {
  const make = () => response([wrappedTrack(aac)], [wrappedTrack(mixed)], skippableAds())
  for (const invalid of [
    d => d.adSlots.pop(), d => d.adSlots.push(d.adSlots[1]), d => d.adSlots.push({}),
    d => { d.adSlots[0].adSlotRenderer.fulfilledLayout = {} },
    d => { d.adBreaks = [{}] }, d => d.playerAds.push({ futureRenderer: {} }),
    d => d.adPlacements.push({ adPlacementRenderer: { renderer: { instreamVideoAdRenderer: {} } } }),
    d => { d.adPlacements[0].adPlacementRenderer.renderer.adBreakServiceRenderer.requiresPlayback = true },
    d => { d.adSlots[1].adSlotRenderer.adSlotMetadata.triggeringSourceLayoutId = 'other' },
    (_, clip) => { clip.externalVideoId = song.id }, (_, clip) => { clip.isSkippable = false },
    (_, clip) => { delete clip.skipOffsetMilliseconds }, (_, clip) => { clip.skipOffsetMilliseconds++ },
    (_, clip, ui) => { clip.skipOffsetMilliseconds = ui.skipAdRenderer.skipOffsetMilliseconds = -1 },
    (_, clip, ui) => { delete ui.skipAdRenderer.skippableRenderer },
    (_, clip, ui) => { ui.previewRenderer = {} }, (_, clip, ui) => { delete ui.skipAdRenderer },
    d => { d.playabilityStatus = { status: 'OK' } }
  ]) {
    const data = make()
    const [video, control] = data.adSlots.map(s => s.adSlotRenderer.fulfillmentContent.fulfilledLayout)
    invalid(data, video.playerBytesAdLayoutRenderer.renderingContent.instreamVideoAdRenderer,
      control.inPlayerAdLayoutRenderer.renderingContent.instreamAdPlayerOverlayRenderer.skipOrPreviewRenderer)
    const app = run(data)
    await assert.rejects(source(app), e => e.details.issue === 923 && e.details.structure.cipherHeld === 2)
    assert.equal(app.calls.length, 1)
    clean(app.logs)
  }
})

test('separate ad route keeps grants, original file binding, DRM and CDN denials intact', async () => {
  const ads = skippableAds()
  ads.adSlots.reverse()
  delete ads.adPlacements
  const app = run(response([opus, aac], [mp4], ads), () => reply({}, 403))
  await assert.rejects(source(app), e => {
    assert.equal(e.details.issue, 937)
    assert.equal(e.details.structure.separateAd, true)
    if (candidate) {
      assert.equal(e.details.code, -812)
      assert.equal(decode(e.details.code).separateAd, true)
      assert.match(e.message, / S T2R1/)
    }
    return true
  })
  assert.deepEqual(app.calls.slice(1).map(c => c.url), [opus.url])
  clean(app.logs)
  const unbound = { ...aac, url: aac.url.replace('sparams=id,expire,itag,mime', 'sparams=expire,itag,mime') }
  for (const [file, extra, issue] of [
    [aac, { videoDetails: { videoId: 'other012345' } }, 902],
    [aac, { playabilityStatus: { status: 'OK', audioOnlyPlayability: {} } }, 917],
    [aac, { playabilityStatus: { status: 'LOGIN_REQUIRED' } }, 910],
    [{ ...aac, drmFamilies: ['protected'] }, {}, 921],
    [unbound, {}, 934], [wrap(aac), {}, 922]
  ]) {
    const blocked = run(response([file], [], { ...ads, ...extra }))
    await assert.rejects(source(blocked), e => {
      assert.equal(e.details.issue, issue)
      if (candidate && [922, 934].includes(issue)) {
        const result = decode(e.details.code)
        assert.equal(result.separateAd, true)
        assert.equal(result.issue, issue)
      }
      return true
    })
    assert.equal(blocked.calls.length, 1)
  }
})

// Synthetic inputs independently evaluated against player 6a2b8527 with
// QuackJS 0.1.4. No input was copied from a server response.
const mediaVectors = [
  ['ABCDEFGHIJKLMNOPQ', 'RsxKDsng5Mf67'],
  ['abcdefghijklmnopqr', 'f6FCi5s67ARMHK'],
  ['0123456789_-abcDEF', 'qTf4_rZDxPuzAt'],
  ['ABCDEFGHIJKLMNOPQRS', '5vvn57TJ4C56f9P'],
  ['ABCDEFGHIJKLMNOPQRST', 's9n2vZ86AnsU-65h']
]

test('the installed entry normalizes a single unsigned Music n parameter before returning the descriptor', async () => {
  for (const [input, expected] of mediaVectors) {
    const query = '&c=WEB_REMIX&opaque=x%2By%3D&n=' + input + '&lsig=private&lsparams=opaque'
    const track = { ...aac, url: aac.url.replace('&sig=', query + '&sig=') }
    for (const raw of [track, wrappedTrack(track)]) {
      const data = response([raw], [], skippableAds())
      const app = run(data, () => prefix())
      const result = await source(app)
      const url = track.url.replace('&n=' + input, '&n=' + expected)
      const signed = raw.url ? url : url.slice(0, url.lastIndexOf('&sig=')) + '&sig=' + encodeURIComponent(testEnvelope(33, 32).signature)
      assert.ok(result.url.startsWith(signed + '&cver='))
      assert.equal(app.calls[1].url, result.url)
      assert.equal((await source(app)).url, result.url)
      assert.equal(app.calls.length, 2)
      assert.equal(JSON.parse(paths(app).find(row => row[2] === 'range')[6]).normalizedN, true)
      assert.equal(sourceFormat(data, song.id, result.url), raw)
      assert.equal(sourceFormat(data, song.id, result.url.replace('&n=' + expected, '&n=unrelated')), undefined)
      assert.equal(sourceFormat(data, song.id, result.url.replace('x%2By%3D', 'x%2by%3d')), undefined)
      assert.ok(!JSON.stringify(app.logs).includes(expected))
      clean(app.logs)
    }
  }
})

test('G and the current entry do not replay a 403, only the current entry resolves the n component', async () => {
  const track = { ...aac, url: aac.url + '&c=WEB_REMIX&n=abcdefghijklmnopqr' }
  const data = response([track], [mixed], skippableAds())
  for (const variant of ['legacyG', 'web']) {
    const app = run(data, () => reply({}, 403), { variant })
    const current = variant === 'web'
    for (let i = 0; i < 2; i++) {
      await assert.rejects(source(app), e => {
        assert.equal(e.details.issue, 937)
        if (!current || candidate) {
          assert.equal(e.details.code, current ? -511 : -811)
          const summary = decode(e.details.code)
          assert.equal(!!summary.normalizedN, current)
          assert.equal(summary.separateAd, true)
          assert.equal(summary.format, 'aac')
        }
        clean([e.message, e.details])
        return true
      })
    }
    assert.equal(app.calls.length, 2)
    assert.equal(new URL(app.calls[1].url).searchParams.get('n'), current ? 'f6FCi5s67ARMHK' : 'abcdefghijklmnopqr')
    clean(app.logs)
  }
})

test('n stays opaque outside a verified layout and cannot be changed inside either signed set', async () => {
  const normal = aac.url + '&c=WEB_REMIX&n=abcdefghijklmnopqr'
  for (const [url, extra] of [
    [normal + '&lsparams=n%2Csource'],
    [normal.replace('sparams=id', 'sparams=n%2Cid')],
    [normal.replace('WEB_REMIX', 'WEB')],
    [normal.replace('sparams=id,', 'sparams=')],
    [normal.replace('abcdefghijklmnopqr', 'f6FCi5s67ARMHK')],
    [normal, { playerConfig: { signatureTimestamp: 20797 } }],
    [normal, { playerConfig: { playerId: 'abcdef01' } }],
    [normal.replace('n=abcdefghijklmnopqr', 'extra=%3Fn=abcdefghijklmnopqr')],
    [normal.replace('n=abcdefghijklmnopqr', 'n=abcdefghijklmnopqr%3D')]
  ]) {
    const app = run(response([{ ...aac, url }], [], extra), () => prefix())
    const result = await source(app)
    assert.ok(result.url === url || result.url.startsWith(url + '&cver='))
    assert.equal(app.calls[1].url, result.url)
  }
  for (const dup of ['&n=extra', '&%6e=extra']) {
    const app = run(response([{ ...aac, url: normal + dup }], []))
    await assert.rejects(source(app), e => e.details.issue === 928)
    assert.equal(app.calls.length, 1)
  }
})

test('MP4 fallback validates the normalized file and refuses a normalized protocol endpoint', { skip }, async () => {
  const bytes = fixture('audio')
  const input = { ...mp4, url: mp4.url + '&c=WEB_REMIX&n=abcdefghijklmnopqr' }
  const ads = skippableAds()
  const app = run(response([aac], [input], ads), c => c.url === aac.url ?
    reply(new Uint8Array(4096), 206, { 'Content-Range': 'bytes 0-4095/50000' }) : part(bytes, c))
  const selected = await source(app)
  assert.equal(selected.format, 'm4a')
  assert.equal(selected.url, app.calls.at(-1).url)
  assert.equal(new URL(selected.url).searchParams.get('n'), 'f6FCi5s67ARMHK')
  assert.equal(selected.bitrate, undefined)
  assert.equal(app.calls.length, 3)
  const altered = response([], [input], ads)
  altered.streamingData.serverAbrStreamingUrl = input.url.replace('abcdefghijklmnopqr', 'f6FCi5s67ARMHK')
  const restricted = run(altered)
  await assert.rejects(source(restricted), e => e.details.issue === 924)
  assert.equal(restricted.calls.length, 1)
  clean(app.logs)
})

test('paired slot metadata and proto decimal times do not hide an otherwise valid signed song', async () => {
  const ads = skippableAds()
  const layout = ads.adSlots[0].adSlotRenderer.fulfillmentContent.fulfilledLayout
  layout.playerBytesAdLayoutRenderer.renderingContent.instreamVideoAdRenderer.skipOffsetMilliseconds = '5000'
  layout.trackingParams = 'private'
  ads.adSlots[1].adSlotRenderer.fulfillmentContent.adSlotLoggingData = 'private'
  ads.adPlacements[0].adPlacementRenderer.renderer.adBreakServiceRenderer.trackingParams = 'private'
  const app = run(response([wrappedTrack(aac)], [], ads), () => prefix())
  assert.equal((await source(app)).format, 'm4a')
  assert.equal(app.calls.length, 2)
  assert.equal(Object.keys(app.calls[1].headers).join(','), 'Range')
  clean(app.logs)
})

test('H export separates layout, preview, timing and identity evidence without exposing the slot', async () => {
  for (const [hold, invalidate] of [
    ['placement', d => { d.adBreaks = [{}] }],
    ['layout', (d, clip, buttons) => { buttons.unknownRenderer = {} }],
    ['no-skip', (d, clip, buttons) => { delete buttons.skipAdRenderer }],
    ['timing', (d, clip) => { clip.skipOffsetMilliseconds = '5e3' }],
    ['identity', (d, clip) => { clip.externalVideoId = song.id }],
    ['pairing', d => { d.adSlots[1].adSlotRenderer.adSlotMetadata.triggeringSourceLayoutId = 'private' }]
  ]) {
    const ads = skippableAds()
    const [video, control] = ads.adSlots.map(s => s.adSlotRenderer.fulfillmentContent.fulfilledLayout)
    invalidate(ads, video.playerBytesAdLayoutRenderer.renderingContent.instreamVideoAdRenderer,
      control.inPlayerAdLayoutRenderer.renderingContent.instreamAdPlayerOverlayRenderer.skipOrPreviewRenderer)
    for (const file of [wrappedTrack(aac), aac]) {
      const app = run(response([file], [], ads))
      await assert.rejects(source(app), e => {
        const s = e.details.structure
        assert.equal(e.details.issue, file.url ? 920 : 923)
        assert.equal(s.normalizedFiles, 0)
        assert.equal(s.candidates, 0)
        if (candidate) {
          assert.equal(decode(e.details.code).hold, hold)
          assert.equal(decode(e.details.code).issue, e.details.issue)
        }
        clean([app.logs, e.details])
        return true
      })
      assert.equal(app.calls.length, 1)
    }
  }
})

test('AAC or Opus precedes MP4, bounded retries inspect a single AAC track and cache the actual selection', { skip }, async () => {
  const bytes = fixture('audio')
  const app = run(response([aac, opus], [mp4], { playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {
    showInstream: false
  } }] }), call => call.url === mp4.url ? part(bytes, call) : reply(new Uint8Array(4096), 206, {
    'Content-Range': 'bytes 0-4095/50000'
  }))
  const result = await source(app)
  assert.equal(result.url, mp4.url)
  assert.equal(result.format, 'm4a')
  assert.equal(result.quality, 'higher')
  assert.equal(result.bitrate, undefined)
  assert.equal(result.size, bytes.length)
  assert.equal((await tiers(app))[0].title, result.title)
  assert.equal((await source(app)).url, result.url)
  assert.deepEqual(app.calls.slice(1).map(c => c.url), [opus.url, aac.url, mp4.url])
  assert.deepEqual(paths(app).filter(r => r[2] === 'range').map(r => r[3]), ['opus', 'aac', 'mp4'])
  assert.equal(paths(app).at(-1)[4], 'cache')
  clean(app.logs)
})

test('a verified mixed MP4 never reaches a v1 host, even when the content type claims audio', { skip }, async () => {
  const bytes = fixture('video', 'audio')
  for (const platform of ['ios', 'android', 'macos']) {
    const app = run(response([], [mixed]), call => part(bytes, call, 'audio/mp4'), { platform })
    await assert.rejects(source(app), e => {
      assert.equal(e.details.issue, 941)
      assert.equal(e.details.code, candidate && platform === 'android' ? -753 : 941)
      assert.equal(e.details.structure.videoTrack, true)
      clean([e.message, e.details])
      return true
    })
    assert.match((await tiers(app))[0].restriction, /^\[941\]/)
    assert.equal(app.calls.length, 2)
    assert.ok(!paths(app).some(r => r[2] === 'prepared'))
    if (platform === 'android') {
      const mislabeled = run(response([aac], []), call => part(bytes, call, 'audio/mp4'))
      await assert.rejects(source(mislabeled), e => e.details.issue === 941)
    }
    clean(app.logs)
  }
})

test('a second bounded MP4 read must complete the very same file; a denial cannot start a new probe', { skip }, async () => {
  const bytes = fixture('audio')
  const at = bytes.indexOf('moov') - 4
  const free = Buffer.alloc(4096)
  free.writeUInt32BE(free.length)
  free.write('free', 4)
  const padded = Buffer.concat([bytes.subarray(0, at), free, bytes.subarray(at)])
  for (const changed of [false, true]) {
    const app = run(response([], [mp4]), c => {
      const copy = Buffer.from(padded)
      if (changed && c.headers.Range === 'bytes=0-131071') copy[500]++
      return part(copy, c)
    })
    const [option] = await tiers(app)
    if (changed) {
      assert.match(option.restriction, /^\[940\]/)
      await assert.rejects(source(app), e => e.details.issue === 940)
    } else {
      assert.equal(option.restriction, undefined)
      assert.equal((await source(app)).url, mp4.url)
    }
    assert.deepEqual(app.calls.slice(1).map(c => c.headers.Range), ['bytes=0-4095', 'bytes=0-131071'])
  }
  for (const status of [401, 403, 429]) {
    const app = run(response([aac], [mp4]), () => reply({}, status))
    await assert.rejects(source(app), e => e.details.structure.mediaHttp === status)
    assert.equal(app.calls.length, 2)
  }
})

test('Android export decoder keeps just the permitted delivery evidence', () => {
  const plugin = { id: 'youtube-music', member: 'playback.audio@1.getAudioSource', stage: 'Call', http: 200,
    businessCode: -615, code: 'private', title: 'private' }
  const rows = [{ ...plugin, id: 'other' }, { ...plugin, stage: 'Transfer', host: 'private.googlevideo.com',
    businessCode: undefined }, plugin]
  const bytes = Buffer.from(rows.map(p => JSON.stringify({ elapsedMs: 664, plugin: p, detail: 'private' })).join('\n'))
  const result = summarize(zipSync({ 'coda.jsonl': bytes }))
  assert.equal(result.length, 2)
  assert.equal(result[0].target, 'cdn')
  assert.deepEqual(result[1].result, { issue: 923, phase: 'ad-gate', mp4Candidate: true,
    audioAllowed: true, instream: true, breakService: true })
  assert.deepEqual(decode(-757), { issue: 941, phase: 'media', format: 'mp4', fallback: true })
  assert.equal(decode(-635).issue, 922)
  assert.equal(decode(-647).issue, 934)
  assert.equal(decode(-620).issue, 920)
  assert.equal(decode(-737).issue, 939)
  assert.equal(decode(-999), undefined)
  assert.deepEqual(decode(948), { issue: 948 })
  clean(result)
  const text = 'elapsedMs=31 trace=private youtube-music · 0 · playback.audio@1.getAudioSource · '
  const actual = summarize(Buffer.from([text + '网络传输 · Done · 完成 · private.googlevideo.com · HTTP 403',
    text + '能力调用 · Failed · HTTP 403 · no-stream · 业务码 -812',
    text.replace('youtube-music', 'other') + '能力调用 · Failed · 业务码 -812'].join('\r\n')))
  assert.equal(actual.length, 2)
  assert.deepEqual(actual[0], { stage: 'Transfer', target: 'cdn', ms: 31, http: 403, result: undefined })
  assert.deepEqual(actual[1].result, { issue: 937, phase: 'media', format: 'opus', fallback: false, separateAd: true })
  clean(actual)
  const events = summarize(Buffer.from([text + '能力调用 · OK',
    '1 ERROR PLAYBACK player.error value=2004 trace=other',
    '2 ERROR PLAYBACK player.error value=2004 trace=private type=private'].join('\n')))
  assert.equal(events.length, 2)
  assert.deepEqual(events[1], { stage: 'HostOpen', playerError: 2004 })
  assert.equal(decode(-677).hold, 'scheduled')
  clean(events)
})

test('one distinct rendition of the same codec can recover a corrupt read, with no bitrate upgrade or retargeting', { skip }, async () => {
  const bytes = fixture('audio')
  const second = file(139, 'audio/x-m4a', 'mp4a.40.2', 99000)
  const app = run(response([aac, second], [mixed]), call => call.url === second.url ? part(bytes, call, 'audio/x-m4a') :
    reply(new Uint8Array(4096), 206, { 'Content-Range': 'bytes 0-4095/50000' }))
  const picked = await source(app)
  assert.equal(picked.bitrate, 99000)
  assert.equal(picked.url, second.url)
  assert.equal(picked.format, 'm4a')
  assert.equal(app.calls.length, 3)
  assert.equal((await tiers(app))[0].title, picked.title)
  clean(app.logs)
})

test('H stops at Android redirect authorization, the checked path preserves the selected AAC or Opus under the same 302', async () => {
  for (const [file, format, oldCode] of [[aac, 'm4a', -521], [opus, 'opus', -522]]) {
    const track = { ...file, url: file.url.replace('&sig=', '&c=WEB_REMIX&n=abcdefghijklmnopqr&sig=') }
    const data = response([wrappedTrack(track)], [mixed], skippableAds())
    for (const variant of ['legacyH', 'web']) {
      let first, target
      const app = run(data, c => {
        if (first) return c.url === target ? prefix(format) : reply('', 403)
        first = c.url
        target = first.replace('test.', 'edge.') + '&redirect_counter=1'
        if (c.redirect === 'error') throw { code: 'network' } // PluginHttp.kt
        return reply('', 302, { Location: target })
      }, { variant })
      if (variant === 'legacyH') {
        await assert.rejects(source(app), e => e.details.issue === 938 && e.details.code === oldCode)
        assert.equal(app.calls.length, 2)
      } else {
        const result = await source(app)
        assert.equal(result.format, format)
        assert.equal(result.url, target)
        assert.equal(app.calls.length, 3)
        assert.equal(app.calls.at(-1).url, result.url)
        assert.equal(JSON.parse(paths(app).at(-1)[6]).reads, 2)
      }
      assert.equal(new URL(first).searchParams.get('n'), 'f6FCi5s67ARMHK')
      clean(app.logs)
    }
  }
})

test('only approved redirect statuses can move a media prefix and the hop count is bounded', async () => {
  for (const [status, path] of [[301, '?'], [303, '/videoplayback?'], [308, 'videoplayback?']]) {
    const app = run(response([aac]), c => c.url === aac.url ?
      reply('', status, { Location: path + aac.url.split('?')[1] + '&rn=2' }) : prefix())
    assert.equal((await source(app)).url, aac.url + '&rn=2')
    assert.equal(app.calls.length, 3)
  }
  for (const loop of [false, true]) {
    let count = 0
    const app = run(response([aac, opus]), c => reply('', 302, { Location: loop ? c.url : c.url + '&hop=' + (++count) }))
    await assert.rejects(source(app), e => e.details.issue === 948)
    assert.equal(app.calls.length, loop ? 2 : 5)
    clean(app.logs)
  }
  for (const status of [300, 304, 305, 306]) {
    const app = run(response([aac]), () => reply('', status, { Location: aac.url + '&rn=2' }))
    await assert.rejects(source(app), e => e.details.issue === 939)
    assert.equal(app.calls.length, 2)
  }
})

test('an untrusted Location, switched track, downgraded signature or protocol is never fetched, logged or delivered', async () => {
  const edge = aac.url.replace('test.', 'edge.')
  const base = edge.split('?')[0]
  for (const location of [
    null, '', 'https://accounts.google.com/ServiceLogin', 'http:' + edge.slice(6), '//example.com/' + edge,
    edge.replace('.com/', '.com.evil/'), edge.replace('edge.', 'private@edge.'), edge.replace('.com/', '.com:80/'),
    edge.replace('edge.', '-edge.'), edge.replace('edge.', 'a'.repeat(64) + '.'),
    edge.replace('videoplayback', 'manifest'), edge + '#private', edge + '\r\nprivate', edge + ', ' + edge,
    edge.replace('id=private', 'id=other'), edge.replace('itag=140', 'itag=141'),
    edge.replace('audio%2Fmp4', 'video%2Fmp4'), edge.replace('4102444800', '4102444700'),
    edge.replace('id,expire,itag,mime', 'expire,itag,mime'), edge.split('&sig=')[0],
    edge + '&%69d=private', edge + '&s=private', edge + '&sabr=1', edge + '&ump=1', edge + '&range=1-3',
    edge + '&sq=1', edge + '&live=1', edge + '&otf=1', edge + '&xtags=lang%3Dfr',
    edge + '&drc=1', edge + '&clen=30', edge + '&dur=10', edge + '&%ff=invalid', base
  ]) {
    const app = run(response([aac], [mixed]), () => reply('private', 302, { Location: location }))
    await assert.rejects(source(app), e => {
      assert.equal(e.details.issue, 948)
      assert.equal(e.details.structure.mediaHttp, 302)
      clean([app.logs, e.message, e.details])
      return true
    })
    assert.equal(app.calls.length, 2)
  }
  for (const field of ['serverAbrStreamingUrl', 'hlsManifestUrl', 'dashManifestUrl']) {
    const data = response([aac])
    data.streamingData[field] = edge
    const app = run(data, () => reply('', 302, { Location: edge }))
    await assert.rejects(source(app), e => e.details.issue === 948)
    assert.equal(app.calls.length, 2)
  }
})

test('an enlarged MP4 read can move to a validated edge only if the file prefix still matches', { skip }, async () => {
  const bytes = fixture('audio')
  const at = bytes.indexOf('moov') - 4
  const free = Buffer.alloc(4096)
  free.writeUInt32BE(free.length)
  free.write('free', 4)
  const padded = Buffer.concat([bytes.subarray(0, at), free, bytes.subarray(at)])
  const target = mp4.url.replace('test.', 'edge.')
  for (const changed of [false, true]) {
    const app = run(response([], [mp4]), c => {
      if (c.headers.Range === 'bytes=0-4095') return part(padded, c)
      if (c.url !== target) return reply('', 302, { Location: target })
      const out = Buffer.from(padded)
      if (changed) out[500]++
      return part(out, c)
    })
    if (changed) await assert.rejects(source(app), e => e.details.issue === 940)
    else assert.equal((await source(app)).url, target)
    assert.deepEqual(app.calls.slice(1).map(c => c.headers.Range), ['bytes=0-4095', 'bytes=0-131071', 'bytes=0-131071'])
  }
})
