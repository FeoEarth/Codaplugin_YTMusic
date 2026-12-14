import type { Capabilities, Playlist, Song } from '../sdk/coda'
import type { Client } from './client'
import { playlistTracks } from './catalog'
import { parseItems } from './items'
import { page, token } from './pages'
import { findAll, first, label, str, unique } from './tree'
import { radio } from './watch'

async function home(api: Client, fresh = false) {
  const body = { browseId: 'FEmusic_home' }
  const data = await api.read('browse', body, { fresh })
  const root = first(data.contents, 'sectionListRenderer')
  if (!root) return api.fail('invalid-response')
  const { songs, playlists } = parseItems(root)
  const cursor = token(root)
  if (cursor && (!songs.length || !playlists.length)) {
    const more = await api.read('browse', body, { cursor, fresh })
    const block = more.continuationContents?.sectionListContinuation
    if (block) {
      const extra = parseItems(block)
      songs.push(...extra.songs)
      playlists.push(...extra.playlists)
    }
  }
  const collections = unique(playlists)
  // Guest home is often entirely playlists. Use tracks from the first real
  // recommendation, keeping its metadata and never inventing a daily playlist.
  if (!songs.length && collections.length) {
    songs.push(...(await playlistTracks(api, collections[0], 12, fresh)).songs.slice(0, 12))
  }
  if (!songs.length && !playlists.length) api.fail('invalid-response')
  return { songs: unique(songs), playlists: collections }
}

async function categories(api: Client) {
  const data = await api.browse('FEmusic_moods_and_genres')
  const shelves = findAll(data.contents, 'musicNavigationButtonRenderer').map(item => {
    const ep = item.clickCommand?.browseEndpoint || item.navigationEndpoint?.browseEndpoint
    return { id: str(ep?.params), title: label(item.buttonText), tier: 'styles' as const }
  }).filter(s => s.id && s.title)
  if (!shelves.length) api.fail('invalid-response')
  return unique(shelves)
}

async function category(api: Client, id: string) {
  const data = await api.browse('FEmusic_moods_and_genres_category', id)
  if (!data.contents) api.fail('invalid-response')
  return unique(parseItems(data.contents).playlists)
}

async function charts(api: Client) {
  const data = await api.browse('FEmusic_charts')
  if (!data.contents) api.fail('invalid-response')
  return parseItems(data.contents)
}

export function discovery(api: Client): Capabilities {
  async function recommended(): Promise<Song[]> { return (await home(api)).songs }
  async function collections(limit: number): Promise<Playlist[]> { return (await home(api)).playlists.slice(0, limit) }
  return {
    'recommendations@1': {
      getRecommendedSongs: recommended,
      getRecommendedCollections: collections,
      async getPersonalFm() {
        const choices = await recommended()
        if (!choices.length) return api.fail('not-found')
        return radio(api, choices[Math.floor(Math.random() * choices.length)])
      },
      getIntelligenceList: song => radio(api, song)
    },
    'coda.home@1': {
      continuousMix: 'personalFM',
      blocks: [
        { slot: 'playlists', title: api.text('collections'), layout: 'playlists' },
        { slot: 'trending', title: api.text('picks'), layout: 'songs' }
      ],
      async getHomeFeed(refresh) {
        const result = await home(api, refresh)
        return { playlists: result.playlists, trending: result.songs }
      }
    },
    'explore@1': {
      getShelves: () => categories(api),
      async getSectionItems(id, offset, limit) {
        return page(await category(api, id), offset, limit)
      }
    },
    'coda.charts@1': {
      async getToplists() {
        return unique((await charts(api)).playlists).map(p => ({ ...p, type: 'chart' }))
      },
      async getToplistPreview(chart) {
        return (await playlistTracks(api, chart, 10)).songs.slice(0, 10)
      }
    },
    'coda.browse@1': {
      async getNewAlbums(limit, offset) {
        const data = await api.browse('FEmusic_new_releases_albums')
        if (!data.contents) api.fail('invalid-response')
        return page(unique(parseItems(data.contents).albums), offset, limit).items
      },
      async getTopArtists(limit) { return unique((await charts(api)).artists).slice(0, limit) },
      async getCategoryPlaylists(name, _order, limit, offset) {
        if (!name || /^(全部|all)$/i.test(name)) return page((await home(api)).playlists, offset, limit)
        const match = (await categories(api)).find(s => s.title.toLowerCase() === name.toLowerCase())
        if (!match) return api.fail('unsupported')
        return page(await category(api, match.id), offset, limit)
      }
    }
  }
}
