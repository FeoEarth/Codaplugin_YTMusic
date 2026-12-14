import type { Coda, CodaResponse } from '../sdk/coda'
import { type Credentials, bridgeFailure, fail, safeValue } from './session'
import { type Raw, errorCode } from './tree'

export const scope = 'https://www.googleapis.com/auth/youtube'
const endpoint = 'https://oauth2.googleapis.com'
const early = 120_000

export function checkClient(coda: Coda, input: Raw) {
  if (coda.device.platform !== 'macos') fail(coda, 'oauth-desktop')
  if (typeof input.clientId !== 'string' || !/^\d{1,30}[-a-z0-9]{1,160}\.apps\.googleusercontent\.com$/.test(input.clientId)
      || !safeValue(input.clientSecret)) fail(coda, 'oauth-client')
  return { client_id: input.clientId as string, client_secret: input.clientSecret }
}

async function send(coda: Coda, path: '/token' | '/revoke', form: Credentials) {
  let res: CodaResponse
  try {
    res = await coda.net.fetch(endpoint + path, {
      method: 'POST', form, timeout: 8000, cookies: false, redirect: 'error'
    })
  } catch (e) { return bridgeFailure(coda, e, 'network') }
  if (res.status === 429) fail(coda, 'rate-limited')
  if (res.status >= 500) fail(coda, 'network')
  if (path === '/revoke' && res.ok) return {}
  let data: Raw
  try { data = await res.json() } catch { return fail(coda, 'invalid-response') }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(coda, 'invalid-response')
  if (!res.ok || data.error) {
    coda.log.warn('YouTube Music OAuth HTTP', res.status)
    switch (data.error) {
      case 'invalid_grant': case 'invalid_token': return fail(coda, 'auth-required')
      case 'invalid_client': case 'unauthorized_client': return fail(coda, 'oauth-client')
      case 'access_denied': case 'invalid_scope': return fail(coda, 'forbidden')
      default: return fail(coda, 'oauth-failed')
    }
  }
  return data
}

function validAccess(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && /^[A-Za-z0-9._~+/-]+=*$/.test(value)
}

// Both grants use only Google's token endpoint. A refresh may omit the
// original scope and refresh token, but a code exchange must supply both.
export async function token(coda: Coda, input: Raw, grant: Credentials): Promise<Credentials> {
  const start = Date.now()
  const data = await send(coda, '/token', { ...checkClient(coda, input), ...grant })
  const renewing = grant.grant_type === 'refresh_token'
  const refresh = data.refresh_token === undefined && renewing ? grant.refresh_token : data.refresh_token
  const granted = data.scope === undefined && renewing ? input.scope : data.scope
  if (typeof granted !== 'string' || !granted.split(' ').includes(scope)) fail(coda, 'forbidden')
  if (!validAccess(data.access_token) || !safeValue(refresh) ||
      typeof data.token_type !== 'string' || !/^Bearer$/i.test(data.token_type) ||
      !Number.isInteger(data.expires_in) || data.expires_in <= 0 || data.expires_in > 86400) fail(coda, 'oauth-failed')
  return {
    kind: 'oauth', clientId: input.clientId, clientSecret: input.clientSecret, scope,
    access: data.access_token, refresh, expiresAt: String(start + data.expires_in * 1000),
    userid: renewing ? input.userid : ''
  }
}

export class OAuth {
  readonly kind = 'oauth'
  private current: Credentials
  private pending?: Promise<Credentials>
  private closed = false
  private invalid = false
  private pausedUntil = 0
  constructor(private coda: Coda, private original: Credentials) {
    checkClient(coda, original)
    if (original.scope !== scope || !validAccess(original.access) || !safeValue(original.refresh) ||
        !/^\d{1,14}$/.test(original.expiresAt) || Number(original.expiresAt) > Date.now() + 86400_000) {
      fail(coda, 'auth-required')
    }
    this.current = original
  }
  get snapshot() { return { ...this.current } }
  get userid() { return this.current.userid }
  matches(c: Credentials) {
    return c.kind === 'oauth' && this.userid === c.userid && this.current.clientId === c.clientId &&
      this.current.clientSecret === c.clientSecret && this.current.scope === c.scope &&
      [this.current, this.original].some(old => c.refresh === old.refresh && c.access === old.access && c.expiresAt === old.expiresAt)
  }
  // Keep the last host snapshot only until it acknowledges a token rotation.
  acknowledge(snapshot: Credentials) { this.original = snapshot }
  close() { this.closed = true }
  async revoke() {
    this.close()
    await send(this.coda, '/revoke', { token: this.current.refresh })
  }
  // Coalesce host maintenance and in-flight reads for this exact grant only.
  async credentials(rejected?: string): Promise<Credentials> {
    if (this.closed) fail(this.coda, 'cancelled')
    if (this.invalid) fail(this.coda, 'auth-required')
    if (Date.now() < this.pausedUntil) fail(this.coda, 'rate-limited')
    if (this.pending) return this.pending
    const before = this.current
    if (rejected !== before.access && Number(before.expiresAt) > Date.now() + early) return before
    const renewal = token(this.coda, before, { grant_type: 'refresh_token', refresh_token: before.refresh })
      .then(next => {
        if (this.closed) return fail(this.coda, 'cancelled')
        return this.current = next
      }, e => {
        if (this.closed) fail(this.coda, 'cancelled')
        if (errorCode(e) === 'auth-required') this.invalid = true
        if (errorCode(e) === 'rate-limited') this.pausedUntil = Date.now() + 30_000
        throw e
      })
    this.pending = renewal
    try { return await renewal }
    finally { this.pending = undefined }
  }
  async update(snapshot: Credentials) {
    const next = await this.credentials()
    const nextCheckSeconds = Math.max(60, Math.floor((Number(next.expiresAt) - Date.now() - early) / 1000))
    return { nextCheckSeconds, ...(Object.keys(next).some(k => next[k] !== snapshot[k]) ? { credentials: next } : {}) }
  }
}
