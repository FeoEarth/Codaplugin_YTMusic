import type { Capabilities, Song } from '../sdk/coda'
import type { Client } from './client'
import { type Collection, parseItems, videoId } from './items'
import type { OfficialPlayer } from './official'
import { collect, page, shelf, token } from './pages'
import { errorCode, findAll, first, label, str } from './tree'

const videos = 'EgWKAQIQAWoMEA4QChADEAQQCRAF'
const videoPrefix = /^(?:video|mv|视频|影片)[:：]\s*/i
const command = /^ytopen\d*$/i
const filters = {
  songs: 'EgWKAQIIAWoMEA4QChADEAQQCRAF',
  albums: 'EgWKAQIYAWoMEA4QChADEAQQCRAF',
  artists: 'EgWKAQIgAWoMEA4QChADEAQQCRAF',
  playlists: 'Eg-KAQwIABAAGAAgACgBMABqChAEEAMQCRAFEAo%3D'
}

// Resolve a pasted share link by its public id only. Never fetch the link or
// put its playlist, attribution or time parameters into search suggestions.
const serviceLink = /^https:\/\/(?:(?:(?:www|music|m)\.)?youtube\.com|youtu\.be)\//i
function linkId(input: string) {
  const short = input.match(/^https:\/\/youtu\.be\/([\w-]{11})(?:[?#]|$)/i)
  if (short) return short[1]
  if (!/^https:\/\/(?:(?:www|music|m)\.)?youtube\.com\/watch\?/i.test(input)) return ''
  const ids = input.split('#')[0].split('?')[1].split('&').filter(part => part.startsWith('v='))
  return ids.length === 1 ? videoId(ids[0].slice(2)) : ''
}

export function search(api: Client, official: OfficialPlayer): Capabilities {
  async function lookup(ids: string[], deadline?: number) {
    const found = []
    for (let i = 0; i < ids.length; i += 50) {
      const videoIds = ids.slice(i, i + 50)
      const result = await api.read('music/get_queue', { videoIds }, { deadline })
      if (!Array.isArray(result.queueDatas)) api.fail('invalid-response')
      found.push(...parseItems(result.queueDatas).songs.filter(s => videoIds.includes(s.id)))
    }
    return found
  }

  async function completeVideos(songs: Song[], deadline: number) {
    const missing = songs.filter(s => !s.durationMs || !s.artists.length).slice(0, 10)
    if (!missing.length || deadline - Date.now() < 400) return
    try {
      const details = await lookup(missing.map(s => s.id), Math.min(deadline, Date.now() + 1800))
      api.check()
      for (const song of missing) {
        const detail = details.find(d => d.id === song.id)
        if (!detail) continue
        if (!song.durationMs && detail.durationMs) song.durationMs = detail.durationMs
        if (!song.artists.length && detail.artists.length) song.artists = detail.artists
      }
    } catch (e) {
      api.check()
      if (!['network', 'timeout', 'not-found', 'invalid-response'].includes(errorCode(e))) throw e
      // Keep valid search rows unchanged if the optional queue lookup fails.
    }
  }

  function query<K extends keyof Collection>(kind: K) {
    return async (keyword: string, limit: number, offset: number) => {
      type Item = Collection[K][number]
      if (!keyword.trim() || limit <= 0) return page<Item>([], 0, 0)
      const term = keyword.trim()
      if (command.test(term)) {
        if (kind === 'songs' && offset === 0) await official.open(term.toLowerCase())
        return page<Item>([], 0, 0)
      }
      const video = videoPrefix.test(term)
      const text = term.replace(videoPrefix, '').trim()
      if (!text || command.test(text) || video && kind !== 'songs') return page<Item>([], 0, 0)
      if (serviceLink.test(text)) {
        const id = linkId(text)
        if (!id || offset !== 0 || kind !== 'songs') return page<Item>([], 0, 0)
        return page(await lookup([id]) as Item[], 0, limit)
      }
      const deadline = Date.now() + 15_000
      const load = (params: string) => api.read('search', { query: text, params }, { deadline })
      let videoResults = video
      let initial = await load(video ? videos : filters[kind])
      // Preserve song ranking, latency and cursor on normal hits. Only a
      // genuine, empty result can start a separate video result set.
      if (kind === 'songs' && !video && !shelf(initial) &&
          first(initial, 'musicNoResultsRenderer')) {
        videoResults = true
        initial = await load(videos)
      }
      const { items, more } = await collect<Item>(api, 'search', initial, data => {
        const block = shelf(data)
        if (!block && !first(data, 'messageRenderer', 'musicNoResultsRenderer', 'didYouMeanRenderer',
          'showingResultsForRenderer', 'itemSectionRenderer')) api.fail('invalid-response')
        const values = parseItems(block)[kind] as Item[]
        if (block && !values.length && first(block, 'musicResponsiveListItemRenderer')) api.fail('invalid-response')
        return { values, next: block ? token(block) : '' }
      }, offset + limit, x => x.id, undefined, deadline)
      const result = page(items, offset, limit, more)
      if (videoResults) await completeVideos(result.items as Song[], deadline)
      return result
    }
  }
  return {
    'search@1': {
      searchSongs: query('songs'), searchAlbums: query('albums'),
      searchArtists: query('artists'), searchPlaylists: query('playlists'),
      async suggestions(keyword, limit) {
        const input = keyword.trim().replace(videoPrefix, '').trim()
        if (!input || limit <= 0 || serviceLink.test(input)) return []
        if (command.test(input)) return videoPrefix.test(keyword.trim()) ? [] : official.complete(input.toLowerCase())
        const prefix = videoPrefix.test(keyword.trim()) ? 'video: ' : ''
        const d = await api.read('music/get_search_suggestions', { input }, { deadline: Date.now() + 7500 })
        if (!Array.isArray(d.contents)) api.fail('invalid-response')
        const values = findAll(d.contents, 'searchSuggestionRenderer', 'historySuggestionRenderer')
          .map(r => str(r.navigationEndpoint?.searchEndpoint?.query) || label(r.suggestion)).filter(Boolean)
        return Array.from(new Set(values)).slice(0, limit).map(value => prefix + value)
      }
    },
    'songs@1': {
      getSongs(songs) { return lookup(Array.from(new Set(songs.map(s => videoId(s.id)).filter(Boolean)))) }
    }
  }
}
