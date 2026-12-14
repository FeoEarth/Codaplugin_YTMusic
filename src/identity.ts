import type { Profile } from '../sdk/coda'
import { accountIds, accountItems, accountRenderers, responseKey, selectedIdentity } from './account'
import { type Client, signedIn } from './client'
import { type AuthIssue, rejectAuth, trace } from './diagnostics'
import { shelf } from './pages'
import { type Raw, cover, errorCode, first, label } from './tree'

type Stage = 'menu' | 'profile' | 'channel' | 'library'

async function verify(api: Client, stage: Stage, initial: boolean) {
  trace(api.coda, stage, 'request')
  try {
    const result = stage === 'library'
      ? await api.verify('browse', { browseId: 'FEmusic_liked_playlists' })
      : stage === 'channel'
        ? await api.verify('account/accounts_list', {
          requestType: 'ACCOUNTS_LIST_REQUEST_TYPE_CHANNEL_SWITCHER', callCircumstance: 'SWITCHING_USERS_FULL'
        })
        : await api.verify('account/account_menu', {})
    api.check()
    trace(api.coda, stage, signedIn(result.data) ? 'signed-in' : 'unspecified', result.status)
    return result
  } catch (e) {
    api.check()
    const code = errorCode(e)
    const details = (e as Raw)?.details
    if (code === 'cancelled') api.fail('cancelled')
    // OAuth refresh errors have their own retry, revocation and expiry semantics.
    if (code === 'auth-required' && !details) throw e
    let reason: AuthIssue = 'bad-response'
    if (details?.reason === 'session-guest') reason = 'session-guest'
    else if (details?.reason === 'bad-json') reason = 'bad-json'
    else if (code === 'auth-required' || code === 'forbidden') reason = 'api-denied'
    else if (code === 'permission-denied' && stage === 'channel' && details?.target === 'web') reason = 'channel-web-permission'
    else if (code === 'permission-denied' && stage === 'channel' && details?.target === 'music') reason = 'channel-music-permission'
    else if (code === 'network' || code === 'timeout' || code === 'permission-denied' || code === 'rate-limited' || code === 'region-blocked') reason = code
    else if (stage === 'library' && details?.reason === 'alert') reason = 'library-denied'
    return rejectAuth(api.coda, stage, reason, details?.status, details?.apiStatus, !initial)
  }
}

// Metrolist accepts both the popup and the channel switcher, including
// relocated account renderers. A single listed row alone never proves selection.
async function currentChannel(api: Client, initial: boolean, activeName: string, contextKey: string, signedMenuKey: string) {
  const { data, status } = await verify(api, 'channel', initial)
  const { present, selected, shape } = accountItems(api.coda, data)
  const fail = (reason: AuthIssue): never => rejectAuth(api.coda, 'channel', reason, status, undefined, !initial,
    { ...shape, signedIn: signedIn(data) === true, disabled: selected.some(row => row.disabled) })
  const listKey = responseKey(api.coda, data)
  if (contextKey && listKey && contextKey !== listKey) return fail('channel-context')
  if (!present || shape.incomplete) return fail('channel-list')
  if (!selected.length) return fail('channel-unselected')
  if (selected.some(item => item.disabled)) return fail('channel-disabled')
  if (selected.some(item => item.conflict)) return fail('identity-conflict')
  const current = selectedIdentity(selected)
  if (!current) return fail('identity-conflict')
  const key = contextKey || listKey
  if (current.key && key && key !== current.key) return fail('channel-context')
  if (current.name && current.name !== activeName) return fail('identity-conflict')
  // Some personal rows omit identity tokens. Only a matching account ID in
  // TWO explicitly signed-in server responses can fill that gap. Neither
  // the page hint nor a display name can satisfy this requirement.
  const confirmed = current.name && signedMenuKey && signedMenuKey === listKey && signedIn(data) === true
    ? signedMenuKey : ''
  if (!current.channel && !current.handle && !current.key && !confirmed) return fail('identity-missing')
  trace(api.coda, 'channel', 'selected')
  // Even a list-only context hint must agree with the library if both are
  // present. This comparison never makes that hint an account ID.
  return { ...current, key: current.key || confirmed, contextKey: current.key || key }
}

async function verifyLibrary(api: Client, key: string) {
  const { data, status } = await verify(api, 'library', true)
  if (signedIn(data) !== true) rejectAuth(api.coda, 'library', 'library-signal', status)
  const libraryKey = responseKey(api.coda, data)
  if (libraryKey && key && libraryKey !== key) rejectAuth(api.coda, 'library', 'channel-context', status)
  const list = shelf(data)
  const notice = first(data, 'musicNotifierShelfRenderer')
  if (!Array.isArray(list?.items) && !Array.isArray(list?.contents) && !Array.isArray(list?.continuationItems) &&
      !label(notice?.title) && !label(notice?.subtitle)) {
    rejectAuth(api.coda, 'library', 'library-structure', status)
  }
  trace(api.coda, 'library', 'confirmed', status)
}

export async function identity(api: Client, initial: boolean, webHint = '') {
  const stage = initial ? 'menu' : 'profile'
  const { data, status } = await verify(api, stage, initial)
  const { headers, shape } = accountRenderers(data)
  if (!headers.length || shape.incomplete) rejectAuth(api.coda, stage, 'menu-missing', status, undefined, !initial, shape)
  if (headers.length > 1) rejectAuth(api.coda, stage, 'identity-conflict', status, undefined, !initial, shape)
  const header = headers[0]
  const ids = accountIds(header)
  if (ids.conflict) rejectAuth(api.coda, stage, 'identity-conflict', status, undefined, !initial)
  const nickname = label(header.accountName)
  const menuKey = responseKey(api.coda, data)
  if (menuKey && webHint && menuKey !== webHint) rejectAuth(api.coda, stage, 'channel-context', status, undefined, !initial)
  const key = menuKey || webHint || ''
  let current
  if ((!ids.channel && !ids.handle) || !initial && api.user?.startsWith('ytm-')) {
    if (!nickname) rejectAuth(api.coda, stage, 'identity-missing', status, undefined, !initial)
    current = await currentChannel(api, initial, nickname, key, signedIn(data) === true ? menuKey : '')
    if (ids.channel && current.channel && ids.channel !== current.channel ||
        ids.handle && current.handle && ids.handle !== current.handle) {
      rejectAuth(api.coda, stage, 'identity-conflict', status, undefined, !initial)
    }
  }
  const aliases = [ids.channel, ids.handle, current?.channel, current?.handle, current?.key].filter(Boolean)
  const userId = !initial && api.user && aliases.includes(api.user) ? api.user : aliases[0]
  if (!userId) rejectAuth(api.coda, stage, 'identity-missing', status, undefined, !initial)
  if (!initial && api.user !== userId) rejectAuth(api.coda, stage, 'identity-mismatch', status, undefined, true)
  trace(api.coda, stage, 'confirmed', status)
  if (initial) await verifyLibrary(api, current?.contextKey || key)
  const profile: Profile = { userId, nickname: nickname || userId,
    avatarUrl: cover(header.accountPhoto) || cover(current?.photo) }
  const premium = data.responseContext?.mainAppWebResponseContext?.isPremium ??
    data.responseContext?.webResponseContextExtensionData?.ytConfigData?.isPremium
  return { profile, isMember: typeof premium === 'boolean' ? premium : undefined }
}
