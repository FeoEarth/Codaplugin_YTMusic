import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host, reply } from './host.mjs'
import { testEnvelope } from './envelope.mjs'

const first = { id: 'abcdefghijk' }, second = { id: '12345678901' }, third = { id: 'xyxyxyxyxyx' }
const frontend = '1.20261201.05.00'
const base = 'https://test.googlevideo.com/videoplayback?id=test&itag=140&mime=audio%2Fmp4&expire=4102444800' +
  '&sparams=expire%2Cid%2Citag%2Cmime&c=WEB_REMIX'
const track = { itag: 140, mimeType: 'audio/mp4', bitrate: 128000 }
const direct = { ...track, url: base + '&sig=synthetic' }
const encoded = { ...track, signatureCipher: 's=' + encodeURIComponent(testEnvelope().wire) + '&url=' + encodeURIComponent(base) }
const quality = (app, song = first) => app.caps['playback.audio@1'].qualityOptions(song)
const source = (app, song = first) => app.caps['playback.audio@1'].getAudioSource(song, 'higher')
const queue = (app, song = first) => app.caps['songs@1'].getSongs([song])
const signature = call => call.json.playbackContext?.contentPlaybackContext?.signatureTimestamp
const cver = item => new URL(item.url).searchParams.get('cver')
const version = call => {
  const client = call.json.context.client
  assert.equal(client.clientName, 'WEB_REMIX')
  assert.equal(client.clientVersion, call.headers['X-YouTube-Client-Version'])
  return client.clientVersion
}
const csi = value => ({ service: 'CSI', params: [{ key: 'c', value: 'WEB_REMIX' }, { key: 'cver', value }] })
const context = (config, serviceTrackingParams) => ({
  responseContext: { webResponseContextExtensionData: { ytConfigData: config }, serviceTrackingParams }
})
const player = (call, format, extra = {}) => reply({
  playabilityStatus: { status: 'OK' }, videoDetails: { videoId: call.json.videoId },
  streamingData: { adaptiveFormats: [format] }, ...extra
})
const unavailable = e => e.code === 'no-stream' && e.details.code === 922

test('Music reads update the next request without extra transport or cross-account reuse', async () => {
  let now = Date.UTC(2040, 5, 1)
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])) }
    static now() { return now }
  }
  const app = host(call => call.path === 'music/get_queue'
    ? reply({ queueDatas: [], ...context({ STS: '20800' }, [csi(frontend)]) })
    : player(call, call.json.videoId === first.id ? encoded : direct), { clock: Clock })
  await queue(app)
  const cold = version(app.calls[0])
  assert.match(cold, /^1\.20\d{6}\.\d\d\.\d\d$/)
  assert.equal(cold.includes('20400601'), false)
  await assert.rejects(source(app), unavailable)
  assert.equal(version(app.calls[1]), frontend)
  assert.equal(signature(app.calls[1]), 20800)
  assert.equal(cver(await source(app, second)), frontend)
  assert.equal(app.calls.length, 3)
  now += 3600_001
  await assert.rejects(source(app), unavailable)
  assert.equal(version(app.calls[3]), cold)
  assert.equal(signature(app.calls[3]), undefined)
  now += 86400_000
  await app.caps['auth@1'].restoreSession({ userid: '@test', api: 'test', sid: 'test' })
  await quality(app, second)
  assert.equal(version(app.calls[4]), cold)
  assert.equal(signature(app.calls[4]), 20796)
  assert.equal(app.calls.length, 5)
})

test('a cached tier keeps the client version sent before a server update', async () => {
  const app = host(call => player(call, direct, call.json.videoId === first.id
    ? { ...context({ INNERTUBE_CLIENT_VERSION: frontend }, [csi(version(call))]), playerConfig: { signatureTimestamp: 20801 } } : {}))
  await quality(app)
  assert.equal(cver(await source(app)), version(app.calls[0]))
  assert.equal(app.calls.length, 1)
  assert.equal(cver(await source(app, second)), frontend)
  assert.equal(version(app.calls[1]), frontend)
  assert.equal(signature(app.calls[1]), 20801)
  assert.equal(cver(await source(app)), version(app.calls[0]))
  assert.equal(app.calls.length, 2)
})

test('unrecognized, malformed or conflicting player metadata cannot authorize a matching byte pattern', async () => {
  for (const extra of [
    { playerConfig: { signatureTimestamp: 20801 } },
    { playerConfig: { playerId: '12345678' } },
    { ...context({ STS: 20796 }), playerConfig: { signatureTimestamp: 20801 } },
    { ...context({ STS: 20796 }), assets: { js: '/s/player/99999999/player_ias.vflset/en_US/base.js' } },
    { assets: { js: 'https://untrusted.invalid/s/player/6a2b8527/en_US/base.js' } },
    ...['20796junk', null, true, 20796.5, [20796]].map(STS => context({ STS })),
    context({ INNERTUBE_CLIENT_VERSION: '1.20261201.05.00\r\nX: injected' }),
    context({ INNERTUBE_CONTEXT: { client: { clientName: 'WEB', clientVersion: frontend } } }),
    context({}, [{ service: 'CSI', params: [...csi(frontend).params, { key: 'c', value: 'WEB' }] }]),
    context({}, [csi(frontend), csi('1.20261201.06.00')])
  ]) {
    const app = host(call => player(call, encoded, extra))
    assert.match((await quality(app))[0].restriction, /^\[922\]/)
    await assert.rejects(source(app), unavailable)
    assert.equal(app.calls.length, 1)
    assert.doesNotMatch(JSON.stringify(app.logs), /injected|googlevideo|https?:|abcdefghijk/)
  }
})

test('a denial, wrong video or unrelated tracking group cannot change the next Music request', async () => {
  const app = host(call => {
    if (call.path === 'music/get_queue') return reply({
      queueDatas: [], ...context({}, [{ ...csi(frontend), service: 'OTHER' }]),
      contents: [{ playerConfig: { signatureTimestamp: 20888 } }]
    })
    const hint = context({ STS: 20888 }, [csi(frontend)])
    if (call.json.videoId === first.id) return player(call, direct, { ...hint, playabilityStatus: { status: 'UNPLAYABLE' } })
    if (call.json.videoId === second.id) return player(call, direct, { ...hint, videoDetails: { videoId: first.id } })
    return player(call, direct)
  })
  await queue(app)
  await assert.rejects(source(app), e => e.details.code === 915)
  await assert.rejects(source(app, second), e => e.details.code === 902)
  await quality(app, third)
  assert.equal(app.calls.length, 4)
  for (const call of app.calls.slice(1)) {
    assert.equal(version(call), version(app.calls[0]))
    assert.equal(signature(call), 20796)
  }
})

test('a frontend change requires an independent player version before decoding resumes', async () => {
  const app = host(call => {
    if (call.path === 'music/get_queue') return reply({ queueDatas: [], ...context({}, [csi(frontend)]) })
    return player(call, encoded, call.json.videoId === first.id
      ? { assets: { js: '/s/player/6a2b8527/player_ias.vflset/en_US/base.js' } } : {})
  })
  await queue(app)
  await assert.rejects(source(app), unavailable)
  assert.equal(version(app.calls[1]), frontend)
  assert.equal(signature(app.calls[1]), undefined)
  assert.equal((await source(app, second)).format, 'm4a')
  assert.equal(signature(app.calls[2]), 20796)
  await assert.rejects(source(app), unavailable)
  assert.equal(app.calls.length, 3)
})

test('a late Music result cannot roll newer timestamps back or alter the cached response', async () => {
  let release, entered
  const pending = new Promise(resolve => { entered = resolve })
  const app = host(call => {
    if (call.path === 'music/get_queue') return new Promise(resolve => { release = resolve; entered() })
    return player(call, direct, call.json.videoId === second.id ? context({ STS: 20802 }, [csi(frontend)]) : {})
  })
  const earlier = queue(app)
  await pending
  await quality(app, second)
  release(reply({ queueDatas: [], ...context({ STS: 20796 }, [csi('1.20261101.01.00')]) }))
  await earlier
  assert.equal(cver(await source(app, third)), frontend)
  assert.equal(signature(app.calls[2]), 20802)
  assert.equal(cver(await source(app, second)), version(app.calls[1]))
  assert.equal(app.calls.length, 3)
})
