import test from 'node:test'
import assert from 'node:assert/strict'
import { host, reply } from './host.mjs'

const albums = 'FEmusic_liked_albums', subscriptions = 'FEmusic_library_corpus_artists'
const context = { mainAppWebResponseContext: { loggedOut: false } }
const signed = contents => ({ responseContext: context, contents })
const section = (...contents) => ({ sectionListRenderer: { contents } })
const group = (...contents) => ({ itemSectionRenderer: { contents } })
const grid = (...items) => ({ gridRenderer: { items } })
const shelf = (...contents) => ({ musicShelfRenderer: { contents } })
const tab = (content, selected, id) => ({ tabRenderer: { content, selected, endpoint: id && browse(id) } })
const tabs = (...tabs) => signed({ singleColumnBrowseResultsRenderer: { tabs } })
const msg = text => ({ messageRenderer: { text: { runs: [{ text }] } } })
const browse = (browseId, pageType) => ({ browseEndpoint: { browseId,
  browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType } } } })
const album = id => ({ musicTwoRowItemRenderer: {
  navigationEndpoint: { watchPlaylistEndpoint: { playlistId: 'private-list' } },
  title: { runs: [{ text: 'Album', navigationEndpoint: browse(id, 'MUSIC_PAGE_TYPE_ALBUM') }] },
  subtitle: { runs: [{ text: 'Artist', navigationEndpoint: browse('UCabc') }] }
} })
const artist = id => ({ musicResponsiveListItemRenderer: {
  navigationEndpoint: browse(id, 'MUSIC_PAGE_TYPE_USER_CHANNEL'),
  flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { simpleText: 'Channel' } } }]
} })
const ctoken = token => [{ nextContinuationData: { continuation: token } }]
const bodyToken = token => ({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } })
const auth = { userid: '@private-user', api: 'private-api', sid: 'private-sid', authUser: '1' }

async function library(...pages) {
  const app = host(() => reply(pages.shift()))
  await app.caps['auth@1'].restoreSession(auth)
  const cap = app.caps['library@1']
  return { ...app, albums: cap.getUserAlbums, artists: cap.getFollowedArtists }
}
function safe(app, e) {
  assert.doesNotMatch(JSON.stringify([app.logs, e?.message, e?.details]), /private-|https?:|SAPISID|Cookie|@|Authorization/i)
}
const ids = items => Array.from(items, x => x.id)

test('empty signed libraries recognize typed arrays and localized notices without importing recommendations', async () => {
  const recommendations = { musicCarouselShelfRenderer: { contents: [album('MPREother'), artist('UCother')] } }
  for (const data of [
    signed(section()), signed(section(group())), { contents: grid() }, { contents: shelf() },
    tabs(tab(section(group(msg('You haven’t saved any albums yet.')), recommendations), true)),
    signed(section({ musicNotifierShelfRenderer: { title: '你还没有关注任何歌手' } })),
    signed(group({ musicMessageRenderer: { text: '您尚未將專輯加入音樂庫' } })),
    signed(section(group(msg('Artists you subscribe to will appear here')))),
    signed(section({ musicNoResultsRenderer: {} }, recommendations))
  ]) {
    const app = await library(data, data)
    assert.equal((await app.albums()).length, 0)
    assert.equal((await app.artists()).length, 0)
    assert.deepEqual(app.calls.map(c => c.json.browseId), [albums, subscriptions])
    safe(app)
  }
})

test('selected and endpoint tabs, album title endpoints, subscriptions, uploads and mixed shelves stay distinct', async () => {
  const wrong = section(grid(album('MPREwrong'), artist('UCwrong')))
  const forAlbums = section(group(grid(album('MPRE1'))), grid(album('MPRE2'), album('MPRE1')))
  const forArtists = section(group(shelf(artist('UC1'))), { musicCarouselShelfRenderer: { contents: [artist('UCother')] } })
  for (const page of [tabs(tab(wrong, false), tab(forAlbums, true)),
    tabs(tab(undefined), tab(wrong, false), tab(forAlbums, true, albums)), tabs(tab(undefined), tab(forAlbums)),
    signed({ twoColumnBrowseResultsRenderer: { secondaryContents: forAlbums } })]) {
    const app = await library(page, tabs(tab(wrong, false), tab(forArtists, true, subscriptions)))
    const results = await app.albums()
    assert.deepEqual(ids(results), ['MPRE1', 'MPRE2'])
    assert.equal(results[0].artists[0].name, 'Artist')
    assert.deepEqual(ids(await app.artists()), ['UC1'])
    assert.equal(app.calls.length, 2)
    for (const c of app.calls) {
      assert.equal(c.headers['X-Goog-AuthUser'], '1')
      assert.equal(new URL(c.url).hostname, 'music.youtube.com')
      assert.equal(c.json.context.client.clientName, 'WEB_REMIX')
    }
    safe(app)
  }
})

test('whole-library reads handle legacy and modern cursor forms with deduplication across sections', async () => {
  const albumsApp = await library(signed(section(group({ gridRenderer: {
    items: [album('MPREa')], continuations: ctoken('next+one')
  } }))), { continuationContents: { gridContinuation: { items: [album('MPREa'), album('MPREb')] } } })
  assert.deepEqual(ids(await albumsApp.albums()), ['MPREa', 'MPREb'])
  assert.equal(albumsApp.calls[1].json.browseId, albums)
  assert.equal(new URL(albumsApp.calls[1].url).searchParams.get('ctoken'), 'next+one')
  const channels = await library(signed(section(shelf(artist('UC1')), bodyToken('next-A'))),
    { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [
      artist('UC1'), artist('UC2'), bodyToken('next-B')
    ] } }] }, { continuationContents: { sectionListContinuation: { contents: [shelf(artist('UC3'))] } } })
  assert.deepEqual(ids(await channels.artists()), ['UC1', 'UC2', 'UC3'])
  assert.deepEqual(channels.calls.slice(1).map(c => c.json.continuation), ['next-A', 'next-B'])
  assert.ok(channels.calls.slice(1).every(c => !c.json.browseId && !c.url.includes('ctoken=')))
})

test('guest prompts, malformed cards, missing signals, unknown states and ambiguous pages never look empty', async () => {
  const signIn = msg('No albums')
  signIn.messageRenderer.button = { buttonRenderer: { navigationEndpoint: { signInEndpoint: {} } } }
  for (const [data, code, kind = 'invalid-response'] of [
    [signed(section(group(signIn))), 946, 'auth-required'],
    [signed(section(group(msg('private-message')))), 943],
    [signed(section(group(msg('没有权限查看音乐库')))), 943],
    [signed(section(group(msg('Your library is unavailable. Try again.')))), 943],
    [{ contents: section(group(msg('No artists'))) }, 947],
    [signed(section({ unexpectedRenderer: { contents: [album('MPRE1')] } })), 940],
    [signed(grid({ musicTwoRowItemRenderer: { title: 'private-missing' } })), 944],
    [signed({ gridRenderer: { items: {} } }), 942],
    [tabs(tab(section(grid())), tab(section(shelf()))), 941],
    [signed(section(grid(bodyToken('one')), shelf(bodyToken('two')))), 945, 'pagination'],
    [signed(section(grid(bodyToken('one'), bodyToken('two')))), 945, 'pagination']
  ]) {
    const app = await library(data, data)
    for (const run of [app.artists, app.albums]) {
      await assert.rejects(run(), e => {
        assert.equal(e.code, kind)
        assert.equal(e.details.code, code)
        safe(app, e)
        return true
      })
    }
  }
  const guest = await library({ ...signed(grid()), responseContext: { mainAppWebResponseContext: { loggedOut: true } } })
  await assert.rejects(guest.albums(), e => e.code === 'auth-required')
  const loop = signed(section(shelf(artist('UC1'), bodyToken('loop'))))
  await assert.rejects((await library(loop, loop)).artists(), e => e.code === 'pagination')
})
