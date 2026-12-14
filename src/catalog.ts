import type { Album, Artist, Capabilities, Playlist, Song } from '../sdk/coda'
import type { Client } from './client'
import { credits, listId, parseItems } from './items'
import { collect, page, shelf, token } from './pages'
import { type Raw, cover, findAll, first, label, rows, str, unique } from './tree'
import { radio, similar } from './watch'

function header(data: Raw) {
  return first(data, 'musicResponsiveHeaderRenderer', 'musicDetailHeaderRenderer',
    'musicImmersiveHeaderRenderer', 'musicVisualHeaderRenderer', 'musicHeaderRenderer') ?? {}
}

function description(h: Raw) {
  return label(h.description?.musicDescriptionShelfRenderer?.description || h.description) || undefined
}

export async function tracks(api: Client, data: Raw, target = Infinity) {
  return collect<Song>(api, 'browse', data, d => {
    const block = shelf(d, true)
    if (!block) {
      if (d === data && first(d, 'musicEditablePlaylistDetailHeaderRenderer') &&
        first(d, 'messageRenderer', 'musicMessageRenderer')) return { values: [], next: '' }
      return api.fail('invalid-response')
    }
    const values = parseItems(block).songs
    if (!values.length && first(block, 'musicResponsiveListItemRenderer')) api.fail('invalid-response')
    return { values, next: token(block) }
  }, target)
}

export async function playlistTracks(api: Client, p: Playlist, target = Infinity, fresh = false) {
  const id = listId(p.id)
  if (p.type === 'radio') return { playlist: p, songs: await radio(api, undefined, id) }
  if (id === 'LM') api.requireUser()
  const data = await api.browse('VL' + id, str(p.data?.params), fresh)
  const h = header(data)
  const { items: songs, more } = await tracks(api, data, target)
  const isOwned = !!first(data, 'musicEditablePlaylistDetailHeaderRenderer', 'musicPlaylistEditHeaderRenderer')
  const isLiked = id === 'LM'
  const button = first(h.buttons, 'likeButtonRenderer')
  const isSubscribed = button?.likeStatus ? button.likeStatus === 'LIKE' : p.isSubscribed
  return {
    playlist: { ...p, id, title: label(h.title) || p.title, coverUrl: cover(h) || p.coverUrl,
      description: description(h), creatorName: label(h.facepile?.avatarStackViewModel?.text) || p.creatorName,
      trackCount: more ? p.trackCount : songs.length, isOwned, isSubscribed, isLiked },
    songs, isOwned, isSubscribed, isLiked
  }
}

export function albumPlaylist(data: Raw) {
  const h = header(data)
  return str(first(h.buttons, 'watchPlaylistEndpoint', 'watchEndpoint')?.playlistId ||
    first(h.menu, 'watchPlaylistEndpoint', 'watchEndpoint')?.playlistId)
}

async function albumDetail(api: Client, album: Album) {
  const data = await api.browse(album.id)
  const h = header(data)
  const artists = credits(rows(h.straplineTextOne?.runs || h.subtitle?.runs))
  const title = label(h.title) || album.title
  const coverUrl = cover(h) || album.coverUrl
  const { items } = await tracks(api, data)
  const songs = items.map(s => ({ ...s, artists: s.artists || (artists.length ? artists : album.artists || ''),
    album: { id: album.id, name: title }, coverUrl: s.coverUrl || coverUrl }))
  return { album: { ...album, title, artists: artists.length ? artists : album.artists,
    coverUrl, description: description(h), trackCount: songs.length }, songs }
}

async function artistPage(api: Client, artist: Artist) {
  const data = await api.browse(artist.id)
  if (!data.contents) api.fail('invalid-response')
  const h = header(data)
  const top = first(data.contents, 'musicShelfRenderer')
  const songs = parseItems(top).songs
  return { data, top, songs, artist: { ...artist, name: label(h.title) || artist.name,
    coverUrl: cover(h) || artist.coverUrl, description: description(h) } }
}

export function catalog(api: Client): NonNullable<Capabilities['catalog@1']> {
  return {
    getPlaylistDetail: p => playlistTracks(api, p),
    getAlbumDetail: album => albumDetail(api, album),
    async getArtistDetail(artist) {
      const item = await artistPage(api, artist)
      return { artist: item.artist, songs: item.songs }
    },
    async getArtistTracks(artist, limit, offset) {
      const { top, songs } = await artistPage(api, artist)
      const ep = top?.bottomEndpoint?.browseEndpoint ?? first(top?.title, 'browseEndpoint')
      if (!ep?.browseId) return page(songs, offset, limit)
      const data = await api.browse(ep.browseId, ep.params)
      const { items, more } = await tracks(api, data, offset + limit)
      return page(items, offset, limit, more)
    },
    async getArtistAlbums(artist, limit, offset) {
      const { data } = await artistPage(api, artist)
      const albums: Album[] = []
      let more = false
      for (const block of findAll(data.contents, 'musicCarouselShelfRenderer', 'gridRenderer')) {
        const sample = parseItems(block).albums
        if (!sample.length) continue
        const ep = first(block.header, 'browseEndpoint')
        if (!ep?.browseId || !/^MPAD/.test(ep.browseId)) albums.push(...sample)
        else {
          // Some regions return a message instead of a grid on expansion.
          // Only expand if the original shelf cannot fill the requested page.
          const preview = unique([...albums, ...sample])
          if (preview.length >= offset + limit) return page(preview, offset, limit, true)
          const full = await api.browse(ep.browseId, ep.params)
          const result = await collect(api, 'browse', full, d => {
            const g = shelf(d)
            if (!g) return api.fail('invalid-response')
            return { values: parseItems(g).albums, next: token(g) }
          }, offset + limit, a => a.id)
          more = result.more
          albums.push(...result.items)
          if (more) break
        }
      }
      return page(unique(albums), offset, limit, more)
    },
    async getSimilarArtists(artist) {
      const { data } = await artistPage(api, artist)
      return unique(parseItems(data.contents).artists).filter(a => a.id !== artist.id)
    },
    getSimilarSongs: (song, limit) => similar(api, song, limit)
  }
}
