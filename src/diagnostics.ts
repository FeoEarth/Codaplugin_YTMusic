import type { Coda } from '../sdk/coda'

export type AuthenticationStage = 'web' | 'cookies' | 'context' | 'menu' | 'channel' | 'library' | 'profile'
type Event = 'opened' | 'returned' | 'google-pending' | 'unexpected-return' |
  'paired' | 'companions' | 'url-index' | 'page-index' | 'default-index' |
  'visitor-present' | 'unavailable' | 'signed-in' | 'unspecified' | 'confirmed' | 'selected' | 'request'

export function statusCode(n: unknown): number | undefined {
  return typeof n === 'number' && Number.isInteger(n) && n >= 100 && n <= 599 ? n : undefined
}

// Never forward a URL, a native exception, a server string or an account value.
export function trace(coda: Coda, stage: AuthenticationStage, event: Event, status?: number) {
  coda.log.debug('YTM auth', stage, event, statusCode(status) ?? '-')
}

const issue = {
  'login-incomplete': 'invalid-state',
  'login-failed': 'login-failed',
  'page-lost': 'page-lost',
  'webview-unavailable': 'webview-unavailable',
  'missing-cookie': 'missing-cookie',
  'cookie-conflict': 'session-invalid',
  'account-index': 'invalid-state',
  'session-guest': 'session-invalid',
  'api-denied': 'refused',
  'bad-json': 'invalid-response',
  'bad-response': 'invalid-response',
  'menu-missing': 'invalid-response',
  'identity-missing': 'invalid-profile',
  'identity-conflict': 'invalid-profile',
  'identity-mismatch': 'invalid-profile',
  'channel-list': 'invalid-response',
  'channel-unselected': 'invalid-profile',
  'channel-disabled': 'invalid-profile',
  'channel-context': 'invalid-profile',
  'library-signal': 'invalid-response',
  'library-structure': 'invalid-response',
  'library-denied': 'refused',
  'timeout': 'timeout',
  'network': 'network',
  'permission-denied': 'permission-denied',
  'channel-web-permission': 'permission-denied',
  'channel-music-permission': 'permission-denied',
  'rate-limited': 'rate-limited',
  'region-blocked': 'region-blocked'
} as const
export type AuthIssue = keyof typeof issue

// Android's diagnostic export retains SourceError.details.code as a
// three-digit business code. All digits are fixed plugin enums.
const stageNumber = { web: 600, cookies: 630, context: 660, menu: 690, channel: 720, library: 750, profile: 780 }
const reasonNumber: Record<AuthIssue, number> = {
  'login-incomplete': 1, 'login-failed': 2, 'page-lost': 3, 'webview-unavailable': 4,
  'missing-cookie': 5, 'cookie-conflict': 6, 'account-index': 7, 'session-guest': 8,
  'api-denied': 9, 'bad-json': 10, 'bad-response': 11, 'menu-missing': 12,
  'identity-missing': 13, 'identity-conflict': 14, 'identity-mismatch': 15,
  'channel-list': 16, 'channel-unselected': 17, 'channel-disabled': 18, 'channel-context': 19,
  'library-signal': 20, 'library-structure': 21, 'library-denied': 22,
  'network': 23, 'permission-denied': 24, 'rate-limited': 25, 'region-blocked': 26, 'timeout': 27,
  'channel-web-permission': 24, 'channel-music-permission': 28
}

type Structure = Record<string, number | boolean>

// Android exports one three-digit business code and filters script text.
// A group of four encodes a known structure, multiplicity and login signal.
// Preserve 736 for an empty/unrecognized response without these markers.
function channelCode(shape: Structure) {
  if (shape.incomplete) return shape.signedIn ? 899 : 898
  const counts = [
    shape.signInEndpoint, shape.messageRenderer, shape.accountItemSectionRenderer,
    shape.accountSectionListRenderer, shape.channelSwitcherPageRenderer, shape.multiPageMenuRenderer,
    shape.selectText, Number(shape.onResponseReceivedActions || 0) + Number(shape.onResponseReceivedCommands || 0) +
      Number(shape.onResponseReceivedEndpoints || 0),
    shape.actions, shape.contents, shape.otherRenderer, shape.responseContext
  ]
  const group = counts.findIndex(count => !!count)
  return group < 0 ? 736 : 850 + group * 4 + (Number(counts[group]) > 1 ? 2 : 0) + (shape.signedIn ? 1 : 0)
}

export function rejectAuth(coda: Coda, stage: AuthenticationStage, reason: AuthIssue,
  http?: number, api?: unknown, saved = false, structure?: Structure): never {
  const status = statusCode(http)
  const apiStatus = api === 'UNAUTHENTICATED' || api === 'PERMISSION_DENIED' ? api : statusCode(api)
  const code = reason === 'channel-list' && structure ? channelCode(structure) : stageNumber[stage] + reasonNumber[reason]
  const details = { code, stage, reason, ...(status && { status }), ...(apiStatus && { apiStatus }), ...(structure && { structure }) }
  const location = [stage, status, apiStatus].filter(Boolean).join('/')
  const android = String(coda.device.platform) === 'android'
  const channelAccess = reason === 'channel-web-permission' || reason === 'channel-music-permission'
  const message = '[' + location + '] ' + coda.i18n.text(channelAccess && android ? reason + '-android' : reason)
  coda.log.warn('YTM auth', stage, reason, status ?? '-', apiStatus ?? '-')
  if (structure) coda.log.warn('YTM structure', stage, JSON.stringify(structure))
  // The Android bridge discards custom logs. Surface only first-login failures,
  // never background checks or cancellations, through the supported UI API.
  if (!saved && android) {
    // LoginFeedback replaces the message with standard text. Keep its native
    // recovery button and put the exact domain first in the short toast.
    const hint = channelAccess ? code + ' · ' + coda.i18n.text(reason + '-hint') : message
    try { coda.ui.toast(hint) } catch { /* keep the original failure */ }
  }
  throw coda.sources.error(issue[reason], message, details)
}
