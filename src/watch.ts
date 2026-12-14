import type { Song } from '../sdk/coda'
import type { Client } from './client'
import { pageType, parseItems, videoId } from './items'
import { type Raw, findAll, first, str, unique } from './tree'

export async function watch(api: Client, song?: Song, playlistId?: string) {
  const id = videoId(song?.id)
  if (!id && !playlistId) api.fail('not-found')
  const data = await api.read('next', {
    ...(id && { videoId: id }), playlistId: playlistId || 'RDAMVM' + id,
    isAudioOnly: true, enablePersistentPlaylistPanel: true, tunerSettingValue: 'AUTOMIX_SETTING_NORMAL'
  })
  if (!first(data.contents, 'tabRenderer', 'playlistPanelRenderer')) api.fail('invalid-response')
  return data
}

export function tabId(data: Raw, kind: 'LYRICS' | 'RELATED') {
  const tabs = findAll(data.contents, 'tabRenderer')
  const ep = tabs.map(t => t.endpoint?.browseEndpoint)
    .find(e => pageType(e) === 'MUSIC_PAGE_TYPE_TRACK_' + kind)
  return str(ep?.browseId)
}

export async function radio(api: Client, seed?: Song, playlistId?: string) {
  const result = await watch(api, seed, playlistId)
  const panel = first(result.contents, 'playlistPanelRenderer')
  if (!panel) api.fail('not-found')
  return unique(parseItems(panel).songs).filter(s => s.id !== seed?.id)
}

export async function similar(api: Client, seed: Song, limit: number) {
  const next = await watch(api, seed)
  const id = tabId(next, 'RELATED')
  if (id) {
    const related = await api.browse(id)
    if (!related.contents) api.fail('invalid-response')
    const items = unique(parseItems(related.contents).songs).filter(s => s.id !== seed.id)
    if (items.length) return items.slice(0, limit)
  }
  return (await radio(api, seed)).slice(0, limit)
}
