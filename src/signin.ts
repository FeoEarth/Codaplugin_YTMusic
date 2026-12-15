import type { Coda } from '../sdk/coda'
import type { SignIn } from './auth'
import { accountKey } from './account'
import { origin } from './client'
import { rejectAuth, trace } from './diagnostics'
import { cookieLogin, type Credentials, fail, selectCookies, visitorId, webCookies } from './session'
import { errorCode } from './tree'

// Apple returns the visible page when Done is tapped. Android's cookie
// completion returns the initial Music origin. Neither proves a login.
function returnedIndex(coda: Coda, url: string, android: boolean): string | undefined {
  const clean = typeof url === 'string' && !/[\s\\\x00-\x1f\x7f]/.test(url)
  const landing = clean && /^https:\/\/(?:(music|www|m)\.)?youtube\.com(?::443)?(?:[/?#]|$)/i.exec(url)
  if (!landing || (android && landing[1]?.toLowerCase() !== 'music')) {
    const pending = clean && /^https:\/\/accounts\.google\.com(?::443)?(?:[/?#]|$)/i.test(url)
    trace(coda, 'web', pending ? 'google-pending' : 'unexpected-return')
    rejectAuth(coda, 'web', 'login-incomplete')
  }
  // Never replay the return URL. Only consider a top-level account index.
  const query = url.split('#', 1)[0].split('?').slice(1).join('?')
  let index: string | undefined
  for (const field of query.split('&')) {
    const [key, ...rest] = field.split('=')
    let value = ''
    try {
      if (decodeURIComponent(key).toLowerCase() !== 'authuser') continue
      value = decodeURIComponent(rest.join('='))
    } catch { /* invalid below */ }
    if (index !== undefined || !/^[0-9]$/.test(value)) rejectAuth(coda, 'web', 'account-index')
    index = value
  }
  return index
}

// Read only literal top-level configuration fields. Do not execute scripts,
// follow page links, retain HTML or treat the page as proof of authentication.
function pageConfig(coda: Coda, html: string, selected?: string, status?: number) {
  const scripts = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi
  const configs = /(?:^|;)\s*(?:window\.)?ytcfg\.set\s*\(\s*(\{[\s\S]*?\})\s*\)\s*;/g
  let index = selected, visitor = '', hint = ''
  for (const script of html.slice(0, 1024 * 1024).matchAll(scripts)) {
    for (const match of script[1].matchAll(configs)) {
      let config
      try { config = JSON.parse(match[1]) } catch { continue }
      if (config.LOGGED_IN === false) continue
      const value = config.SESSION_INDEX
      if (value != null && value !== '') {
        if ((typeof value !== 'string' && typeof value !== 'number') || !/^[0-9]$/.test(String(value)) ||
            index !== undefined && index !== String(value)) rejectAuth(coda, 'context', 'account-index', status)
        index = String(value)
      }
      visitor = visitorId(config.VISITOR_DATA) || visitor
      if (config.LOGGED_IN === true) {
        const key = accountKey(coda, config.DATASYNC_ID)
        if (key && hint && key !== hint) rejectAuth(coda, 'context', 'channel-context', status)
        hint = key || hint
      }
    }
  }
  return { index, visitor, hint }
}

// openWebSession has no ytcfg bridge. Read Music independently, using only
// this candidate's cookies. Missing optional hints cannot authorize a login.
async function context(coda: Coda, credentials: Credentials, selected: string | undefined, check: () => void) {
  const { cookie } = cookieLogin(coda, credentials)
  let html = '', status: number | undefined
  try {
    const response = await coda.net.fetch(origin + '/' + (selected === undefined ? '' : '?authuser=' + selected), {
      method: 'GET', headers: { Cookie: cookie }, cookies: false, redirect: 'error', timeout: 3500
    })
    check()
    status = response.status
    if (response.ok && !response.redirected && Number(response.headers.get('Content-Length')) <= 4 * 1024 * 1024) {
      html = await response.text()
    }
  } catch (e) {
    check()
    if (errorCode(e) === 'cancelled') fail(coda, 'cancelled')
    if (errorCode(e) === 'permission-denied') rejectAuth(coda, 'context', 'permission-denied')
  }
  check()
  if (status === 429) rejectAuth(coda, 'context', 'rate-limited', status)
  if (status === 401 || status === 403) rejectAuth(coda, 'context', 'api-denied', status)
  const { index, visitor, hint } = pageConfig(coda, html, selected, status)
  if (!html) trace(coda, 'context', 'unavailable', status)
  trace(coda, 'context', selected !== undefined ? 'url-index' : index !== undefined ? 'page-index' : 'default-index', status)
  if (index !== undefined) credentials.authUser = index
  if (hint) credentials.webHint = hint
  if (visitor) {
    credentials.visitor = visitor
    trace(coda, 'context', 'visitor-present')
  }
  return credentials
}

// Apple's name-only watcher can match the Google identity provider. Android
// exports only the named cookies for the initial site and cannot wait for all.
export const signIn: SignIn = async (coda, check) => {
  const android = String(coda.device.platform) === 'android'
  trace(coda, 'web', 'opened')
  let result
  try {
    result = await coda.ui.openWebSession(android ? {
      url: origin + '/',
      title: coda.i18n.text('login'),
      finish: { cookie: webCookies.slice() }
    } : {
      url: 'https://accounts.google.com/ServiceLogin?continue=' + encodeURIComponent('https://www.youtube.com/'),
      title: coda.i18n.text('return-to-youtube'),
      finish: { button: coda.i18n.text('finish-login') }
    })
  } catch (e) {
    check()
    const code = errorCode(e)
    if (code === 'cancelled') fail(coda, 'cancelled')
    if (code === 'permission-denied' || code === 'webview-unavailable' || code === 'page-lost') {
      return rejectAuth(coda, 'web', code)
    }
    return rejectAuth(coda, 'web', 'login-failed')
  }
  check()
  const selected = returnedIndex(coda, result?.url, android)
  trace(coda, 'web', 'returned')
  return context(coda, selectCookies(coda, result.cookies, false), selected, check)
}
