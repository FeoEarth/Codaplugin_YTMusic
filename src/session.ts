import type { Coda, Cookie } from '../sdk/coda'
import { rejectAuth, trace } from './diagnostics'
import { type Raw, errorCode } from './tree'

export type Credentials = Record<string, string>
export type CookieLogin = {
  kind: 'cookie', userid: string, cookie: string, secret: string, authUser: string, visitor?: string, parentDomain: boolean
}

const pairs = [
  ['SAPISID', 'SID'],
  ['__Secure-3PAPISID', '__Secure-3PSID'],
  ['__Secure-1PAPISID', '__Secure-1PSID']
]
// On Android *any* of these names can close the WebView. Never request
// preference, visitor, consent or other cookies issued to a signed-out page.
export const webCookies = [...pairs.flat(), 'HSID', 'SSID', 'APISID']
const allowed = [...webCookies, 'SIDCC', '__Secure-1PSIDTS', '__Secure-3PSIDTS', '__Secure-1PSIDCC', '__Secure-3PSIDCC']
const maxCookieBytes = 16384

export function fail(coda: Coda, code: string): never {
  throw coda.sources.error(code, coda.i18n.text(code))
}

// Never surface a native exception, a file name, a JSON parser excerpt or a provider error.
export function bridgeFailure(coda: Coda, e: unknown, fallback: string): never {
  const code = errorCode(e)
  return fail(coda, code === 'cancelled' || code === 'permission-denied' ? code : fallback)
}

export function safeValue(value: unknown): value is string {
  return typeof value === 'string' && /^[\x21-\x7e]{1,4096}$/.test(value) && !/[",;\\]/.test(value)
}

export function visitorId(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z0-9_.%+=/-]{1,2048}$/.test(value) ? value : ''
}

export function cookieLogin(coda: Coda, credentials: Credentials): CookieLogin {
  // The earliest sessions had no pair name and always used the 3P pair.
  const { api, sid, userid, authUser = '0', pair = '__Secure-3PAPISID', kind = 'cookie', companions } = credentials
  const names = pairs.find(p => p[0] === pair)
  if (kind !== 'cookie' || typeof authUser !== 'string' || !/^[0-9]$/.test(authUser) ||
      !names || !safeValue(api) || !safeValue(sid)) fail(coda, 'auth-required')
  const parts = [names[0] + '=' + api, names[1] + '=' + sid]
  if (companions !== undefined) {
    if (typeof companions !== 'string' || companions.length > maxCookieBytes) fail(coda, 'auth-required')
    let extra: Raw
    try { extra = JSON.parse(companions) } catch { fail(coda, 'auth-required') }
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) fail(coda, 'auth-required')
    for (const name of Object.keys(extra)) {
      if (!allowed.includes(name) || names.includes(name) || !safeValue(extra[name])) fail(coda, 'auth-required')
      parts.push(name + '=' + extra[name])
    }
  }
  const cookie = parts.join('; ')
  if (cookie.length > maxCookieBytes) fail(coda, 'auth-required')
  // Older saved sessions did not record the domain. Never widen their scope.
  return { kind, userid, authUser, secret: api, cookie, visitor: visitorId(credentials.visitor),
    parentDomain: credentials.cookieScope === 'youtube.com' }
}

function youtube(c: Raw) {
  return typeof c.domain === 'string' && /^\.?(music\.)?youtube\.com$/i.test(c.domain)
}

function scoped(c: Raw) {
  return !(c.hostOnly === true && !/^music\./i.test(c.domain)) &&
    (c.path === undefined || c.path === '/') && c.secure !== false && c.partitionKey == null && c.partitioned !== true
}

function current(c: Raw, fromFile: boolean) {
  const expiry = c.expirationDate ?? c.expires
  if (expiry == null || expiry === -1 || c.session === true && expiry === 0) return true
  if (typeof expiry !== 'number' || !Number.isFinite(expiry)) return false
  if (!fromFile && expiry >= 1e11) return expiry > Date.now()
  return expiry > Date.now() / 1000 && expiry < 1e11
}

// Files must be YouTube-only exports. The WebView can also return IdP cookies.
// Build one validated snapshot. Never mix domains, stores or partition keys.
export function selectCookies(coda: Coda, input: Cookie[], fromFile: boolean, authUser = 0): Credentials {
  function invalid(conflict = false): never {
    if (fromFile) fail(coda, 'session-file')
    return rejectAuth(coda, 'cookies', conflict ? 'cookie-conflict' : 'missing-cookie')
  }
  if (!Number.isInteger(authUser) || authUser < 0 || authUser > 9) invalid(true)
  if (!Array.isArray(input) || !input.length || fromFile && input.length > 128) invalid()
  const values = new Map<string, Raw>()
  for (const row of input as Raw[]) {
    if (!row || typeof row !== 'object' || !youtube(row)) {
      if (fromFile) invalid()
      continue
    }
    if (!allowed.includes(row.name) || !scoped(row) || !current(row, fromFile)) continue
    if (!safeValue(row.value) || values.has(row.name)) invalid(true)
    values.set(row.name, row)
  }
  for (const [pair, name] of pairs) {
    const api = values.get(pair), sid = values.get(name)
    if (!api || !sid) continue
    const sameScope = (row: Raw) => row.domain === api.domain && row.storeId === api.storeId
    if (!sameScope(sid)) invalid(true)
    const credentials: Credentials = { kind: 'cookie', pair, api: api.value, sid: sid.value, authUser: String(authUser) }
    // Every retained companion must match this pair's exact domain and store.
    if (/^\.?youtube\.com$/i.test(api.domain)) credentials.cookieScope = 'youtube.com'
    const extra: Credentials = {}
    for (const [key, row] of values) {
      if (key === pair || key === name) continue
      if (row.storeId !== api.storeId) invalid(true)
      if (sameScope(row)) extra[key] = row.value
    }
    if (Object.keys(extra).length) credentials.companions = JSON.stringify(extra)
    try { cookieLogin(coda, credentials) } catch { invalid(true) }
    trace(coda, 'cookies', credentials.companions ? 'companions' : 'paired')
    return credentials
  }
  return invalid()
}
