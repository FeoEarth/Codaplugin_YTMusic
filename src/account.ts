import type { Coda } from '../sdk/coda'
import { type Raw, findAll, label, rows, str } from './tree'

// Personal IDs can use either side of "||". For delegated channels the
// left side identifies the page, never the shared owner on the right.
// Only a domain-separated digest can become a host ID. No sign-in URL is read.
export function accountKey(coda: Coda, value: unknown): string {
  const parts = str(value).split('||')
  if (parts.length > 2 || parts.some(part => part && !/^[a-zA-Z0-9_-]{3,128}$/.test(part))) return ''
  const id = parts[0] || parts[1]
  if (!id || /^(null|undefined|unknown|0+)$/i.test(id)) return ''
  const digest = coda.crypto.sha256('youtube-music/account/v1/' + id, 'hex')
  return /^[a-f0-9]{64}$/.test(digest) ? 'ytm-' + digest : ''
}

export function responseKey(coda: Coda, data: Raw) {
  const context = data.responseContext?.mainAppWebResponseContext
  return accountKey(coda, context?.datasyncId ?? context?.dataSyncId)
}

// A service can relocate the menu or switcher under a different command.
// Match the renderer itself, never an arbitrary object with isSelected,
// and never use response metadata or tracking nodes as an identity source.
const known = new Set(['multiPageMenuRenderer', 'channelSwitcherPageRenderer',
  'accountSectionListRenderer', 'accountItemSectionRenderer', 'googleAccountHeaderRenderer',
  'activeAccountHeaderRenderer', 'accountItem', 'accountItemRenderer', 'messageRenderer',
  'signInEndpoint', 'selectText', 'getMultiPageMenuAction', 'updateChannelSwitcherPageAction'])
const containers = new Set(['header', 'contents', 'actions', 'continuationContents',
  'onResponseReceivedActions', 'onResponseReceivedCommands', 'onResponseReceivedEndpoints',
  'openPopupAction', 'newChannelSwitcherAction'])
const metadata = new Set(['responseContext', 'trackingParams', 'clickTrackingParams',
  'loggingDirectives', 'commandMetadata', 'frameworkUpdates', 'playbackTracking'])

export function accountRenderers(data: Raw) {
  const headers: Raw[] = [], items: Raw[] = []
  // Only counters with compile-time names can leave the parser. An unknown
  // JSON property may itself contain account data, even if it ends in Renderer.
  const counts: Record<string, number> = {}
  for (const field of ['actions', 'contents', 'onResponseReceivedActions',
    'onResponseReceivedCommands', 'onResponseReceivedEndpoints']) {
    if (Object.prototype.hasOwnProperty.call(data, field)) {
      counts[field] = Array.isArray(data[field]) ? data[field].length : data[field] == null ? 0 : 1
    }
  }
  let incomplete = false
  function visit(node: unknown, depth: number) {
    if (!node || typeof node !== 'object') return
    if (depth > 50) { incomplete = true; return }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1)
      return
    }
    for (const field of Object.keys(node)) {
      if (metadata.has(field)) continue
      const value = (node as Raw)[field]
      if (known.has(field)) counts[field] = (counts[field] || 0) + 1
      else if (field.endsWith('Renderer')) counts.otherRenderer = (counts.otherRenderer || 0) + 1
      if (!depth && !containers.has(field) && !known.has(field)) continue
      if (field === 'signInEndpoint' || field === 'messageRenderer' || field === 'selectText') continue
      if (field === 'accountItem' || field === 'accountItemRenderer' || field === 'activeAccountHeaderRenderer') {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          if (field === 'activeAccountHeaderRenderer') headers.push(value)
          else items.push(value)
        } else incomplete = true
      }
      visit(value, depth + 1)
    }
  }
  visit(data, 0)
  // Some responses start directly at the page or menu of the action.
  // Follow only their typed switcher roots. Never scan arbitrary wrappers.
  for (const root of [data.menu, data.popup, data.popup?.popupContent, data.popupContent]) {
    if (root?.multiPageMenuRenderer) visit({ multiPageMenuRenderer: root.multiPageMenuRenderer }, 1)
  }
  if (data.page?.channelSwitcherPageRenderer) visit({ channelSwitcherPageRenderer: data.page.channelSwitcherPageRenderer }, 1)
  for (const section of rows(data.sections)) {
    if (section.accountSectionListRenderer) visit({ accountSectionListRenderer: section.accountSectionListRenderer }, 1)
  }
  const shape = { ...counts, responseContext: !!data.responseContext, incomplete,
    rows: items.length, selected: items.filter(isSelected).length }
  return { headers, items, shape }
}

function isSelected(row: Raw) {
  return row.isSelected === true || row.isSelected === 'true'
}

function handle(value: unknown) {
  const text = label(value).replace(/[\u200e\u200f\u2066-\u2069]/g, '').trim()
  return /^@[^\s@/\\?#\x00-\x1f\x7f]{1,128}$/.test(text) ? text : ''
}

export function accountIds(row: Raw) {
  const endpoints = [row.navigationEndpoint, ...rows(row.channelHandle?.runs).map(run => run.navigationEndpoint)]
  const channels = new Set([row.channelId, ...endpoints.map(ep => ep?.browseEndpoint?.browseId)]
    .map(str).filter(id => /^UC[\w-]{22}$/.test(id)))
  return { channel: [...channels][0] || '', handle: handle(row.channelHandle), conflict: channels.size > 1 }
}

function selectedItem(coda: Coda, row: Raw) {
  const ids = accountIds(row)
  const keys = new Set<string>()
  for (const endpoint of findAll(row, 'selectActiveIdentityEndpoint')) {
    for (const token of rows(endpoint.supportedTokens)) {
      const sync = accountKey(coda, token.datasyncIdToken?.datasyncIdToken)
      const page = accountKey(coda, token.pageIdToken?.pageId)
      if (sync) keys.add(sync)
      if (page) keys.add(page)
    }
  }
  return {
    name: label(row.accountName), channel: ids.channel,
    handle: ids.handle || handle(row.accountByline), key: [...keys][0] || '',
    conflict: ids.conflict || keys.size > 1,
    disabled: row.isDisabled === true || row.isDisabled === 'true',
    photo: row.accountPhoto
  }
}

export function accountItems(coda: Coda, data: Raw) {
  const { items, shape } = accountRenderers(data)
  const selected = items.filter(isSelected).map(row => selectedItem(coda, row))
  return { present: items.length > 0, selected, shape }
}

// Multiple layouts may show the same selected account with different optional
// fields. All rows need a shared stable identifier, and no field may disagree.
export function selectedIdentity(selected: ReturnType<typeof selectedItem>[]) {
  if (!selected.length) return
  const current = { ...selected[0] }
  if (selected.length === 1) return current
  const shared = (['key', 'channel', 'handle'] as const).some(field =>
    current[field] && selected.every(row => row[field] === current[field]))
  if (!shared) return
  for (const field of ['key', 'channel', 'handle', 'name'] as const) {
    const values = new Set(selected.map(row => row[field]).filter(Boolean))
    if (values.size > 1) return
    current[field] = [...values][0] || ''
  }
  return current
}
