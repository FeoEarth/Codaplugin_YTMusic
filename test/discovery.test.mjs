import assert from 'node:assert/strict'
import { test } from 'node:test'
import { host, reply } from './host.mjs'

const track = (id = 'abcdefghijk') => ({ playlistPanelVideoRenderer: { videoId: id, title: 'Sample' } })
const results = id => ({ contents: { musicShelfRenderer: { contents: [track(id)] } } })
const search = app => app.caps['search@1'].searchSongs('repeat', 1, 0)
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const options = { platform: 'android' }

test('orphaned read cannot block an identical search or overwrite the next response when it arrives late', async () => {
  let finish, count = 0
  const app = host(() => ++count === 1 ? new Promise(resolve => { finish = resolve }) :
    reply(results('22222222222')), options)
  const orphan = search(app)
  const follower = search(app)
  const response = await Promise.race([follower, pause(1200).then(() => null)])
  assert.equal(response?.items[0].id, '22222222222')
  finish(reply({ ...results('11111111111'), responseContext: { visitorData: 'stale' } }))
  await orphan
  assert.equal((await search(app)).items[0].id, '22222222222')
  assert.equal(count, 2)
  await app.caps['search@1'].searchSongs('different', 1, 0)
  assert.equal(app.calls.at(-1).headers['X-Goog-Visitor-Id'], undefined)
})

test('native cancellation rejects only the owner and a follower has a fresh request and cache', async () => {
  let cancel
  const app = host(() => !cancel ? new Promise((_, reject) => { cancel = reject }) : reply(results()), options)
  const first = search(app), next = search(app)
  cancel({ code: 'cancelled', message: 'private' })
  await assert.rejects(first, e => e.code === 'cancelled')
  assert.equal((await next).items.length, 1)
  assert.equal((await search(app)).items.length, 1)
  assert.equal(app.calls.length, 2)
})

test('the local timeout bounds an unacknowledged native call and clears the cache marker', async () => {
  let lost = true
  const app = host(() => lost ? new Promise(() => {}) : reply(results()), {
    ...options, timer: (fn, ms) => setTimeout(fn, ms >= 7000 ? 5 : ms)
  })
  await assert.rejects(search(app), e => e.code === 'timeout' && e.details.code === 821)
  lost = false
  assert.equal((await search(app)).items.length, 1)
  assert.equal(app.calls.length, 2)
})

const moods = 'FEmusic_moods_and_genres'
const button = (title, browseId, params, key = 'clickCommand') => ({ musicNavigationButtonRenderer: {
  buttonText: { runs: [{ text: title }] }, [key]: { browseEndpoint: { browseId, params } }
} })
const directory = (...buttons) => ({ contents: { gridRenderer: { items: buttons } } })
const card = id => ({ musicTwoRowItemRenderer: { title: id, navigationEndpoint: { browseEndpoint: { browseId: 'VL' + id } } } })
const section = (...contents) => ({ contents: { sectionListRenderer: { contents } } })
const page = (...ids) => section({ gridRenderer: { items: ids.map(card) } })
const explore = app => app.caps['explore@1']
const feed = app => app.caps['coda.home@1']
const recommendations = app => app.caps['recommendations@1']
const ids = p => Array.from(p.items, i => i.id)

test('startup and localized host shelf names never become YouTube params, even before getShelves', async () => {
  const app = host(() => reply(page('A', 'B', 'C')), options)
  for (const id of ['推荐歌单', '全部', '热门歌单', 'recommended', 'all', explore(app).shelves[0].id]) {
    const result = await explore(app).getSectionItems(id, 1, 1)
    assert.deepEqual(ids(result), ['B'])
    assert.ok(result.hasMore)
  }
  assert.equal(app.calls.length, 1)
  assert.equal(app.calls[0].json.browseId, 'FEmusic_home')
  assert.equal(app.calls[0].json.params, undefined)
})

test('shelf ID binds the returned browseId and exact params, including no params and legacy lookups', async () => {
  const token = 'test%3D+/='
  const index = directory(button('Calm', 'FEnewCategory', token), button('Focus', 'FEnewOther', undefined, 'navigationEndpoint'),
    button('Broken', undefined, 'bad'))
  const app = host(({ json }) => reply(json.browseId === moods ? index : page(json.browseId)))
  const shelves = await explore(app).getShelves()
  assert.equal(shelves.length, 2)
  assert.deepEqual(ids(await explore(app).getSectionItems(shelves[0].id, 0, 2)), ['FEnewCategory'])
  assert.equal(app.calls.at(-1).json.params, token)
  assert.deepEqual(ids(await explore(app).getSectionItems(token, 0, 2)), ['FEnewCategory'])
  assert.deepEqual(ids(await app.caps['coda.browse@1'].getCategoryPlaylists('calm', 'hot', 2, 0)), ['FEnewCategory'])
  assert.deepEqual(ids(await explore(app).getSectionItems(shelves[1].id, 0, 2)), ['FEnewOther'])
  assert.equal(app.calls.at(-1).json.params, undefined)
  await assert.rejects(explore(app).getSectionItems('ytm:arbitrary:injected', 0, 2), e => e.details.code === 832)
  assert.equal(app.calls.length, 3)
})

test('a changed category endpoint can be refreshed once after 404, but an unchanged one is never replayed', async () => {
  for (const changed of [true, false]) {
    let refresh = false
    const app = host(({ json }) => {
      if (json.browseId === moods) {
        const index = directory(button('Calm', 'FEcategory', changed && refresh ? 'rotated' : 'old'))
        refresh = true
        return reply(index)
      }
      if (json.params === 'rotated') return reply(page('A'))
      return reply({}, 404)
    })
    const result = explore(app).getSectionItems('old', 0, 10)
    if (changed) assert.deepEqual(ids(await result), ['A'])
    else await assert.rejects(result, e => e.code === 'not-found' && e.details.code === 834)
    assert.equal(app.calls.filter(c => c.json.params === 'old').length, 1)
    assert.equal(app.calls.length, changed ? 4 : 3)
  }
})

test('category offsets use section/grid cursors with exact endpoint, stable deduplication and final totals', async () => {
  const index = directory(button('Calm', 'FEcategory', 'original'))
  const initial = section({ gridRenderer: { items: [card('A'), card('B')],
    continuations: [{ nextContinuationData: { continuation: 'next+page%3D' } }] } })
  const more = { continuationContents: { gridContinuation: { items: [card('B'), card('C'), card('D')] } } }
  const app = host(c => reply(c.json.browseId === moods ? index : c.url.includes('ctoken=') ? more : initial))
  const first = await explore(app).getSectionItems('original', 0, 2)
  assert.equal(first.hasMore, true)
  assert.equal(first.total, undefined)
  assert.equal(app.calls.length, 2)
  const second = await explore(app).getSectionItems('original', 2, 2)
  assert.deepEqual(ids(second), ['C', 'D'])
  assert.equal(second.hasMore, false)
  assert.equal(second.total, 4)
  const last = app.calls.at(-1)
  assert.equal(last.json.browseId, 'FEcategory')
  assert.equal(last.json.params, 'original')
  assert.match(last.url, /ctoken=next%2Bpage%3D&continuation=next%2Bpage%3D$/)
})

test('modern category continuations travel in the body, and a looping cursor fails closed', async () => {
  const tail = { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'more' } } } }
  const first = section(card('A'), tail)
  for (const loop of [false, true]) {
    const app = host(({ json }) => reply(json.browseId === moods ? directory(button('Calm', 'FEcategory', 'original'))
      : !json.continuation ? first : { onResponseReceivedActions: [{ appendContinuationItemsAction: {
        continuationItems: loop ? [card('B'), tail] : [card('B')]
      } }] }))
    const result = explore(app).getSectionItems('original', 0, 3)
    if (loop) await assert.rejects(result, e => e.code === 'pagination')
    else assert.deepEqual(ids(await result), ['A', 'B'])
    assert.equal(app.calls.at(-1).json.continuation, 'more')
    assert.equal(app.calls.length, 3)
  }
})

test('concurrent home, recommendation, refresh and explore reads use one page plus one bounded playlist preview', async () => {
  const home = page('A', 'B')
  home.contents.sectionListRenderer.continuations = [{ nextContinuationData: { continuation: 'unneeded' } }]
  const app = host(async ({ json }) => {
    await pause(130)
    if (json.browseId === 'FEmusic_home') return reply(home)
    return reply({ contents: { musicPlaylistShelfRenderer: { contents: [track()],
      continuations: [{ nextContinuationData: { continuation: 'unneeded' } }] } } })
  }, options)
  const [h, r, p, section] = await Promise.all([
    feed(app).getHomeFeed(true), recommendations(app).getRecommendedSongs(),
    recommendations(app).getRecommendedCollections(10), explore(app).getSectionItems('全部', 0, 10)
  ])
  assert.equal(h.trending[0].id, r[0].id)
  assert.equal(h.playlists.length, 2)
  assert.equal(p.length, 2)
  assert.equal(section.items.length, 2)
  await feed(app).getHomeFeed(true)
  assert.deepEqual(app.calls.map(c => c.json.browseId), ['FEmusic_home', 'VLA'])
  assert.ok(app.calls.every(c => !c.url.includes('ctoken') && !c.json.continuation))
})

test('playlist-only requests skip the track preview, mixed feeds need one request, caches are per account', async () => {
  const app = host(({ headers }) => reply(headers.Cookie ? section(track(), card('B')) : page('A')))
  assert.equal((await recommendations(app).getRecommendedCollections(1))[0].id, 'A')
  assert.equal(app.calls.length, 1)
  await app.caps['auth@1'].restoreSession({ api: 'private', sid: 'sample', userid: '@test' })
  assert.equal((await feed(app).getHomeFeed()).playlists[0].id, 'B')
  assert.equal(app.calls.length, 2)
})
