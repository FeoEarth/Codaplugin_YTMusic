import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host, reply } from './host.mjs'

const id = 'abcdefghijk'
const video = videoId => ({ playlistPanelVideoRenderer: { videoId, title: 'Track', longBylineText: { simpleText: 'Artist' }, lengthSeconds: '222' } })
const shelf = { musicShelfRenderer: { contents: [video(id)] } }
const filter = 'EgWKAQIQAWoMEA4QChADEAQQCRAF'
const blocked = {
  playabilityStatus: { status: 'OK' }, videoDetails: { videoId: id },
  adSlots: [{ adSlotRenderer: { fulfilledLayout: {} } }],
  streamingData: { adaptiveFormats: [{ mimeType: 'audio/mp4', itag: 140, bitrate: 122000, signatureCipher: 's=private&url=' + encodeURIComponent('https://test.googlevideo.com/videoplayback?id=test') }] }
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

test('matching gets missing metadata from a single bounded queue read by ID, never by position', async () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ playlistPanelVideoRenderer: {
    title: 'Track', videoId: String(10000000000 + i), shortBylineText: { simpleText: 'Video • Artist • 27 views' }
  } }))
  const app = host(c => c.path === 'search' ? reply({ musicShelfRenderer: { contents: rows } }) : reply({
    queueDatas: [video(id), video('10000000002'), video('10000000000')]
  }))
  const songs = (await app.caps['search@1'].searchSongs('video: test', 20, 0)).items
  assert.equal(songs.length, 12)
  assert.equal(app.calls.length, 2)
  assert.equal(app.calls[1].path, 'music/get_queue')
  assert.equal(app.calls[1].json.videoIds.length, 10)
  assert.ok(app.calls[1].timeout <= 1800)
  assert.equal(songs[0].durationMs, 222000)
  assert.equal(songs[1].durationMs, undefined)
  assert.equal(songs[2].durationMs, 222000)
  assert.equal(songs[0].artists, 'Artist')
  assert.ok(songs.every(s => s.data.shareUrl === 'https://music.youtube.com/watch?v=' + s.id))
})

test('public video metadata lookup tolerates missing data and respects cancellations and permissions', async () => {
  for (const code of ['not-found', 'permission-denied', 'cancelled']) {
    const app = host(c => {
      if (c.path === 'search') return reply({ musicShelfRenderer: { contents: [
        { playlistPanelVideoRenderer: { videoId: id, title: 'Music' } }
      ] } })
      if (code === 'not-found') return reply({}, 404)
      throw { code }
    })
    const task = app.caps['search@1'].searchSongs('video: test', 2, 0)
    if (code === 'not-found') assert.equal((await task).items[0].id, id)
    else await assert.rejects(task, e => e.code === code)
    assert.equal(app.calls.length, 2)
  }
})

test('same-video play button params are transient, never taken from suggestion, menu or song data', async () => {
  let now = Date.now()
  const clock = class extends Date { static now() { return now } }
  const ep = (videoId, playerParams) => ({ watchEndpoint: { videoId, playerParams, params: 'private-menu' } })
  const artist = { text: 'Artist', navigationEndpoint: { browseEndpoint: { browseId: 'UCcredit' } } }
  const row = { ...video(id).playlistPanelVideoRenderer, longBylineText: { runs: [artist] },
    shortBylineText: { runs: [artist] }, lengthText: { simpleText: '\u20663：55\u2069' },
    menu: ep(id, 'private-menu'), navigationEndpoint: ep('00000000000', 'private-different'),
    overlay: { musicItemThumbnailOverlayRenderer: { content: {
      musicPlayButtonRenderer: { playNavigationEndpoint: ep(id, 'private-watch%3D') }
    } } } }
  const app = host(c => c.path === 'player' ? reply(blocked) : reply({ musicShelfRenderer: {
    contents: [{ playlistPanelVideoRenderer: row }]
  } }), { clock })
  const [song] = (await app.caps['search@1'].searchSongs('test', 1, 0)).items
  assert.equal(song.durationMs, 235000)
  assert.equal(song.artists.length, 1)
  assert.doesNotMatch(JSON.stringify(song), /private-/)
  const player = async () => {
    await app.caps['playback.audio@1'].qualityOptions({ ...song, data: { playerParams: 'injected' } })
    assert.equal(app.calls.at(-1).path, 'player')
    return app.calls.at(-1).json.params
  }
  assert.equal(await player(), 'private-watch%3D')
  now += 121000
  assert.equal(await player(), undefined)
  await app.caps['search@1'].searchSongs('again', 1, 0)
  now += 100
  await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-a', sid: 'private-b' })
  assert.equal(await player(), undefined)
  row.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint = ep(id, 'private-invalid\n')
  now += 11000
  await app.caps['search@1'].searchSongs('another', 1, 0)
  assert.equal(await player(), undefined)
  assert.doesNotMatch(JSON.stringify(app.logs), /private-/)
})

test('local ytopen completion is unique, session-scoped and never launches a page by itself', async () => {
  const opened = []
  let now = Date.now()
  const clock = class extends Date { static now() { return now } }
  const app = host(c => reply({ ...blocked, videoDetails: { videoId: c.json.videoId } }),
    { platform: 'android', openExternal: async url => opened.push(url), clock })
  const search = app.caps['search@1']
  const choices = app.caps['playback.audio@1']
  const offer = async id => (await choices.qualityOptions({ id }))[0].restriction.match(/ytopen\d{6}/)[0]
  assert.equal((await search.suggestions('ytopen', 4)).length, 0)
  const one = await offer(id)
  assert.deepEqual([...(await search.suggestions(' YTOPEN ', 4))], [one])
  assert.deepEqual([...(await search.suggestions(one.slice(0, -1), 4))], [one])
  for (const query of [one, 'video: ' + one, '影片：ytopen']) {
    assert.equal((await search.suggestions(query, 5)).length, 0)
  }
  assert.equal((await search.suggestions('ytopen', 0)).length, 0)
  await search.searchSongs('video: ' + one, 5, 0)
  await search.searchSongs('ytopen', 5, 0)
  assert.equal(app.calls.length, 1)
  const two = await offer('12345678901')
  assert.equal((await search.suggestions('ytopen', 5)).length, 0)
  assert.equal(opened.length, 0)
  await search.searchSongs(one, 5, 0)
  assert.deepEqual(opened, ['https://music.youtube.com/watch?v=' + id])
  assert.deepEqual([...(await search.suggestions('ytopen', 5))], [two])
  now += 301000
  assert.equal((await search.suggestions('ytopen', 5)).length, 0)
  assert.equal(app.calls.length, 2)
  await offer(id)
  await app.caps['auth@1'].restoreSession({ userid: '@private', api: 'private-a', sid: 'private-b' })
  assert.equal((await app.caps['search@1'].suggestions('ytopen', 5)).length, 0)
  await assert.rejects(search.suggestions('ytopen', 5), e => e.code === 'cancelled')
  assert.ok(app.calls.every(c => c.path === 'player'))
  assert.doesNotMatch(JSON.stringify(app.logs), /ytopen|private|abcdefghijk|https:/)
})
