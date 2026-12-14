import type { Profile } from '../sdk/coda'
import { type Client, signedIn } from './client'
import { type AuthIssue, rejectAuth, trace } from './diagnostics'
import { shelf } from './pages'
import { type Raw, cover, errorCode, first, label, rows, str } from './tree'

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
    else if (code === 'network' || code === 'permission-denied' || code === 'rate-limited' || code === 'region-blocked') reason = code
    else if (stage === 'library' && details?.reason === 'alert') reason = 'library-denied'
    return rejectAuth(api.coda, stage, reason, details?.status, details?.apiStatus, !initial)
  }
}

// A popup can contain links to many *other* channels. Never take the first
// arbitrary browse endpoint, account name, email or tracking ID as the user.
function activeHeaders(data: Raw): Raw[] {
  const headers = [data.activeAccountHeaderRenderer]
  for (const action of rows(data.actions)) {
    const popup = action.openPopupAction?.popup
    for (const menu of [popup?.multiPageMenuRenderer, popup?.popupContent?.multiPageMenuRenderer]) {
      headers.push(menu?.header?.activeAccountHeaderRenderer)
    }
  }
  return rows(headers).filter(h => !Array.isArray(h))
}

function handleOf(header: Raw) {
  const handle = label(header.channelHandle)
  return /^@[^\s@/\\?#\x00-\x1f\x7f]{1,128}$/.test(handle) ? handle : ''
}

// The channel handle is optional in account_menu. Only ask for the currently
// selected channel when necessary. Never use sign-in URLs or switch identities.
async function selectedHandle(api: Client, initial: boolean, activeName: string) {
  const { data, status } = await verify(api, 'channel', initial)
  const selected: Raw[] = []
  for (const action of rows(data.actions)) {
    const menu = action.getMultiPageMenuAction?.menu?.multiPageMenuRenderer
    for (const section of rows(menu?.sections)) {
      for (const group of rows(section.accountSectionListRenderer?.contents)) {
        for (const item of rows(group.accountItemSectionRenderer?.contents)) {
          if (item.accountItem?.isSelected === true) selected.push(item.accountItem)
        }
      }
    }
    const page = action.updateChannelSwitcherPageAction?.page?.channelSwitcherPageRenderer
    for (const item of rows(page?.contents)) {
      if (item.accountItemRenderer?.isSelected === true) selected.push(item.accountItemRenderer)
    }
  }
  if (selected.length > 1) rejectAuth(api.coda, 'channel', 'identity-conflict', status, undefined, !initial)
  const selectedName = label(selected[0]?.accountName)
  if (selectedName && selectedName !== activeName) rejectAuth(api.coda, 'channel', 'identity-conflict', status, undefined, !initial)
  const handle = selected.length && handleOf(selected[0])
  if (!handle) rejectAuth(api.coda, 'channel', 'identity-missing', status, undefined, !initial)
  trace(api.coda, 'channel', 'selected')
  return handle
}

async function verifyLibrary(api: Client) {
  const { data, status } = await verify(api, 'library', true)
  if (signedIn(data) !== true) rejectAuth(api.coda, 'library', 'library-signal', status)
  const list = shelf(data)
  const notice = first(data, 'musicNotifierShelfRenderer')
  if (!Array.isArray(list?.items) && !Array.isArray(list?.contents) && !Array.isArray(list?.continuationItems) &&
      !label(notice?.title) && !label(notice?.subtitle)) {
    rejectAuth(api.coda, 'library', 'library-structure', status)
  }
  trace(api.coda, 'library', 'confirmed', status)
}

export async function identity(api: Client, initial: boolean) {
  const stage = initial ? 'menu' : 'profile'
  const { data, status } = await verify(api, stage, initial)
  const headers = activeHeaders(data)
  if (!headers.length) rejectAuth(api.coda, stage, 'menu-missing', status, undefined, !initial)
  if (headers.length > 1) rejectAuth(api.coda, stage, 'identity-conflict', status, undefined, !initial)
  const header = headers[0]
  const channels = [header.channelId, header.navigationEndpoint?.browseEndpoint?.browseId]
    .map(str).filter(id => /^UC[\w-]{22}$/.test(id))
  if (new Set(channels).size > 1) rejectAuth(api.coda, stage, 'identity-conflict', status, undefined, !initial)
  const handle = handleOf(header)
  const nickname = label(header.accountName)
  let userId = channels[0] || handle
  if (!userId) {
    if (!nickname || label(header.channelHandle)) rejectAuth(api.coda, stage, 'identity-missing', status, undefined, !initial)
    userId = await selectedHandle(api, initial, nickname)
  }
  // Preserve previously saved handles when the menu now includes both IDs.
  if (!initial && handle && api.user === handle) userId = handle
  if (!initial && api.user !== userId) rejectAuth(api.coda, stage, 'identity-mismatch', status, undefined, true)
  trace(api.coda, stage, 'confirmed', status)
  if (initial) await verifyLibrary(api)
  const profile: Profile = { userId, nickname: nickname || userId,
    avatarUrl: cover(header.accountPhoto) }
  const premium = data.responseContext?.mainAppWebResponseContext?.isPremium ??
    data.responseContext?.webResponseContextExtensionData?.ytConfigData?.isPremium
  return { profile, isMember: typeof premium === 'boolean' ? premium : undefined }
}
