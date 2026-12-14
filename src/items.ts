import type { Album, Artist, ArtistCredit, Playlist, Song } from '../sdk/coda'
import { type Raw, cover, findAll, first, label, positive, rows, str } from './tree'

export const listId = (id: string) => id.replace(/^VL/, '')
export const videoId = (x: unknown) => /^[A-Za-z0-9_-]{11}$/.test(str(x)) ? str(x) : ''
export const pageType = (ep: any): string =>
  str(ep?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType)

function duration(value: string) {
  value = value.replace(/[\u200e\u200f\u2066-\u2069]/g, '').replace(/：/g, ':').trim()
  if (!/^\d{1,3}:[0-5]\d(?::[0-5]\d)?$/.test(value)) return undefined
  return value.split(':').reduce((total, n) => total * 60 + Number(n), 0) * 1000
}

// Coda scores platform matches by title, credits and duration. Read only
// explicit duration fields and artist/byline columns, never view counters.
function songDuration(row: Raw, info: Raw[]) {
  const fixed = rows(row.fixedColumns).map(c => c.musicResponsiveListItemFixedColumnRenderer?.text)
  for (const field of [row.lengthText, ...fixed, ...info]) {
    const ms = duration(label(field).split(/\s+[•·]\s+/).pop()!) ||
      rows(field?.runs).map(run => run.navigationEndpoint ? undefined : duration(str(run.text))).find(Boolean)
    if (ms) return ms
  }
  const seconds = row.lengthSeconds
  if (typeof seconds === 'number' || /^\d+$/.test(str(seconds))) return positive(Number(seconds) * 1000)
}

function plainArtist(field: Raw | undefined) {
  if (!field) return ''
  const runs = rows(field.runs)
  for (const run of runs.length ? runs : [field]) {
    if (run.navigationEndpoint) return ''
    const parts = (str(run.text) || label(run)).split(/\s+•\s+/)
    for (const part of parts) {
      const text = part.trim()
      if (!text || duration(text) || /^[\s•·&,+/、]+$/.test(text)) continue
      if (/^(?:song|video|music video|歌曲|视频|影片|音樂影片|音乐视频|.+ (?:plays|views)|\d[\d.,]*[万萬億亿]?(?:次播放|次观看|次觀看))$/i.test(text)) continue
      return text
    }
  }
  return ''
}

export function credits(runs: Raw[]): ArtistCredit[] {
  const names: ArtistCredit[] = []
  const seen = new Set<string>()
  for (const run of runs) {
    const ep = run.navigationEndpoint?.browseEndpoint
    const name = str(run.text)
    if (name && (/^UC/.test(ep?.browseId) || /_ARTIST$/.test(pageType(ep)))) {
      const id = str(ep.browseId)
      const key = id || name
      if (seen.has(key)) continue
      seen.add(key)
      names.push({ name, id: id || undefined })
    }
  }
  return names
}

export type Collection = { songs: Song[], albums: Album[], artists: Artist[], playlists: Playlist[] }
const empty = (): Collection => ({ songs: [], albums: [], artists: [], playlists: [] })
const renderers = ['musicResponsiveListItemRenderer', 'musicTwoRowItemRenderer', 'playlistPanelVideoRenderer']

export function parseItems(root: unknown, library?: 'albums' | 'artists'): Collection {
  const result = empty()
  for (const r of findAll(root, ...renderers)) {
    const flex = rows(r.flexColumns).map(c => c.musicResponsiveListItemFlexColumnRenderer?.text)
    const heading = flex[0] ?? r.title
    const title = label(heading)
    if (!title) continue
    const endpoint = r.navigationEndpoint || heading?.runs?.[0]?.navigationEndpoint
    // An album tile's primary action can play its playlist. Its title
    // carries the catalog browse ID needed for album details and matching.
    const titleBrowse = rows(heading?.runs).map(run => run.navigationEndpoint?.browseEndpoint)
      .find(b => str(b?.browseId))
    const browse = library === 'albums' && titleBrowse ? titleBrowse : endpoint?.browseEndpoint ?? titleBrowse
    const id = str(browse?.browseId)
    const type = pageType(browse)
    const info = [...flex.slice(1), r.longBylineText, r.shortBylineText, r.subtitle].filter(Boolean)
    const runs = info.flatMap(c => rows(c.runs))
    const coverUrl = cover(r)
    const artists = credits(runs)
    const watch = endpoint?.watchEndpoint
    const list = endpoint?.watchPlaylistEndpoint
    const overlay = r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
    const vid = videoId(r.playlistItemData?.videoId || r.videoId || watch?.videoId ||
      heading?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
      (!id && !list && overlay?.playNavigationEndpoint?.watchEndpoint?.videoId))
    if (id && (type.endsWith('_ALBUM') || id.startsWith('MPRE'))) {
      result.albums.push({ id, title, artists, coverUrl })
    } else if (id && (type.endsWith('_ARTIST') || /^UC/.test(id) && (!type.includes('USER') || library === 'artists'))) {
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
      const rec = runs.find(x => {
        const album = x.navigationEndpoint?.browseEndpoint
        return str(x.text) && (str(album?.browseId).startsWith('MPRE') || pageType(album).endsWith('_ALBUM'))
      })
      const durationMs = songDuration(r, info)
      const set = str(r.playlistItemData?.playlistSetVideoId || r.playlistSetVideoId)
      result.songs.push({
        id: vid, title, coverUrl, durationMs, artists: artists.length ? artists : plainArtist(info[0]),
        album: rec ? { id: rec.navigationEndpoint.browseEndpoint.browseId, name: str(rec.text) } : undefined,
        // Explicit share links contain only the canonical, public video ID.
        data: { shareUrl: 'https://music.youtube.com/watch?v=' + vid, ...(set && { setVideoId: set }) }
      })
    }
  }
  return result
}
