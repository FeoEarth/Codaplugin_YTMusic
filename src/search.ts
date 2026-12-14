import type { Capabilities } from '../sdk/coda'
import type { Client } from './client'
import { type Collection, parseItems, videoId } from './items'
import { collect, page, shelf, token } from './pages'
import { findAll, first, label, str } from './tree'

const filters = {
  songs: 'EgWKAQIIAWoMEA4QChADEAQQCRAF',
  albums: 'EgWKAQIYAWoMEA4QChADEAQQCRAF',
  artists: 'EgWKAQIgAWoMEA4QChADEAQQCRAF',
  playlists: 'Eg-KAQwIABAAGAAgACgBMABqChAEEAMQCRAFEAo%3D'
}

export function search(api: Client): Capabilities {
  function query<K extends keyof Collection>(kind: K) {
    return async (keyword: string, limit: number, offset: number) => {
      type Item = Collection[K][number]
      if (!keyword.trim() || limit <= 0) return page<Item>([], 0, 0)
      const deadline = Date.now() + 15_000
      const initial = await api.read('search', { query: keyword.trim(), params: filters[kind] }, { deadline })
      const { items, more } = await collect<Item>(api, 'search', initial, data => {
        const block = shelf(data)
        if (!block && !first(data, 'messageRenderer', 'musicNoResultsRenderer', 'didYouMeanRenderer',
          'showingResultsForRenderer', 'itemSectionRenderer')) api.fail('invalid-response')
        const values = parseItems(block)[kind] as Item[]
        if (block && !values.length && first(block, 'musicResponsiveListItemRenderer')) api.fail('invalid-response')
        return { values, next: block ? token(block) : '' }
      }, offset + limit, x => x.id, undefined, deadline)
      return page(items, offset, limit, more)
    }
  }
  return {
    'search@1': {
      searchSongs: query('songs'), searchAlbums: query('albums'),
      searchArtists: query('artists'), searchPlaylists: query('playlists'),
      async suggestions(keyword, limit) {
        if (!keyword.trim() || limit <= 0) return []
        const d = await api.read('music/get_search_suggestions', { input: keyword.trim() }, { deadline: Date.now() + 7500 })
        if (!Array.isArray(d.contents)) api.fail('invalid-response')
        const values = findAll(d.contents, 'searchSuggestionRenderer', 'historySuggestionRenderer')
          .map(r => str(r.navigationEndpoint?.searchEndpoint?.query) || label(r.suggestion)).filter(Boolean)
        return Array.from(new Set(values)).slice(0, limit)
      }
    },
    'songs@1': {
      async getSongs(songs) {
        const ids = Array.from(new Set(songs.map(s => videoId(s.id)).filter(Boolean)))
        const found = []
        for (let i = 0; i < ids.length; i += 50) {
          const videoIds = ids.slice(i, i + 50)
          const result = await api.read('music/get_queue', { videoIds })
          if (!Array.isArray(result.queueDatas)) api.fail('invalid-response')
          found.push(...parseItems(result.queueDatas).songs.filter(s => videoIds.includes(s.id)))
        }
        return found
      }
    }
  }
}
