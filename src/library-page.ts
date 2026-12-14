import { type Client, signedIn } from './client'
import { type Collection, parseItems } from './items'
import { collect, token } from './pages'
import { type Raw, first, label, rows, str } from './tree'

const endpoints = { albums: 'FEmusic_liked_albums', artists: 'FEmusic_library_corpus_artists' }
type Kind = keyof typeof endpoints

// Tab positions vary with downloads and uploads. Only read the requested or
// active tab. Never fill a user's collection with a neighbouring tab's cards.
function libraryRoot(api: Client, data: Raw, browseId: string) {
  if (data.continuationContents) return data.continuationContents
  const actions = [data.onResponseReceivedActions, data.onResponseReceivedEndpoints, data.onResponseReceivedCommands]
    .flatMap(rows).filter(a => a.appendContinuationItemsAction || a.reloadContinuationItemsCommand)
  if (actions.length > 1) api.fail('pagination', { code: 945 })
  if (actions.length) return actions[0]
  const root = data.contents ?? data
  const page = root.singleColumnBrowseResultsRenderer ?? root.twoColumnBrowseResultsRenderer ?? root
  if (!page.tabs) return page.secondaryContents ?? page
  const tabs = rows(page.tabs).map(t => t.tabRenderer).filter(Boolean)
  const matching = tabs.filter(t => t.endpoint?.browseEndpoint?.browseId === browseId)
  const active = tabs.filter(t => t.selected === true || t.selected === 'true')
  const candidates = matching.length ? matching : active.length ? active : tabs.filter(t => t.content)
  if (candidates.length > 1) api.fail('invalid-response', { code: 941 })
  const tab = candidates[0]
  const id = str(tab?.endpoint?.browseEndpoint?.browseId)
  if (id.startsWith('FEmusic_') && id !== browseId) api.fail('invalid-response', { code: 941 })
  return tab?.content ?? page.secondaryContents ?? api.fail('invalid-response', { code: 940 })
}

// A generic message can be a sign-in prompt or an outage, even on HTTP 200.
// Match only library-specific empty copy in the three requested UI languages.
function emptyMessage(text: string) {
  if (/error|failed|unavailable|try again|went wrong|not available|出错|錯誤|错误|失敗|失败|重试|重試|权限|權限|無法|无法/i.test(text)) return false
  if (/\b(?:no (?:saved |liked |followed )?(?:albums?|artists?|subscriptions?|results?|items?)|(?:library|list) is empty|nothing here yet)\b/i.test(text)) return true
  if (/\b(?:albums?|artists?|subscriptions?|library)\b/i.test(text)) {
    return /not following|not subscribed|haven['’]t|aren['’]t subscribed|don['’]t have|appear here|show up here|find them here|see them here|you (?:save|add|follow|subscribe)/i.test(text)
  }
  return /专辑|專輯|歌手|艺人|藝人|音乐库|音樂庫|收藏|关注|關注|追蹤|订阅|訂閱|内容|內容/.test(text) &&
    /[没沒]有|[还還]未|尚未|暂无|暫無|找不到|未收藏|未关注|未追蹤|未訂閱|未订阅|[为為]空|[显顯]示在(?:[这這]|此)|(?:[将將]|[会會]在).*[显顯]示/.test(text)
}

const containers = ['sectionListRenderer', 'itemSectionRenderer', 'gridRenderer', 'musicShelfRenderer',
  'musicPlaylistShelfRenderer', 'sectionListContinuation', 'gridContinuation', 'musicShelfContinuation',
  'musicPlaylistShelfContinuation', 'appendContinuationItemsAction', 'reloadContinuationItemsCommand']

function libraryPage<K extends Kind>(api: Client, data: Raw, kind: K) {
  const root = libraryRoot(api, data, endpoints[kind])
  const values: Collection[K][number][] = []
  let next = '', bodyToken = false, empty = false, message = false, cards = 0
  let emptyShelf = false

  function visit(entry: Raw, depth: number) {
    if (depth > 12 || !entry || typeof entry !== 'object') api.fail('invalid-response', { code: 942 })
    if (Array.isArray(entry)) {
      for (const child of entry) visit(child, depth + 1)
      return
    }
    const key = containers.find(k => k in entry)
    if (key) {
      const block = entry[key]
      const children = block?.contents ?? block?.items ?? block?.continuationItems
      if (!Array.isArray(children)) api.fail('invalid-response', { code: 942 })
      const tails = children.filter(c => c?.continuationItemRenderer)
      if (block.continuations?.length > 1 || tails.length > 1 || (tails.length && block.continuations?.length)) {
        api.fail('pagination', { code: 945 })
      }
      const cursor = token(block)
      if (cursor) {
        if (next && (next !== cursor || bodyToken !== !block.continuations?.length)) api.fail('pagination', { code: 945 })
        next = cursor
        bodyToken = !block.continuations?.length
      } else if (block.continuations?.length || tails.length) {
        api.fail('pagination', { code: 945 })
      }
      if (!children.length) {
        empty = true
        // An explicit empty result array on a typed collection is valid even
        // if this page omits the optional login flag. Client rejects guests.
        if (key.startsWith('grid') || key.startsWith('music')) emptyShelf = true
      }
      for (const child of children) visit(child, depth + 1)
      return
    }
    const notice = entry.musicNotifierShelfRenderer ?? entry.musicMessageRenderer ?? entry.messageRenderer ??
      entry.musicNoResultsRenderer ?? entry.backgroundPromoRenderer
    if (notice) {
      if (first(notice, 'signInEndpoint', 'signInButtonRenderer')) api.fail('auth-required', { code: 946 })
      const text = [notice.title, notice.subtitle, notice.text, notice.message, notice.bodyText].map(label).join(' ').trim()
      if (entry.musicNoResultsRenderer || emptyMessage(text)) empty = true
      else message = true
      return
    }
    if (entry.musicResponsiveListItemRenderer || entry.musicTwoRowItemRenderer) {
      cards++
      const parsed = parseItems(entry, kind)
      if (!Object.values(parsed).some(items => items.length)) api.fail('invalid-response', { code: 944 })
      for (const item of parsed[kind]) values.push(item)
    }
    // Ignore carousels, promotions and controls, including their nested cards.
  }

  visit(root, 0)
  if (message) api.fail('invalid-response', { code: 943 })
  if (cards && !values.length) api.fail('invalid-response', { code: 944 })
  if (!values.length && !next) {
    if (!empty) api.fail('invalid-response', { code: 940 })
    if (!emptyShelf && signedIn(data) !== true) api.fail('invalid-response', { code: 947 })
  }
  return { values, next, bodyToken }
}

export async function savedCollection<K extends Kind>(api: Client, kind: K) {
  api.requireUser()
  const browseId = endpoints[kind]
  const start = await api.browse(browseId)
  const result = await collect<Collection[K][number]>(api, 'browse', start, d => libraryPage(api, d, kind),
    Infinity, item => item.id, { browseId })
  return result.items
}
