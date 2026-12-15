import type { Coda, CodaResponse, FetchInit } from '../sdk/coda'
import { PlayerHints } from './player-context'
import { PlayerConfigs, webPlayer } from './player-config'
import { playerTTL } from './delivery'
import { mediaURL, redirectCodes } from './media-url'
import type { OAuth } from './oauth'
import { type CookieLogin, visitorId } from './session'
import { statusCode } from './diagnostics'
import { type Raw, rows, str, errorCode } from './tree'

export const origin = 'https://music.youtube.com'
const webOrigin = 'https://www.youtube.com'
const androidAgent = 'Coda Android'
const guestAPI = 'https://youtubei.googleapis.com'
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
type Read = 'web-player' | 'music/get_queue' | 'browse' | 'search' | 'music/get_search_suggestions' | 'next' | 'player'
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

// Native requests and timers belong to one invocation. Android can remove both
// on cancel without settling the JS promise. Share data, never that promise.
type Entry = { until: number, data?: Raw, completed: number }
type ReadOptions = { fresh?: boolean, timed?: boolean, cursor?: string, deadline?: number, cache?: 'home' | 'directory' | 'preview' }
export class Client {
  private entries = new Map<string, Entry>()
  private hints = new PlayerHints()
  private configs = new PlayerConfigs()
  private players = new Map<string, Entry>()
  private readonly nonces = new Map<string, { value: string, until: number }>()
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
  get canUseWeb() { return !this.login || this.login.kind === 'cookie' && this.login.parentDomain }
  playerConfig(data: Raw) { return this.configs.forResponse(data) }
  fail(code: string, details?: Record<string, number | string>): never {
    throw this.coda.sources.error(code, this.text(code), details)
  }
  check() { if (this.disposed) this.fail('cancelled') }
  requireUser() { this.check(); if (!this.user) this.fail('auth-required') }
  dispose() {
    this.disposed = true
    this.login = undefined
    this.visitor = ''
    this.invalidate()
  }
  invalidate() { this.entries.clear(); this.players.clear(); this.hints.clear(); this.nonces.clear() }

  async read(path: Read, body: Raw, options: ReadOptions = {}): Promise<Raw> {
    this.check()
    const key = JSON.stringify([path, body, options.cursor, !!options.timed])
    const home = options.cache === 'home'
    const directory = options.cache === 'directory'
    const group = !!options.cache
    const web = path === 'web-player'
    const player = path === 'player' || web
    const entries = player ? this.players : this.entries
    const windowMs = group ? 1500 : player ? 600 : 200
    const hit = entries.get(key)
    if (hit && hit.until > Date.now()) {
      if (hit.data && (!options.fresh || home && Date.now() - hit.completed < 1000)) {
        entries.delete(key)
        entries.set(key, hit)
        return hit.data
      }
      if (!hit.data && (!options.fresh || home)) {
        // A follower owns its timers. Give a healthy read a short opportunity
        // to publish, then issue an independent read even if the owner vanished.
        const delay = group ? 100 : player ? 30 : 50
        for (let n = 0; n < windowMs / delay; n++) {
          await wait(delay)
          this.check()
          const published = entries.get(key)
          if (!published || published.until <= Date.now()) break
          if (published.data) return published.data
        }
      }
    }
    const entry: Entry = { until: Date.now() + windowMs, completed: 0 }
    entries.delete(key)
    entries.set(key, entry)
    if (entries.size > (player ? 4 : 10)) entries.delete(entries.keys().next().value!)
    try {
      // Snapshot once for the body, headers and eventual media URL. Keep
      // cached selections paired with the request that produced them.
      const config = web ? webPlayer : this.configs.current()
      const { signatureTimestamp } = config
      const payload = player && signatureTimestamp
        ? { ...body, playbackContext: { contentPlaybackContext: { signatureTimestamp } } }
        : body
      const result = await this.post(path, payload, false, !!options.timed, options.cursor, options.deadline, config.clientVersion)
      this.check()
      const receivedAt = Date.now()
      // Even if a transport reuses its parsed JSON object, every completed
      // player request needs a distinct identity for version and expiry.
      const data = player ? { ...result.data } : result.data
      const owner = entries.get(key) === entry
      if (!options.timed) {
        const valid = !player || data.playabilityStatus?.status === 'OK' && data.videoDetails?.videoId === body.videoId
        this.configs.observe(data, config, player, !web && owner && valid, receivedAt)
      }
      if (owner) {
        entry.data = data
        entry.completed = receivedAt
        const ttl = player ? playerTTL(data) : directory ? 300_000 : home ? 120_000 : 45_000
        // The iOS player cannot notify a plugin when its URL fails to open.
        // On Android keep this shorter than the host's 15s answer cache.
        const platform = String(this.coda.device.platform)
        const reuse = platform === 'ios' ? 8000 : platform === 'android' ? 10_000 : Infinity
        entry.until = entry.completed + (player ? Math.min(ttl, reuse) : ttl)
        if (!options.timed && !web) this.updateVisitor(data)
        if (!options.timed && (path === 'search' || path === 'music/get_queue' || path === 'next' || path === 'browse')) {
          this.hints.remember(data)
        }
      }
      return data
    } catch (e) {
      if (entries.get(key) === entry) entries.delete(key)
      throw e
    }
  }

  private updateVisitor(data: Raw) {
    const visitor = visitorId(data.responseContext?.visitorData)
    if (visitor) this.visitor = visitor
  }

  player(videoId: string, fresh = false, deadline = Date.now() + 12_000, web = false) {
    if (web) {
      if (!this.canUseWeb) this.fail('auth-required')
      return this.read('web-player', { videoId, isAudioOnly: true }, { fresh, deadline })
    }
    const params = this.hints.get(videoId)
    return this.read('player', { videoId, isAudioOnly: true, ...(params && { params }) }, { fresh, deadline })
  }

  retirePlayer(target: Raw | string) {
    let previous: Raw | undefined
    for (const [key, entry] of this.players) {
      if (typeof target === 'string' ? entry.data?.videoDetails?.videoId === target : entry.data === target) {
        previous = entry.data
        this.players.delete(key)
      }
    }
    return previous
  }

  // Only the already selected, validated media address is accepted here.
  // Use the host's ordinary media headers. Never forward account headers.
  async mediaRange(url: string, deadline: number, start: number, length: number) {
    if (!mediaURL(url)) this.fail('invalid-response')
    const android = String(this.coda.device.platform) === 'android'
    const ios = this.coda.device.platform === 'ios'
    const headers: Record<string, string> = { Range: 'bytes=' + start + '-' + (start + length - 1) }
    if (ios) Object.assign(headers, { Accept: '*/*', 'Accept-Encoding': 'identity', 'Icy-MetaData': '1' })
    return this.request(url, { method: 'GET', redirect: 'manual', ...(android && { userAgent: androidAgent }),
      headers }, false, Math.min(deadline, Date.now() + (ios ? 2000 : 3500)))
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
    if (path !== 'account/accounts_list') this.updateVisitor(result.data)
    // Keep the last server-issued hint with this isolated candidate so the
    // host's subsequent getProfile call starts with the same context.
    if (this.login?.kind === 'cookie' && this.visitor) this.login.visitor = this.visitor
    return result
  }

  async write(path: Write, body: Raw) {
    this.requireUser()
    try {
      const { data } = await this.post(path, body, true, false)
      this.updateVisitor(data)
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
    const site = target === webOrigin ? webOrigin : origin
    const headers: Record<string,string> = { Origin: site }
    if (bearer && target === origin) {
      headers.Authorization = 'Bearer ' + bearer
      headers['X-Goog-Request-Time'] = String(Math.floor(Date.now() / 1000))
    } else if (this.login?.kind === 'cookie' && (target === origin || target === webOrigin && this.login.parentDomain)) {
      const t = Math.floor(Date.now() / 1000)
      const digest = this.coda.crypto.sha1(t + ' ' + this.login.secret + ' ' + site, 'hex')
      headers.Authorization = 'SAPISIDHASH ' + t + '_' + digest
      headers.Cookie = this.login.cookie
      headers['X-Goog-AuthUser'] = this.login.authUser
      headers['X-Origin'] = site
      headers['X-Goog-Api-Format-Version'] = '1'
      headers.Referer = site + '/'
    }
    return headers
  }

  private async fetch(url: string, init: FetchInit, timeout: number) {
    // Also bound a lost native callback when the invocation is still running.
    let timer: ReturnType<typeof setTimeout> | undefined
    const watchdog = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(this.coda.sources.error('timeout', this.text('timeout'), { code: 821 })), timeout + 300)
    })
    try {
      return await Promise.race([
        this.coda.net.fetch(url, { ...init, timeout, cookies: false,
          redirect: init.redirect === 'manual' && mediaURL(url) ? 'manual' : 'error' }), watchdog
      ])
    } finally { if (timer !== undefined) clearTimeout(timer) }
  }

  private async request(url: string, init: FetchInit, retry: boolean, deadline = Infinity): Promise<CodaResponse> {
    for (let attempt = 0; ; attempt++) {
      this.check()
      const now = Date.now()
      if (this.pausedUntil > now || this.nextSlot - now > 3000) this.fail('rate-limited')
      const slot = Math.max(now, this.nextSlot)
      this.nextSlot = slot + 90
      if (slot > now) await wait(slot - now)
      this.check()
      if (Date.now() < this.pausedUntil) this.fail('rate-limited')
      const timeout = Math.min(7000, deadline - Date.now())
      if (timeout < 250) this.fail('timeout', { code: 822 })
      let res: CodaResponse
      try {
        res = await this.fetch(url, init, timeout)
      } catch (e) {
        this.check()
        const code = errorCode(e)
        if (code === 'cancelled') this.fail(code)
        // A host grant is a user decision. Never retry it or change origins.
        if (code === 'permission-denied') {
          // Tag the actual request locally. Never forward a bridge exception,
          // URL, or reported status as evidence of a service response.
          const target = url.startsWith(webOrigin + '/') ? 'web' : url.startsWith(origin + '/') ? 'music' :
            url.startsWith(guestAPI + '/') ? 'guest' : 'other'
          this.fail('permission-denied', { target })
        }
        if (code === 'timeout') this.fail('timeout', { code: 821 })
        if (retry && !attempt) { await wait(350); continue }
        this.fail('network')
      }
      this.check()
      if (res.ok || init.redirect === 'manual' && redirectCodes.includes(res.status)) return res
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

  private async post(path: Read | Proof | Write, body: Raw, write: boolean, timed: boolean, cursor?: string, deadline?: number,
    musicVersion?: string) {
    // The mobile lyric renderer is public. No account data is sent for that request.
    // The channel switcher is a YouTube WEB operation, not a Music menu.
    // Only a verified YouTube parent-domain snapshot can be sent to www.
    const web = path === 'web-player'
    const switcher = path === 'account/accounts_list'
    const parent = (switcher || web) && this.login?.kind === 'cookie' && this.login.parentDomain
    const target = !this.login || timed ? guestAPI : parent ? webOrigin : origin
    // Keep account proofs and writes independent of playback metadata.
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const version = timed ? '7.21.50' : switcher ? '2.' + day + '.00.00' : musicVersion ?? '1.' + day + '.01.00'
    const clientName = timed ? 'ANDROID_MUSIC' : switcher || web ? 'WEB' : 'WEB_REMIX'
    const client: Raw = { clientName, clientVersion: version, hl: this.language }
    const oauth = this.login?.kind === 'oauth' && !timed ? this.login : undefined
    const access = oauth ? (await oauth.credentials()).access : undefined
    this.check()
    if (this.visitor && !timed && !web) client.visitorData = this.visitor
    if (cursor && !/^[a-zA-Z0-9_%=+./-]+$/.test(cursor)) this.fail('pagination')
    const encoded = cursor?.replace(/\+/g, '%2B')
    const query = encoded ? '&ctoken=' + encoded + '&continuation=' + encoded : ''
    const send = async (bearer?: string) => {
      const headers = this.headers(target, bearer)
      if (web) headers.Origin = webOrigin
      headers['X-YouTube-Client-Name'] = timed ? '21' : switcher || web ? '1' : '67'
      headers['X-YouTube-Client-Version'] = version
      if (client.visitorData) headers['X-Goog-Visitor-Id'] = client.visitorData
      const res = await this.request(target + '/youtubei/v1/' + (web ? 'player' : path) + '?prettyPrint=false' + query, {
        method: 'POST', headers,
        ...((path === 'player' || web) && String(this.coda.device.platform) === 'android' && { userAgent: androidAgent }),
        json: { ...body, context: { client, ...(headers.Cookie && { user: {} }) } }
      }, !write && !web, deadline)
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
    // A refusal may itself say LOGIN_REQUIRED. Preserve its verification
    // reason, but never deliver a guest success to a signed-in session.
    const refusal = (path === 'player' || web) && str(data.playabilityStatus?.status) && data.playabilityStatus.status !== 'OK'
    if (this.login && !timed && !refusal && (web ? signedIn(data) !== true : signedIn(data) === false)) {
      this.fail('auth-required', { status, reason: 'session-guest' })
    }
    if (rows(data.alerts).some(a => a.alertRenderer?.type === 'ERROR')) {
      this.fail(write ? 'write-failed' : 'not-found', { status, reason: 'alert' })
    }
    return result
  }

  playbackNonce(binding?: string, expires = Infinity): string {
    // A new nonce alone would change Android's URL-based resource identity.
    // Keep only a digest and the nonce, never an address or a media grant.
    const key = binding && this.coda.crypto.sha256(binding, 'hex')
    const prior = key ? this.nonces.get(key) : undefined
    if (prior && prior.until > Date.now()) return prior.value
    const value = this.coda.codec.base64.encode(this.coda.crypto.randomBytes(12), { url: true })
    if (key && /^[\da-f]{64}$/i.test(key)) {
      this.nonces.set(key, { value, until: Math.min(expires - 60_000, Date.now() + 120_000) })
      if (this.nonces.size > 8) this.nonces.delete(this.nonces.keys().next().value!)
    }
    return value
  }

  async report(url: string, cpn = this.playbackNonce(), web = false) {
    this.requireUser()
    if (!/^https:\/\/(?:music|s)\.youtube\.com\/api\/stats\/playback\?[^\s#\\]+$/.test(url)) this.fail('unsupported')
    await this.request(url, { headers: { Origin: web ? webOrigin : origin }, query: { cpn, c: web ? 'WEB' : 'WEB_REMIX', ver: '2' } }, false)
  }
}
