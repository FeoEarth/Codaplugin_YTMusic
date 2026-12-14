import type { Capabilities, Playlist, Song } from '../sdk/coda'
import type { Client } from './client'
import { playlistTracks } from './catalog'
import { explore } from './explore'
import { listId, parseItems } from './items'
import { page, shelf, token } from './pages'
import { first, str, unique } from './tree'
import { radio } from './watch'

async function home(api: Client, need: 'songs' | 'playlists' | 'both', fresh = false) {
  const body = { browseId: 'FEmusic_home' }
  const options = { fresh, cache: 'home' as const, deadline: Date.now() + 15_000 }
  const data = await api.read('browse', body, options)
  const root = first(data.contents, 'sectionListRenderer')
  if (!root) return api.fail('invalid-response', { code: 841 })
  const { songs, playlists } = parseItems(root)
  const cursor = token(root)
  // Playlist-only guest feeds can supply both blocks from a single real
  // playlist. Do not fetch a continuation and that playlist speculatively.
  if (cursor && !playlists.length && (need !== 'songs' || !songs.length)) {
    const more = await api.read('browse', body, { cursor, ...options })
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
  if (need !== 'playlists' && !songs.length && collections.length) {
    const featured = collections.find(p => p.type !== 'radio' && (p.id !== 'LM' || api.user))
    if (featured) {
      // The home preview needs only the first shelf, never a playlist crawl.
      const params = str(featured.data?.params)
      const preview = await api.read('browse', { browseId: 'VL' + listId(featured.id), ...(params && { params }) },
        { cache: 'preview', deadline: options.deadline })
      const block = shelf(preview, true)
      if (!block) return api.fail('invalid-response', { code: 842 })
      songs.push(...parseItems(block).songs.slice(0, 12))
    } else if (collections[0].type === 'radio') {
      songs.push(...(await radio(api, undefined, collections[0].id)).slice(0, 12))
    }
  }
  if (!songs.length && !playlists.length) api.fail('invalid-response')
  return { songs: unique(songs), playlists: collections }
}

async function charts(api: Client) {
  const data = await api.read('browse', { browseId: 'FEmusic_charts' }, { cache: 'preview' })
  if (!data.contents) api.fail('invalid-response')
  return parseItems(data.contents)
}

export function discovery(api: Client): Capabilities {
  async function recommended(): Promise<Song[]> { return (await home(api, 'songs')).songs }
  const listing = async (offset: number, limit: number) => page((await home(api, 'playlists')).playlists, offset, limit)
  const sections = explore(api, listing)
  async function collections(limit: number): Promise<Playlist[]> { return (await listing(0, limit)).items }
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
        const result = await home(api, 'both', refresh)
        return { playlists: result.playlists, trending: result.songs }
      }
    },
    'explore@1': sections['explore@1'],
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
      ...sections['coda.browse@1']
    }
  }
}
