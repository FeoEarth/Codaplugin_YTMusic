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

// Limit traversal to account response containers. Menu links to unrelated
// channels, arbitrary browse IDs, names, emails and photos are not user IDs.
function containers(data: Raw) {
  return [data.actions, data.header, data.contents, data.multiPageMenuRenderer, data.channelSwitcherPageRenderer]
}

export function activeHeaders(data: Raw) {
  return rows([data.activeAccountHeaderRenderer, ...findAll(containers(data), 'activeAccountHeaderRenderer')])
    .filter(h => !Array.isArray(h))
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
  const items = findAll(containers(data), 'accountItem', 'accountItemRenderer').filter(row => !Array.isArray(row))
  const selected = items.filter(row => row.isSelected === true || row.isSelected === 'true')
  return { present: items.length > 0, selected: selected.map(row => selectedItem(coda, row)) }
}
