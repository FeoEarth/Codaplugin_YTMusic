import type { Capabilities, Comment } from '../sdk/coda'
import type { Client } from './client'
import { collect, page, token } from './pages'
import { type Raw, findAll, first, imageURL, label, str } from './tree'
import { watch } from './watch'

function count(text: string) {
  const m = /^(\d+(?:\.\d+)?)\s*([KMB万萬亿億]?)$/i.exec(text.replace(/,/g, ''))
  if (!m) return undefined
  const scale: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, 万: 1e4, 萬: 1e4, 亿: 1e8, 億: 1e8 }
  return Math.round(Number(m[1]) * (scale[m[2].toUpperCase()] || 1))
}

// YouTube often provides only a localized relative date. 0 denotes unknown.
function published(text: string) {
  const match = /(\d+)\s*(second|minute|hour|day|week|month|year|秒|分钟|分鐘|小时|小時|天|周|週|个月|個月|年)/i.exec(text)
  if (!match) return 0
  const units = [/second|秒/i, /minute|分钟|分鐘/i, /hour|小时|小時/i, /day|天/i,
    /week|周|週/i, /month|个月|個月/i, /year|年/i]
  const seconds = [1, 60, 3600, 86400, 604800, 2592000, 31536000][units.findIndex(x => x.test(match[2]))]
  return Date.now() - Number(match[1]) * seconds * 1000
}

function threads(api: Client, data: Raw) {
  const entities = new Map(findAll(data.frameworkUpdates, 'commentEntityPayload')
    .map(e => [e.properties?.commentId, e]))
  const values: Comment[] = []
  let next = ''
  let recognized = false
  for (const block of findAll(data, 'reloadContinuationItemsCommand', 'appendContinuationItemsAction')) {
    const items = block.continuationItems
    if (!Array.isArray(items)) continue
    recognized = true
    for (const item of items) {
      const thread = item.commentThreadRenderer
      if (!thread) continue
      const id = thread.commentViewModel?.commentViewModel?.commentId
      const entity = entities.get(id)
      const properties = entity?.properties
      const author = entity?.author
      const content = label(properties?.content)
      if (!str(id) || !content || !author) continue
      values.push({ id, content, time: published(str(properties?.publishedTime)),
        likedCount: count(str(entity?.toolbar?.likeCountNotliked)),
        user: { nickname: str(author.displayName), avatarUrl: imageURL(author.avatarThumbnailUrl) } })
    }
    next = token(block) || next
  }
  if (!recognized || (!values.length && first(data, 'commentThreadRenderer'))) api.fail('invalid-response')
  return { values, next }
}

export function comments(api: Client): NonNullable<Capabilities['coda.comments@1']> {
  return {
    needsLogin: false,
    async getComments(song, sort, offset, limit) {
      const data = await watch(api, song)
      const pane = findAll(data.contents, 'tabRenderer').map(t => t.content?.sectionListRenderer)
        .find(p => p?.targetId === song.id || p?.continuations?.[0]?.reloadContinuationData)
      const continuation = str(pane?.continuations?.[0]?.reloadContinuationData?.continuation)
      if (!continuation) return api.fail('unsupported')
      let initial = await api.read('next', { continuation })
      const header = first(initial, 'commentsHeaderRenderer')
      const total = count(label(header?.countText?.runs?.[0]?.text))
      if (sort === 'latest' || sort === 'newest') {
        const option = first(header?.sortMenu, 'subMenuItems')?.[1]
        const newest = str(option?.continuation?.reloadContinuationData?.continuation ||
          option?.serviceEndpoint?.continuationCommand?.token)
        if (!newest) return api.fail('unsupported')
        initial = await api.read('next', { continuation: newest })
      }
      const { items, more } = await collect(api, 'next', initial, d => threads(api, d), offset + limit, x => x.id)
      const result = page(items, offset, limit, more)
      return { comments: result.items, hasMore: result.hasMore, total }
    }
  }
}
