import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host, reply } from './host.mjs'

const id = 'abcdefghijk'
const video = videoId => ({ playlistPanelVideoRenderer: { videoId, title: 'Track', lengthSeconds: '222' } })
const shelf = { musicShelfRenderer: { contents: [video(id)] } }
const filter = 'EgWKAQIQAWoMEA4QChADEAQQCRAF'
const blocked = {
  playabilityStatus: { status: 'OK' }, videoDetails: { videoId: id },
  adSlots: [{ adSlotRenderer: { fulfilledLayout: {} } }],
  streamingData: { adaptiveFormats: [{ mimeType: 'audio/mp4', itag: 140, bitrate: 122000, signatureCipher: 's=private' }] }
}

test('video search uses the Music filter, keeps suggestions and pagination scoped and does not add requests to song hits', async () => {
  const app = host(c => {
    if (c.path === 'music/get_search_suggestions') return reply({
      contents: [{ searchSuggestionRenderer: { suggestion: { simpleText: 'suggestion' } } }]
    })
    if (c.json.continuation) return reply({ continuationContents: { musicShelfContinuation: { contents: [video('01234567890')] } } })
    if (c.json.params === filter) return reply({ musicShelfRenderer: { ...shelf.musicShelfRenderer,
      continuations: [{ nextContinuationData: { continuation: 'next' } }] } })
    return reply(shelf)
  })
  const search = app.caps['search@1']
  assert.equal((await search.searchSongs('term', 2, 0)).items[0].id, id)
  assert.equal(app.calls.length, 1)
  assert.notEqual(app.calls[0].json.params, filter)
  assert.equal((await search.searchSongs('视频：term', 1, 0)).hasMore, true)
  assert.equal(app.calls[1].json.params, filter)
  assert.equal(app.calls[1].json.query, 'term')
  assert.equal((await search.searchSongs('video: term', 1, 1)).items[0].id, '01234567890')
  assert.equal(app.calls[2].json.continuation, 'next')
  assert.equal((await search.suggestions('影片: term', 1))[0], 'video: suggestion')
  assert.equal(app.calls.at(-1).json.input, 'term')
  assert.equal((await search.searchAlbums('mv: term', 10, 0)).items.length, 0)
  assert.equal(app.calls.length, 4)
})

test('an empty song result may discover videos, while malformed replies and refusals never switch filters', async () => {
  const app = host(c => reply(c.json.params === filter ? shelf : { musicNoResultsRenderer: {} }))
  assert.equal((await app.caps['search@1'].searchSongs('term', 1, 0)).items[0].id, id)
  assert.equal(app.calls.length, 2)
  for (const response of [reply({ unknown: true }), reply({}, 403)]) {
    const rejected = host(() => response)
    await assert.rejects(rejected.caps['search@1'].searchSongs('term', 1, 0))
    assert.equal(rejected.calls.length, 1)
  }
})

test('pasted YouTube links resolve only the exact video and drop tracking and playlist fields', async () => {
  const app = host(() => reply({ queueDatas: [video('12345678901'), video(id)] }))
  const search = app.caps['search@1']
  for (const link of ['https://music.youtube.com/watch?v=' + id + '&si=private', 'https://youtu.be/' + id + '?t=private',
    'https://www.youtube.com/watch?list=private&v=' + id + '#private']) {
    assert.equal((await search.suggestions(link, 5)).length, 0)
    assert.equal((await search.searchArtists(link, 5, 0)).items.length, 0)
    const page = await search.searchSongs(link, 5, 0)
    assert.equal(page.items[0].id, id)
    assert.equal(page.items.length, 1)
  }
  for (const link of ['https://youtu.be/bad', 'https://youtube.com/watch?v=' + id + '&v=98765432100']) {
    assert.equal((await search.searchSongs(link, 5, 0)).items.length, 0)
  }
  assert.equal(app.calls.length, 1)
  assert.equal(app.calls[0].path, 'music/get_queue')
  assert.equal(app.calls[0].json.videoIds[0], id)
  assert.doesNotMatch(JSON.stringify([app.logs, app.calls]), /private/)
})

test('only an exact, one-time local song search can open an official player, never a probe, retry or suggestion', async () => {
  for (const lang of ['en', 'zh-Hans', 'zh-Hant']) {
    const opened = []
    const app = host(() => reply(blocked), { lang, openExternal: async url => opened.push(url) })
    const audio = app.caps['playback.audio@1'], search = app.caps['search@1']
    const [tier] = await audio.qualityOptions({ id })
    const key = tier.restriction.match(/ytopen\d{6}/)?.[0]
    assert.ok(key && tier.restriction.length <= 120)
    assert.equal((await audio.qualityOptions({ id }))[0].restriction, tier.restriction)
    await assert.rejects(audio.getAudioSource({ id }, 'higher'), e => e.details.code === 923)
    await search.suggestions(key, 2)
    await search.searchSongs(key, 1, 1)
    await search.searchSongs(key.slice(0, -1), 1, 0)
    await search.searchAlbums(key, 1, 0)
    assert.equal(opened.length, 0)
    await Promise.all([search.searchSongs(key, 2, 0), search.searchSongs(key, 2, 0)])
    await app.caps['reports@1'].reportPlayback({ type: 'start', song: { id } })
    assert.deepEqual(opened, ['https://music.youtube.com/watch?v=' + id])
    assert.equal(app.calls.length, 1)
    assert.doesNotMatch(JSON.stringify(app.logs), /ytopen|private|abcdefghijk|https:/)
  }
})

test('official handoff is session-local, expires once consumed, and never reflects browser errors', async () => {
  let attempts = 0
  const app = host(() => reply(blocked), { openExternal: async () => { attempts++; throw Error('private URL') } })
  const key = async () => (await app.caps['playback.audio@1'].qualityOptions({ id }))[0].restriction.match(/ytopen\d{6}/)[0]
  const open = code => app.caps['search@1'].searchSongs(code, 1, 0)
  const guest = await key()
  await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-1', sid: 'private-2' })
  await open(guest)
  assert.equal(attempts, 0)
  const account = await key()
  await assert.rejects(open(account), e => e.code === 'cancelled' && !e.message.includes('private'))
  await open(account)
  assert.equal(attempts, 1)
})

test('stale player commands do not launch a browser or go to the service', async () => {
  let now = Date.now(), attempts = 0
  const clock = class extends Date { static now() { return now } }
  const app = host(() => reply(blocked), { clock, openExternal: async () => { attempts++ } })
  const [tier] = await app.caps['playback.audio@1'].qualityOptions({ id })
  const key = tier.restriction.match(/ytopen\d{6}/)[0]
  now += 301000
  await app.caps['search@1'].searchSongs(key, 1, 0)
  assert.equal(attempts, 0)
  assert.equal(app.calls.length, 1)
})
