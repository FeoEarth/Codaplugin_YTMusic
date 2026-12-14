import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { host, prefix, reply } from './host.mjs'

const a = { api: 'a.test', sid: 'aa', userid: '@alice' }
const b = { api: 'b.test', sid: 'bb', userid: '@bob' }
const song = { id: 'abcdefghijk', title: 'Music' }
const playlist = { id: 'PL1234', title: 'List' }
const row = (id = song.id, set = 'set') => ({ musicResponsiveListItemRenderer: {
  playlistItemData: { videoId: id, playlistSetVideoId: set },
  flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song' }] } } }]
} })
const results = { contents: { musicShelfRenderer: { contents: [row()] } } }
const search = app => app.caps['search@1'].searchSongs('hello', 10, 0)
const login = (app, creds = a) => app.caps['auth@1'].restoreSession(creds)
const add = app => app.caps['mutations@1'].updatePlaylistTracks(playlist, [song], true)
const code = code => e => e.code === code

test('merge in-flight reads, isolate sessions and discard late responses', async () => {
  let release
  const app = host(() => new Promise(resolve => { release = () => resolve(reply(results)) }))
  await login(app)
  const first = search(app), second = search(app)
  assert.equal(app.calls.length, 1)
  const h = app.calls[0].headers
  const time = h.Authorization.split(' ')[1].split('_')[0]
  const hash = createHash('sha1').update(time + ' a.test https://music.youtube.com').digest('hex')
  assert.equal(h.Authorization, 'SAPISIDHASH ' + time + '_' + hash)
  await login(app, b)
  release()
  await Promise.all([first, second].map(p => assert.rejects(p, code('cancelled'))))
  const latest = search(app)
  assert.ok(app.calls[1].headers.Cookie.endsWith('=bb'))
  release()
  await latest
  await search(app)
  assert.equal(app.calls.length, 2)
  await app.caps['auth@1'].logout()
  const guest = search(app)
  assert.equal(app.calls[2].headers.Cookie, undefined)
  release()
  await guest
})

test('foreign cookies and header injection are rejected, abandoned logins cannot activate', async () => {
  let complete
  const app = host(() => { throw Error() }, { openWebSession: () => new Promise(resolve => { complete = resolve }) })
  const auth = app.caps['auth@1']
  const pending = auth.webLogin()
  await new Promise(resolve => setImmediate(resolve))
  await auth.cancelLogin()
  complete({ cookies: [] })
  await assert.rejects(pending, code('cancelled'))
  const wrong = auth.webLogin()
  await new Promise(resolve => setImmediate(resolve))
  complete({ url: 'https://music.youtube.com/', cookies: ['__Secure-3PAPISID', '__Secure-3PSID'].map(name =>
    ({ name, value: 'sensitive', domain: 'youtube.com.example.org' })) })
  await assert.rejects(wrong, code('missing-cookie'))
  await login(app)
  await assert.rejects(login(app, { ...a, api: 'bad; more=bad' }), code('auth-required'))
  await assert.rejects(add(app), code('auth-required'))
  assert.equal(app.calls.length, 0)
})

test('credential validation is account-specific and transient errors do not invalidate', async () => {
  let status = 200
  const app = host(() => reply({ activeAccountHeaderRenderer: { channelHandle: '@bob' } }, status))
  await login(app)
  const auth = app.caps['auth@1']
  assert.equal(await auth.validate(b), 'valid')
  assert.ok(app.calls[0].headers.Cookie.endsWith('=bb'))
  assert.equal(await auth.validate(a), 'invalid')
  status = 403
  assert.equal(await auth.validate(a), 'unknown')
  status = 401
  assert.equal(await auth.validate(a), 'invalid')
})

test('retry a transient read once, never retry writes or echo errors', async () => {
  let n = 0
  const app = host(c => {
    if (c.path === 'search') return ++n === 1 ? reply({}, 503) : reply(results)
    throw Error('sensitive-test-value')
  })
  assert.equal((await search(app)).items.length, 1)
  assert.equal(n, 2)
  await login(app)
  await assert.rejects(add(app), e => e.code === 'network' && !e.message.includes('sensitive'))
  assert.equal(app.calls.length, 3)
  assert.doesNotMatch(JSON.stringify(app.logs), /sensitive|SAPISID|hello|http:/)
})

test('rate limits, bad payloads and permission errors remain distinct', async () => {
  const app = host(() => reply({}, 429, { 'Retry-After': '20' }))
  await assert.rejects(search(app), code('rate-limited'))
  await assert.rejects(search(app), code('rate-limited'))
  assert.equal(app.calls.length, 1)
  await assert.rejects(search(host(() => reply({ unknown: 'schema' }))), code('invalid-response'))
  await assert.rejects(search(host(() => { throw { code: 'permission-denied' } })), code('permission-denied'))
  await assert.rejects(search(host(() => reply({ error: { code: 451 } }))), code('region-blocked'))
  const malformed = host(() => ({ ok: true, json() { throw Error('private') } }))
  await assert.rejects(search(malformed), code('invalid-response'))
})

test('SDK offsets, deduplication and legacy continuation shape', async () => {
  const app = host(({ json }) => reply(!json.continuation ? { contents: { musicShelfRenderer: {
    contents: [row()], continuations: [{ nextContinuationData: { continuation: 'abc' } }]
  } } } : { continuationContents: { musicShelfContinuation: { contents: [row(), row('12345678901')] } } }))
  const page = await app.caps['search@1'].searchSongs('a', 2, 1)
  assert.equal(page.items[0].id, '12345678901')
  assert.equal(page.hasMore, false)
  assert.equal(page.total, 2)
})

const continuation = { continuationItemRenderer: { continuationEndpoint: { commandExecutorCommand: {
  commands: [{ continuationCommand: { request: 'CONTINUATION_REQUEST_TYPE_BROWSE', token: 'cursor' } }]
} } } }
const initial = { contents: { musicPlaylistShelfRenderer: { contents: [row(), continuation] } } }
const secondPage = (...items) => ({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: items } }] })
test('playlist pagination preserves occurrences and detects loops', async () => {
  const app = host(c => reply(c.json.continuation ? secondPage(row(song.id, 'other')) : initial))
  const p = await app.caps['catalog@1'].getPlaylistDetail(playlist)
  assert.equal(p.songs.length, 2)
  assert.equal(p.songs[1].data.setVideoId, 'other')
  const stuck = host(() => reply(initial))
  await assert.rejects(stuck.caps['catalog@1'].getPlaylistDetail(playlist), code('pagination'))
  assert.equal(stuck.calls.length, 2)
})

test('removal rechecks occurrence, rejects ambiguous duplicates and protected playlists', async () => {
  const app = host(c => reply(c.path !== 'browse' ? { status: 'STATUS_SUCCEEDED' } :
    { contents: { musicPlaylistShelfRenderer: { contents: [row(), row(song.id, 'set2')] } } }))
  await login(app)
  const m = app.caps['mutations@1']
  await assert.rejects(m.updatePlaylistTracks(playlist, [song], false), code('playlist-changed'))
  assert.equal(app.calls.length, 1)
  await m.updatePlaylistTracks(playlist, [{ ...song, data: { setVideoId: 'set2' } }], false)
  assert.equal(app.calls.at(-1).json.actions[0].setVideoId, 'set2')
  await assert.rejects(m.deletePlaylist({ id: 'VLLM' }), code('forbidden'))
  await assert.rejects(m.deletePlaylist({ id: 'PL2', ownerId: '@bob' }), code('forbidden'))
})

test('migration writes batch without blind replay, fail on ambiguous success', async () => {
  let n = 0
  const app = host(() => reply(++n === 1 ? { status: 'STATUS_SUCCEEDED' } : { status: 'STATUS_FAILED' }))
  await login(app)
  const songs = Array.from({ length: 105 }, (_, i) => ({ id: String(i).padStart(11, 'a') }))
  await assert.rejects(app.caps['mutations@1'].updatePlaylistTracks(playlist, songs, true), code('partial-write'))
  assert.equal(app.calls.length, 2)
  assert.equal(app.calls[0].json.actions.length, 50)
  const missing = host(() => reply({ responseContext: {} }))
  await login(missing)
  await assert.rejects(add(missing), code('write-failed'))
})

test('lyrics preserve plain text, never fabricate timing or instrumental status', async () => {
  const lyric = { tabRenderer: { endpoint: { browseEndpoint: { browseId: 'LYRICS',
    browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_TRACK_LYRICS' } }
  } } } }
  const app = host(c => reply(c.path === 'next' ? { contents: [lyric] } :
    { contents: { musicDescriptionShelfRenderer: { description: { simpleText: 'one\ntwo' } } } }))
  await login(app)
  const result = await app.caps['lyrics@1'].getLyrics(song)
  assert.equal(result.lrc, 'one\ntwo')
  assert.equal(app.calls.at(-1).headers.Cookie, undefined)
  const absent = host(() => reply({ contents: { tabRenderer: {} } }))
  assert.equal(Object.keys(await absent.caps['lyrics@1'].getLyrics(song)).length, 0)
})

const audio = (bitrate, extra = {}) => ({ url: 'https://a.googlevideo.com/videoplayback?id=test',
  bitrate, mimeType: 'audio/mp4; codecs="mp4a.40.2"', ...extra })
const player = (formats, extra = {}) => ({ videoDetails: { videoId: song.id }, playabilityStatus: {
  status: 'OK', audioOnlyPlayability: { audioOnlyPlayabilityRenderer: { audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED' } }
},
  streamingData: { adaptiveFormats: formats }, ...extra })
const source = app => app.caps['playback.audio@1'].getAudioSource(song, 'higher')

test('serve only direct authorized audio with actual quality and codec support', async () => {
  const formats = [audio(65000), audio(130000), audio(256000), audio(158000, { mimeType: 'audio/webm; codecs="opus"' })]
  const app = host(() => reply(player(formats)))
  assert.equal((await source(app)).bitrate, 130000)
  assert.equal((await app.caps['playback.audio@1'].getAudioSource(song, 'hires')).quality, 'exhigh')
  assert.equal((await app.caps['playback.audio@1'].qualityOptions(song)).length, 3)
  assert.equal((await source(host(c => c.path === '/videoplayback' ? prefix('opus') : reply(player(formats)), { platform: 'android' }))).format, 'opus')
  for (const extra of [{ signatureCipher: 'encrypted' }, { drmFamilies: ['test'] },
    { url: 'https://a.googlevideo.com.example.com/videoplayback?x=9' },
    { url: 'https://a.googlevideo.com/videoplayback?expire=10' }, { url: 'http://a.googlevideo.com/videoplayback?x=9' }]) {
    await assert.rejects(source(host(() => reply(player([audio(128000, extra)])))), code('no-stream'))
  }
  await assert.rejects(source(host(() => reply(player(formats, { adSlots: [{}] })))), code('no-stream'))
})

test('do not fall back to a different player identity on access restrictions', async () => {
  for (const [status, reason, error] of [['LOGIN_REQUIRED', '', 'auth-required'],
    ['UNPLAYABLE', 'YouTube Premium', 'membership-required'], ['UNPLAYABLE', 'country', 'region-blocked']]) {
    const app = host(() => reply({ playabilityStatus: { status, reason } }))
    await assert.rejects(source(app), code(error))
    assert.equal(app.calls.length, 1)
  }
})

test('HTTP 200 carrying an anonymous response does not replace a signed-in library', async () => {
  const app = host(() => reply({ responseContext: { serviceTrackingParams: [
    { service: 'GFEEDBACK', params: [{ key: 'logged_in', value: '0' }] }
  ] }, contents: { gridRenderer: { items: [] } } }))
  await login(app)
  await assert.rejects(app.caps['library@1'].getUserPlaylists(), code('auth-required'))
  assert.equal(await app.caps['auth@1'].validate(a), 'invalid')
})

test('missing write acknowledgement and malformed watch tabs fail closed', async () => {
  const app = host(() => reply({ responseContext: {} }))
  await login(app)
  await assert.rejects(app.caps['mutations@1'].likeSong(song, true), code('write-failed'))
  await assert.rejects(app.caps['lyrics@1'].getLyrics(song), code('invalid-response'))
})

test('artist preview avoids unnecessary discography paging', async () => {
  const card = { musicTwoRowItemRenderer: { title: 'Album', navigationEndpoint: { browseEndpoint: { browseId: 'MPREa' } } } }
  const app = host(() => reply({ contents: { musicCarouselShelfRenderer: {
    contents: [card], header: { browseEndpoint: { browseId: 'MPADUC1' } }
  } } }))
  const result = await app.caps['catalog@1'].getArtistAlbums({ id: 'UC1' }, 1, 0)
  assert.equal(result.items[0].id, 'MPREa')
  assert.equal(result.hasMore, true)
  assert.equal(app.calls.length, 1)
})

test('platform matching retains artist, album and duration from alternate song layouts, then fails over as no-stream', async () => {
  const flex = text => ({ musicResponsiveListItemFlexColumnRenderer: { text } })
  const fixed = text => ({ musicResponsiveListItemFixedColumnRenderer: { text: { simpleText: text } } })
  const watchEndpoint = { videoId: song.id }
  const album = { browseId: 'album-id', browseEndpointContextSupportedConfigs: {
    browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ALBUM' }
  } }
  const results = { contents: { musicShelfRenderer: { contents: [
    { musicResponsiveListItemRenderer: {
      overlay: { musicItemThumbnailOverlayRenderer: { content: {
        musicPlayButtonRenderer: { playNavigationEndpoint: { watchEndpoint } }
      } } },
      flexColumns: [flex({ simpleText: 'Track' }), flex({ simpleText: 'Artist' }),
        flex({ runs: [{ text: 'Release', navigationEndpoint: { browseEndpoint: album } }] })],
      fixedColumns: [fixed('1,200 plays'), fixed('3:08')]
    } },
    { playlistPanelVideoRenderer: {
      videoId: 'abcdefghij2', title: 'Track 2', lengthSeconds: '221',
      longBylineText: { runs: [{ text: 'Song' }, { text: ' • ' }, { text: 'Artist 2' }] }
    } },
    { playlistPanelVideoRenderer: {
      videoId: 'abcdefghij3', title: 'Track 3', lengthSeconds: 'invalid', shortBylineText: { simpleText: '12,345 views' }
    } }
  ] } } }
  const app = host(c => reply(c.path === 'search' ? results : player([audio(128000, { signatureCipher: 's=private&url=' + encodeURIComponent(audio(128000).url) })], { adSlots: [{}] })))
  const capability = app.caps['playback.audio@1']
  assert.ok(!capability.foreignSongs)
  const { items } = await search(app)
  assert.equal(items[0].id, song.id)
  assert.equal(items[0].artists, 'Artist')
  assert.equal(items[0].album.name, 'Release')
  assert.equal(items[0].durationMs, 188000)
  assert.equal(items[1].artists, 'Artist 2')
  assert.equal(items[1].durationMs, 221000)
  assert.equal(items[2].artists, '')
  assert.equal(items[2].durationMs, undefined)
  await assert.rejects(capability.getAudioSource(items[0], 'higher'), e => e.code === 'no-stream' && e.details.code === 923)
  assert.equal(app.calls[1].json.videoId, song.id)
  assert.equal(app.calls.length, 2)
})
