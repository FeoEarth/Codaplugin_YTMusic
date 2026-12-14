import type { Album, Artist, ArtistCredit, Playlist, Song } from '../sdk/coda'
import { type Raw, cover, findAll, first, label, rows, str } from './tree'

export const listId = (id: string) => id.replace(/^VL/, '')
export const videoId = (x: unknown) => /^[A-Za-z0-9_-]{11}$/.test(str(x)) ? str(x) : ''
export const pageType = (ep: any): string =>
  str(ep?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType)

function duration(value: string) {
  if (!/^\d{1,3}:[0-5]\d(?::[0-5]\d)?$/.test(value)) return undefined
  return value.split(':').reduce((total, n) => total * 60 + Number(n), 0) * 1000
}

export function credits(runs: Raw[]): ArtistCredit[] {
  const names: ArtistCredit[] = []
  for (const run of runs) {
    const ep = run.navigationEndpoint?.browseEndpoint
    const name = str(run.text)
    if (name && (/^UC/.test(ep?.browseId) || /_ARTIST$/.test(pageType(ep)))) {
      names.push({ name, id: str(ep.browseId) || undefined })
    }
  }
  return names
}

export type Collection = { songs: Song[], albums: Album[], artists: Artist[], playlists: Playlist[] }
const empty = (): Collection => ({ songs: [], albums: [], artists: [], playlists: [] })
const renderers = ['musicResponsiveListItemRenderer', 'musicTwoRowItemRenderer', 'playlistPanelVideoRenderer']

export function parseItems(root: unknown): Collection {
  const result = empty()
  for (const r of findAll(root, ...renderers)) {
    const flex = rows(r.flexColumns).map(c => c.musicResponsiveListItemFlexColumnRenderer?.text)
    const heading = flex[0] ?? r.title
    const title = label(heading)
    if (!title) continue
    const endpoint = r.navigationEndpoint || heading?.runs?.[0]?.navigationEndpoint
    const browse = endpoint?.browseEndpoint
    const id = str(browse?.browseId)
    const type = pageType(browse)
    const info = [...flex.slice(1), r.longBylineText || r.shortBylineText || r.subtitle].filter(Boolean)
    const runs = info.flatMap(c => rows(c.runs))
    const coverUrl = cover(r)
    const artists = credits(runs)
    const watch = endpoint?.watchEndpoint
    const list = endpoint?.watchPlaylistEndpoint
    const vid = videoId(r.playlistItemData?.videoId || r.videoId || watch?.videoId ||
      heading?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId)
    if (id && (type.endsWith('_ALBUM') || id.startsWith('MPRE'))) {
      result.albums.push({ id, title, artists, coverUrl })
    } else if (id && (type.endsWith('_ARTIST') || /^UC/.test(id) && !type.includes('USER'))) {
      result.artists.push({ id, name: title, coverUrl })
    } else if (id.startsWith('VL') || type.endsWith('_PLAYLIST') || list?.playlistId || (!vid && watch?.playlistId)) {
      const pid = listId(id || str(list?.playlistId || watch?.playlistId))
      if (!pid || pid === 'SE') continue
      const owned = findAll(r.menu, 'playlistEditorEndpoint').some(x => x.playlistId === pid) ||
        !!first(r.menu, 'playlistDeleteEndpoint', 'deletePlaylistEndpoint')
      const radio = !id && !!(list || watch)
      result.playlists.push({ id: pid, title, coverUrl, type: radio ? 'radio' : 'playlist',
        creatorName: artists[0]?.name, isLiked: pid === 'LM', isOwned: owned || undefined,
        data: browse?.params ? { params: str(browse.params) } : undefined })
    } else if (vid && !type.includes('PODCAST')) {
      const rec = runs.find(x => str(x.navigationEndpoint?.browseEndpoint?.browseId).startsWith('MPRE'))
      const fixed = r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text
      const durationMs = duration(label(fixed || r.lengthText)) || runs.map(run => duration(str(run.text))).find(Boolean)
      const set = str(r.playlistItemData?.playlistSetVideoId || r.playlistSetVideoId)
      const fallback = (flex.length ? flex[1] : info[0])?.runs?.[0]
      const plain = str(fallback?.text)
      const artist = !fallback?.navigationEndpoint && !duration(plain) &&
        !/^(song|video|歌曲|视频|音樂影片|.+ (?:plays|views))$/i.test(plain) ? plain : ''
      result.songs.push({
        id: vid, title, coverUrl, durationMs, artists: artists.length ? artists : artist,
        album: rec ? { id: rec.navigationEndpoint.browseEndpoint.browseId, name: str(rec.text) } : undefined,
        data: set ? { setVideoId: set } : undefined
      })
    }
  }
  return result
}
