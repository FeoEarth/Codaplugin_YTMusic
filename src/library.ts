import type { Capabilities, Playlist, Song } from '../sdk/coda'
import type { Client } from './client'
import { albumPlaylist, playlistTracks } from './catalog'
import { type Collection, listId, parseItems, videoId } from './items'
import { collect, shelf, token } from './pages'
import { errorCode, first, str } from './tree'

async function libraryItems<K extends keyof Collection>(api: Client, browseId: string, kind: K, limit = Infinity) {
  type Item = Collection[K][number]
  api.requireUser()
  const data = await api.browse(browseId)
  const result = await collect<Item>(api, 'browse', data, d => {
    const block = kind === 'songs' ? first(d, 'sectionListRenderer', 'sectionListContinuation') || shelf(d) : shelf(d)
    if (!block) {
      if (first(d, 'musicMessageRenderer', 'musicNotifierShelfRenderer')) return { values: [], next: '' }
      return api.fail('invalid-response')
    }
    return { values: parseItems(block)[kind] as Item[], next: token(block) }
  }, limit, kind === 'songs' ? undefined : item => item.id, { browseId })
  return result.items.slice(0, limit)
}

export function library(api: Client): NonNullable<Capabilities['library@1']> {
  return {
    likedSongsAlwaysAvailable: true,
    async getUserPlaylists() {
      const items = await libraryItems(api, 'FEmusic_liked_playlists', 'playlists')
      return items.map(p => ({ ...p, isOwned: !!p.isOwned || p.isLiked,
        ownerId: p.isOwned || p.isLiked ? api.user : undefined, isSubscribed: !p.isOwned && !p.isLiked }))
    },
    async getLikedSongs() {
      return (await playlistTracks(api, { id: 'LM', title: api.text('liked') })).songs
    },
    getUserAlbums: () => libraryItems(api, 'FEmusic_liked_albums', 'albums'),
    getFollowedArtists: () => libraryItems(api, 'FEmusic_library_corpus_artists', 'artists'),
    async getRecentSongs(limit) {
      const songs = await libraryItems(api, 'FEmusic_history', 'songs', limit)
      return songs.map(song => ({ song })) // The service groups by day without per-play timestamps.
    }
  }
}

function editableId(api: Client, p: Playlist) {
  api.requireUser()
  const id = listId(p.id)
  if (!id || id === 'LM' || p.isLiked || p.isOwned === false || p.ownerId && p.ownerId !== api.user) {
    return api.fail('forbidden')
  }
  return id
}

async function removalActions(api: Client, p: Playlist, songs: Song[]) {
  // setVideoId identifies an occurrence inside THIS playlist. Never reuse a
  // foreign occurrence or silently remove an arbitrary duplicate.
  const current = await playlistTracks(api, p, Infinity, true)
  const byVideo = new Map<string, string[]>()
  for (const s of current.songs) {
    const key = str(s.data?.setVideoId)
    if (key) byVideo.set(s.id, [...(byVideo.get(s.id) || []), key])
  }
  return songs.map(s => {
    const candidates = byVideo.get(s.id) || []
    const supplied = str(s.data?.setVideoId)
    const index = supplied ? candidates.indexOf(supplied) : candidates.length === 1 ? 0 : -1
    if (index < 0) return api.fail('playlist-changed')
    return { action: 'ACTION_REMOVE_VIDEO', removedVideoId: s.id, setVideoId: candidates.splice(index, 1)[0] }
  })
}

export function mutations(api: Client): NonNullable<Capabilities['mutations@1']> {
  async function rating(target: { videoId: string } | { playlistId: string }, liked: boolean) {
    api.requireUser()
    if (!Object.values(target)[0]) api.fail('not-found')
    await api.write(liked ? 'like/like' : 'like/removelike', { target })
  }
  return {
    likeSong: (song, liked) => rating({ videoId: videoId(song.id) }, liked),
    async createPlaylist(name, isPrivate) {
      const title = name.trim()
      if (!title) api.fail('invalid-name')
      const result = await api.write('playlist/create', {
        title, description: '', privacyStatus: isPrivate ? 'PRIVATE' : 'PUBLIC'
      })
      return { id: listId(result.playlistId), title, isOwned: true, ownerId: api.user, trackCount: 0 }
    },
    async deletePlaylist(p) {
      await api.write('playlist/delete', { playlistId: editableId(api, p) })
    },
    async renamePlaylist(p, name) {
      const playlistName = name.trim()
      if (!playlistName) api.fail('invalid-name')
      const result = await api.write('browse/edit_playlist', {
        playlistId: editableId(api, p), actions: [{ action: 'ACTION_SET_PLAYLIST_NAME', playlistName }]
      })
      return str(result.playlistName) || playlistName
    },
    async updatePlaylistTracks(p, songs, adding) {
      const playlistId = editableId(api, p)
      if (songs.some(s => !videoId(s.id))) api.fail('not-found')
      if (!songs.length) return
      const actions = adding
        ? songs.map(s => ({ action: 'ACTION_ADD_VIDEO', addedVideoId: s.id, dedupeOption: 'DEDUPE_OPTION_SKIP' }))
        : await removalActions(api, p, songs)
      for (let i = 0; i < actions.length; i += 50) {
        try {
          await api.write('browse/edit_playlist', { playlistId, actions: actions.slice(i, i + 50) })
        } catch (e) {
          if (!i || errorCode(e) === 'cancelled') throw e
          api.fail('partial-write')
        }
      }
    },
    subscribePlaylist: (p, subscribed) => rating({ playlistId: listId(p.id) }, subscribed),
    async subscribeAlbum(album, saved) {
      api.requireUser()
      const id = albumPlaylist(await api.browse(album.id))
      if (!id) api.fail('invalid-response')
      await rating({ playlistId: id }, saved)
    },
    async followArtist(artist, followed) {
      if (!artist.id.startsWith('UC')) api.fail('unsupported')
      await api.write(followed ? 'subscription/subscribe' : 'subscription/unsubscribe', { channelIds: [artist.id] })
    }
  }
}
