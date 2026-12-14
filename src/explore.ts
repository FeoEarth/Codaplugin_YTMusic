import type { Capabilities, Page, Playlist } from '../sdk/coda'
import type { Client } from './client'
import { parseItems } from './items'
import { collect, page, shelf, token } from './pages'
import { type Raw, errorCode, findAll, first, label, str, unique } from './tree'

type Endpoint = { browseId: string, params?: string }
type Category = { id: string, title: string, endpoint: Endpoint }

async function directory(api: Client, refresh = false): Promise<Category[]> {
  const data = await api.read('browse', { browseId: 'FEmusic_moods_and_genres' },
    { fresh: refresh, cache: 'directory' })
  const categories: Category[] = []
  for (const item of findAll(data.contents, 'musicNavigationButtonRenderer')) {
    const ep = [item.clickCommand?.browseEndpoint, item.navigationEndpoint?.browseEndpoint]
      .find(candidate => str(candidate?.browseId))
    const title = label(item.buttonText)
    const browseId = str(ep?.browseId), params = str(ep?.params)
    if (!title || !browseId || browseId.length > 256 || params.length > 4096) continue
    // An opaque shelf ID is only a lookup key, never an arbitrary browse request.
    // Preserve the server's parameter string verbatim (including % escapes).
    const id = 'ytm:' + encodeURIComponent(browseId) + ':' + encodeURIComponent(params)
    categories.push({ id, title, endpoint: params ? { browseId, params } : { browseId } })
  }
  if (!categories.length) api.fail('invalid-response', { code: 831 })
  return unique(categories)
}

function lookup(rows: Category[], id: string) {
  const exact = rows.find(item => item.id === id)
  if (exact) return exact
  // 1.2.1 persisted just params. Hosts may pass a display name instead.
  const legacy = rows.filter(item => item.endpoint.params === id)
  const matches = legacy.length ? legacy : rows.filter(item => item.title.toLowerCase() === id.toLowerCase())
  if (matches.length === 1) return matches[0]
}

function playlistPage(api: Client, data: Raw) {
  const root = data.contents ? first(data.contents, 'sectionListRenderer') ?? data.contents : shelf(data)
  if (!root || !Object.keys(root).length) return api.fail('invalid-response', { code: 833 })
  let cursor = root
  if (!token(root)) {
    // A category can wrap a single paged grid. Never follow a carousel's
    // "more" link as if it were a cursor for the whole category.
    const grids = findAll(root, 'gridRenderer', 'musicPlaylistShelfRenderer', 'musicShelfRenderer')
    if (grids.length === 1) cursor = grids[0]
  }
  return { values: parseItems(root).playlists, next: token(cursor), bodyToken: !cursor.continuations?.length }
}

async function category(api: Client, key: string, offset: number, limit: number) {
  const deadline = Date.now() + 15_000
  let selected = lookup(await directory(api), key)
  if (!selected) return api.fail('unsupported', { code: 832 })
  let data
  try { data = await api.read('browse', selected.endpoint, { deadline }) }
  catch (error) {
    const status = (error as Raw)?.details?.status
    if (errorCode(error) !== 'not-found' || (status !== 404 && status !== 410)) throw error
    // One read-only refresh can repair a rotated endpoint, never retry the
    // same failed request or guess a category from an untrusted string.
    const refreshed = lookup(await directory(api, true), selected.title)
    if (!refreshed || refreshed.id === selected.id) return api.fail('not-found', { code: 834, status })
    selected = refreshed
    data = await api.read('browse', selected.endpoint, { deadline })
  }
  const { items, more } = await collect<Playlist>(api, 'browse', data, d => playlistPage(api, d),
    offset + limit, p => p.id, selected.endpoint, deadline)
  return page(items, offset, limit, more)
}

export function explore(api: Client, recommended: (offset: number, limit: number) => Promise<Page<Playlist>>): Capabilities {
  const fallback = { id: 'recommended', title: api.text('collections'), tier: 'recommended' as const }
  function section(id: string, offset: number, limit: number) {
    const key = str(id)
    // Android can request its startup shelf before getShelves returns.
    if (!key || /^(recommended|all|推荐歌单|全部|热门歌单)$/i.test(key) || key === fallback.title) {
      return recommended(offset, limit)
    }
    return category(api, key, offset, limit)
  }
  return {
    'explore@1': {
      shelves: [fallback],
      async getShelves() {
        return (await directory(api)).map(({ id, title }) => ({ id, title, tier: 'styles' as const }))
      },
      getSectionItems: section
    },
    'coda.browse@1': {
      getCategoryPlaylists: (name, _order, limit, offset) => section(name, offset, limit)
    }
  }
}
