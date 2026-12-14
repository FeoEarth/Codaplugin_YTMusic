import type { Coda, Cookie } from '../sdk/coda'
import { type Raw, errorCode } from './tree'

export type Credentials = Record<string, string>
export type CookieLogin = { kind: 'cookie', userid: string, cookie: string, secret: string, authUser: string }
const pairs = [
  ['__Secure-3PAPISID', '__Secure-3PSID'],
  ['__Secure-1PAPISID', '__Secure-1PSID'],
  ['SAPISID', 'SID']
]
export const webCookies = pairs.flat()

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

export function cookieLogin(coda: Coda, credentials: Credentials): CookieLogin {
  const { api, sid, userid, authUser = '0', pair = pairs[0][0], kind = 'cookie' } = credentials
  const names = pairs.find(p => p[0] === pair)
  if (kind !== 'cookie' || typeof authUser !== 'string' || !/^[0-9]$/.test(authUser) ||
      !names || !safeValue(api) || !safeValue(sid)) fail(coda, 'auth-required')
  return { kind, userid, authUser, secret: api, cookie: names[0] + '=' + api + '; ' + names[1] + '=' + sid }
}

function youtube(c: Raw) {
  return typeof c.domain === 'string' && /^\.?(music\.)?youtube\.com$/i.test(c.domain)
}

function scoped(c: Raw) {
  return !(c.hostOnly === true && !/^music\./i.test(c.domain)) &&
    (c.path === undefined || c.path === '/') && c.secure !== false
}

function current(c: Raw) {
  const expiry = c.expirationDate ?? c.expires
  if (expiry == null || expiry === -1 || c.session === true && expiry === 0) return true
  return typeof expiry === 'number' && expiry > Date.now() / 1000 && expiry < 1e11
}

// Files must be YouTube-only exports. A WebView can also return IdP cookies,
// which are ignored. Never mix names, profiles or domains to construct a pair.
export function selectCookies(coda: Coda, input: Cookie[], fromFile: boolean, authUser = 0): Credentials {
  const invalid = fromFile ? 'session-file' : 'auth-required'
  if (!Number.isInteger(authUser) || authUser < 0 || authUser > 9) fail(coda, invalid)
  if (!Array.isArray(input) || !input.length || fromFile && input.length > 128) fail(coda, invalid)
  const values = new Map<string, Raw>()
  for (const row of input as Raw[]) {
    if (!row || typeof row !== 'object' || !youtube(row)) {
      if (fromFile) fail(coda, invalid)
      continue
    }
    if (!pairs.some(pair => pair.includes(row.name))) continue
    if (!scoped(row) || !current(row)) continue
    if (!safeValue(row.value) || values.has(row.name)) fail(coda, invalid)
    values.set(row.name, row)
  }
  for (const [pair, name] of pairs) {
    const api = values.get(pair), sid = values.get(name)
    if (api && sid && api.domain === sid.domain && api.storeId === sid.storeId &&
        api.partitionKey == null && sid.partitionKey == null) {
      return { kind: 'cookie', pair, api: api.value, sid: sid.value, authUser: String(authUser) }
    }
  }
  return fail(coda, invalid)
}
