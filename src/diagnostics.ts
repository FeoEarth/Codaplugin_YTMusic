import type { Coda } from '../sdk/coda'

export type AuthenticationStage = 'web' | 'cookies' | 'context' | 'menu' | 'channel' | 'library' | 'profile'
type Event = 'opened' | 'returned' | 'paired' | 'companions' | 'url-index' | 'page-index' | 'default-index' |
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
  'library-signal': 'invalid-response',
  'library-structure': 'invalid-response',
  'library-denied': 'refused',
  'network': 'network',
  'permission-denied': 'permission-denied',
  'rate-limited': 'rate-limited',
  'region-blocked': 'region-blocked'
} as const
export type AuthIssue = keyof typeof issue

export function rejectAuth(coda: Coda, stage: AuthenticationStage, reason: AuthIssue,
  http?: number, api?: unknown, saved = false): never {
  const status = statusCode(http)
  const apiStatus = api === 'UNAUTHENTICATED' || api === 'PERMISSION_DENIED' ? api : statusCode(api)
  const details = { stage, reason, ...(status && { status }), ...(apiStatus && { apiStatus }) }
  const location = [stage, status, apiStatus].filter(Boolean).join('/')
  const message = '[' + location + '] ' + coda.i18n.text(reason)
  coda.log.warn('YTM auth', stage, reason, status ?? '-', apiStatus ?? '-')
  // The Android bridge discards custom logs. Surface only first-login failures,
  // never background checks or cancellations, through the supported UI API.
  if (!saved && String(coda.device.platform) === 'android') {
    try { coda.ui.toast(message) } catch { /* keep the original failure */ }
  }
  throw coda.sources.error(issue[reason], message, details)
}
