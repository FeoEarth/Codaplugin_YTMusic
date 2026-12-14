import type { Coda, CodaResponse, FetchInit } from '../sdk/coda'
import type { OAuth } from './oauth'
import { type CookieLogin, visitorId } from './session'
import { statusCode } from './diagnostics'
import { type Raw, rows, str, errorCode } from './tree'

export const origin = 'https://music.youtube.com'
const guestAPI = 'https://youtubei.googleapis.com'
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
type Read = 'music/get_queue' | 'browse' | 'search' | 'music/get_search_suggestions' | 'next' | 'player'
type Proof = 'account/account_menu' | 'account/accounts_list' | 'browse'
type Write = 'playlist/create' | 'playlist/delete' | 'browse/edit_playlist' |
  'like/like' | 'like/removelike' | 'subscription/subscribe' | 'subscription/unsubscribe'
export type Login = CookieLogin | OAuth

export function signedIn(data: Raw): boolean | undefined {
  const context = data.responseContext
  const feedback = rows(context?.serviceTrackingParams).filter(x => x.service === 'GFEEDBACK')
  const flags = feedback.flatMap(x => rows(x.params)).filter(p => p.key === 'logged_in')
  const loggedOut = context?.mainAppWebResponseContext?.loggedOut
  // Explicit negatives always override a conflicting positive marker.
  if (loggedOut === true || loggedOut === 'true' || flags.some(p => ['0', 0, false, 'false'].includes(p.value))) return false
  if (loggedOut === false || flags.some(p => p.value === '1' || p.value === 1)) return true
}

function failure(status: number) {
  switch (status) {
    case 401: return 'auth-required'
    case 403: return 'forbidden'
    case 404: case 410: return 'not-found'
    case 429: return 'rate-limited'
    case 451: return 'region-blocked'
    default: return status >= 500 ? 'network' : 'invalid-response'
  }
}

// A client belongs to exactly one session. Disposal invalidates even reads already
// awaiting native I/O. A cancelled QuickJS invocation may never get a callback,
// so pending entries are leased and no request waits on an unbounded queue.
export class Client {
  private entries = new Map<string, { until: number, value: Promise<Raw> }>()
  private visitor = ''
  private nextSlot = 0
  private pausedUntil = 0
  private disposed = false
  readonly language: string
  readonly text: (key: string) => string
  constructor(readonly coda: Coda, private login?: Login) {
    if (login?.kind === 'cookie') this.visitor = login.visitor || ''
    const lang = coda.i18n.language()
    this.language = /^zh/i.test(lang) ? (/Hant|TW|HK/i.test(lang) ? 'zh-TW' : 'zh-CN') : 'en'
    this.text = key => coda.i18n.text(key)
  }

  get user() { return this.login?.userid }
  fail(code: string, details?: Record<string, number | string>): never {
    throw this.coda.sources.error(code, this.text(code), details)
  }
  check() { if (this.disposed) this.fail('cancelled') }
  requireUser() { this.check(); if (!this.user) this.fail('auth-required') }
  dispose() {
    this.disposed = true
    this.login = undefined
    this.visitor = ''
    this.entries.clear()
  }
  invalidate() { this.entries.clear() }

  async read(path: Read, body: Raw, options: { fresh?: boolean, timed?: boolean, cursor?: string } = {}): Promise<Raw> {
    this.check()
    const key = JSON.stringify([path, body, options.cursor, !!options.timed])
    const hit = this.entries.get(key)
    if (!options.fresh && hit && hit.until > Date.now()) return hit.value
    const value = this.post(path, body, false, !!options.timed, options.cursor).then(result => result.data)
    const entry = { until: Date.now() + 12_000, value }
    this.entries.delete(key)
    this.entries.set(key, entry)
    if (this.entries.size > 8) this.entries.delete(this.entries.keys().next().value!)
    try {
      const result = await value
      entry.until = Date.now() + (path === 'player' ? 12_000 : 45_000)
      return result
    } catch (e) {
      if (this.entries.get(key) === entry) this.entries.delete(key)
      throw e
    }
  }

  browse(browseId: string, params?: string, fresh = false) {
    if (!browseId) this.fail('not-found')
    return this.read('browse', params ? { browseId, params } : { browseId }, { fresh })
  }

  // Account proofs are uncached and expose the actual HTTP status separately
  // from an InnerTube error in a successful transport response.
  async verify(path: Proof, body: Raw) {
    const result = await this.post(path, body, false, false)
    this.check()
    // Keep the last server-issued hint with this isolated candidate so the
    // host's subsequent getProfile call starts with the same context.
    if (this.login?.kind === 'cookie' && this.visitor) this.login.visitor = this.visitor
    return result
  }

  async write(path: Write, body: Raw) {
    this.requireUser()
    try {
      const { data } = await this.post(path, body, true, false)
      if (data.status && data.status !== 'STATUS_SUCCEEDED') this.fail('write-failed')
      if (path === 'playlist/create') {
        if (!str(data.playlistId)) this.fail('write-failed')
      } else if (path.startsWith('like/') || path.startsWith('subscription/')) {
        const acknowledged = rows(data.actions).length || rows(data.frameworkUpdates?.entityBatchUpdate?.mutations).length
        if (!acknowledged && data.status !== 'STATUS_SUCCEEDED') this.fail('write-failed')
      } else if (data.status !== 'STATUS_SUCCEEDED') this.fail('write-failed')
      return data
    } finally {
      // A failed transport doesn't tell us whether the service applied a write.
      this.invalidate()
    }
  }

  private headers(target: string, bearer?: string) {
    const headers: Record<string,string> = { Origin: origin }
    if (bearer && target === origin) {
      headers.Authorization = 'Bearer ' + bearer
      headers['X-Goog-Request-Time'] = String(Math.floor(Date.now() / 1000))
    } else if (this.login?.kind === 'cookie' && target === origin) {
      const t = Math.floor(Date.now() / 1000)
      const digest = this.coda.crypto.sha1(t + ' ' + this.login.secret + ' ' + origin, 'hex')
      headers.Authorization = 'SAPISIDHASH ' + t + '_' + digest
      headers.Cookie = this.login.cookie
      headers['X-Goog-AuthUser'] = this.login.authUser
      headers['X-Origin'] = origin
      headers['X-Goog-Api-Format-Version'] = '1'
      headers.Referer = origin + '/'
    }
    return headers
  }

  private async request(url: string, init: FetchInit, retry: boolean): Promise<CodaResponse> {
    for (let attempt = 0; ; attempt++) {
      this.check()
      const now = Date.now()
      if (this.pausedUntil > now || this.nextSlot - now > 3000) this.fail('rate-limited')
      const slot = Math.max(now, this.nextSlot)
      this.nextSlot = slot + 90
      if (slot > now) await wait(slot - now)
      this.check()
      if (Date.now() < this.pausedUntil) this.fail('rate-limited')
      let res: CodaResponse
      try {
        res = await this.coda.net.fetch(url, { ...init, timeout: 7000, cookies: false, redirect: 'error' })
      } catch (e) {
        this.check()
        const code = errorCode(e)
        if (code === 'cancelled' || code === 'permission-denied') this.fail(code)
        if (retry && !attempt) { await wait(350); continue }
        this.fail('network')
      }
      this.check()
      if (res.ok) return res
      if (res.status === 429) {
        const delay = res.headers.get('Retry-After')
        const until = Number(delay) > 0 ? Date.now() + Number(delay) * 1000 : Date.parse(delay || '')
        this.pausedUntil = Math.max(Date.now() + 1000, until || Date.now() + 30000)
      }
      if (retry && !attempt && res.status >= 500) { await wait(400); continue }
      const status = statusCode(res.status)
      if (!status) this.fail('invalid-response')
      this.coda.log.warn('YouTube Music HTTP', status)
      this.fail(failure(status), { status })
    }
  }

  private async post(path: Read | Proof | Write, body: Raw, write: boolean, timed: boolean, cursor?: string) {
    // The mobile lyric renderer is public. No account data is sent for that request.
    const target = this.login && !timed ? origin : guestAPI
    const version = timed ? '7.21.50' : '1.' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.01.00'
    const client: Raw = { clientName: timed ? 'ANDROID_MUSIC' : 'WEB_REMIX', clientVersion: version, hl: this.language }
    const oauth = this.login?.kind === 'oauth' && !timed ? this.login : undefined
    const access = oauth ? (await oauth.credentials()).access : undefined
    this.check()
    if (this.visitor && !timed) client.visitorData = this.visitor
    if (cursor && !/^[a-zA-Z0-9_%=+./-]+$/.test(cursor)) this.fail('pagination')
    const query = cursor ? '&ctoken=' + cursor + '&continuation=' + cursor : ''
    const send = async (bearer?: string) => {
      const headers = this.headers(target, bearer)
      headers['X-YouTube-Client-Name'] = timed ? '21' : '67'
      headers['X-YouTube-Client-Version'] = version
      if (client.visitorData) headers['X-Goog-Visitor-Id'] = client.visitorData
      const res = await this.request(target + '/youtubei/v1/' + path + '?prettyPrint=false' + query, {
        method: 'POST', headers, json: { ...body, context: { client, ...(headers.Cookie && { user: {} }) } }
      }, !write)
      const status = statusCode(res.status)
      if (!status) this.fail('invalid-response')
      let data: Raw
      try { data = await res.json() } catch {
        this.check()
        this.fail('invalid-response', { status, reason: 'bad-json' })
      }
      this.check()
      if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length) {
        this.fail('invalid-response', { status })
      }
      if (data.error) {
        const code = data.error.code
        const apiStatus = statusCode(typeof code === 'string' && /^\d{3}$/.test(code) ? Number(code) : code)
        if (apiStatus) this.fail(failure(apiStatus), { status, apiStatus })
        const name = data.error.status
        if (name === 'UNAUTHENTICATED' || name === 'PERMISSION_DENIED') {
          this.fail(name === 'UNAUTHENTICATED' ? 'auth-required' : 'forbidden', { status, apiStatus: name })
        }
        this.fail('invalid-response', { status })
      }
      return { data, status }
    }
    let result
    try { result = await send(access) }
    catch (e) {
      if (write || !oauth || errorCode(e) !== 'auth-required') throw e
      this.check()
      result = await send((await oauth.credentials(access)).access)
    }
    const { data, status } = result
    if (this.login && !timed && signedIn(data) === false) {
      this.fail('auth-required', { status, reason: 'session-guest' })
    }
    if (rows(data.alerts).some(a => a.alertRenderer?.type === 'ERROR')) {
      this.fail(write ? 'write-failed' : 'not-found', { status, reason: 'alert' })
    }
    const visitor = visitorId(data.responseContext?.visitorData)
    if (!timed && visitor) this.visitor = visitor
    return result
  }

  async report(url: string) {
    this.requireUser()
    if (!/^https:\/\/(?:music|s)\.youtube\.com\/api\/stats\/playback\?[^\s#\\]+$/.test(url)) this.fail('unsupported')
    const cpn = this.coda.codec.base64.encode(this.coda.crypto.randomBytes(12), { url: true })
    await this.request(url, { headers: { Origin: origin }, query: { cpn, c: 'WEB_REMIX', ver: '2' } }, false)
  }
}
