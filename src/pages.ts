import type { Page } from '../sdk/coda'
import type { Client } from './client'
import { type Raw, first, rows, str } from './tree'

export function token(root: Raw): string {
  const c = root.continuations?.[0]
  const tail = rows(root.contents || root.items || root.continuationItems).slice(-1)[0]
  return str(c?.nextContinuationData?.continuation || c?.nextRadioContinuationData?.continuation ||
    first(tail?.continuationItemRenderer, 'continuationCommand')?.token)
}

export function shelf(data: Raw, playlist = false): Raw | undefined {
  const c = data.continuationContents
  return c?.musicShelfContinuation || c?.musicPlaylistShelfContinuation || c?.gridContinuation ||
    c?.sectionListContinuation || first(data.onResponseReceivedActions || data.onResponseReceivedEndpoints,
      'appendContinuationItemsAction', 'reloadContinuationItemsCommand') ||
    (playlist ? first(data, 'musicPlaylistShelfRenderer', 'musicShelfRenderer') :
      first(data, 'musicShelfRenderer', 'gridRenderer', 'musicPlaylistShelfRenderer'))
}

export function page<T>(source: T[], offset: number, limit: number, next = false): Page<T> {
  const start = Math.max(0, offset)
  const end = start + Math.max(0, limit)
  return { items: source.slice(start, end), hasMore: end < source.length || next,
    total: next ? undefined : source.length }
}

// Convert a service cursor into the SDK's offset. Stop on repeated cursors and
// refuse incomplete whole-list reads: callers may be about to migrate a playlist.
export async function collect<T>(api: Client, path: 'browse' | 'search' | 'next', initial: Raw,
  extract: (data: Raw) => { values: T[], next: string, bodyToken?: boolean }, target = Infinity, key?: (item: T) => string, browseBody?: Raw, deadline?: number) {
  const items: T[] = []
  const cursors = new Set<string>()
  const seen = new Set<string>()
  let data = initial
  for (;;) {
    api.check()
    const { values, next, bodyToken } = extract(data)
    for (const value of values) {
      if (key) {
        const id = key(value)
        if (seen.has(id)) continue
        seen.add(id)
      }
      items.push(value)
    }
    if (!next) return { items, more: false }
    if (cursors.has(next) || cursors.size >= 49) api.fail('pagination')
    if (items.length >= target) return { items, more: true }
    cursors.add(next)
    data = browseBody && !bodyToken
      ? await api.read(path, browseBody, { cursor: next, deadline })
      : await api.read(path, { continuation: next }, { deadline })
  }
}
