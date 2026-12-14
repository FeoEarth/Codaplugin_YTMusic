import type { Capabilities, Coda } from '../sdk/coda'
import { Client, type Login } from './client'
import { identity } from './identity'
import { OAuth } from './oauth'
import { type Credentials, cookieLogin, fail } from './session'
import { type Raw, errorCode, str } from './tree'

export type SignIn = (coda: Coda, check: () => void) => Promise<Credentials>

export function authentication(coda: Coda, signIn: SignIn, replace: (login?: Login) => void) {
  let sequence = 0
  let active: Login | undefined
  let verifying: Client | undefined
  function cancel() {
    sequence++
    verifying?.dispose()
    verifying = undefined
  }
  function change(next?: Login) {
    cancel()
    if (active?.kind === 'oauth' && active !== next) active.close()
    active = next
    replace(next)
  }
  function session(c: Credentials, initial = false): Login {
    if (!initial && !str(c.userid)) return fail(coda, 'auth-required')
    if (c.kind !== 'oauth') return cookieLogin(coda, c)
    if (!initial && active?.kind === 'oauth' && active.matches(c)) return active
    return new OAuth(coda, c)
  }
  // The host also queries inactive accounts. Never install those credentials here.
  async function account(login: Login, initial = false, webHint?: string) {
    const api = new Client(coda, login)
    if (initial) verifying = api
    try { return await identity(api, initial, webHint) }
    finally {
      api.dispose()
      if (verifying === api) verifying = undefined
    }
  }
  const auth: NonNullable<Capabilities['auth@1']> = {
    async webLogin() {
      cancel()
      const ticket = sequence
      const check = () => { if (sequence !== ticket) fail(coda, 'cancelled') }
      try {
        const { webHint, ...credentials } = await signIn(coda, check)
        check()
        const login = session(credentials, true)
        const { profile } = await account(login, true, webHint)
        check()
        if (login.kind === 'cookie' && login.visitor) credentials.visitor = login.visitor
        const verified = login.kind === 'oauth' ? login.snapshot : credentials
        return { credentials: { ...verified, userid: profile.userId }, nickname: profile.nickname }
      } catch (error) {
        check()
        throw error
      }
    },
    async cancelLogin() { cancel() },
    async restoreSession(credentials) {
      let next: Login | undefined
      try {
        if (credentials && Object.keys(credentials).length) {
          next = session(credentials)
          if (next.kind === 'oauth') next.acknowledge(credentials)
        }
      } finally { change(next) }
    },
    async refreshSession(credentials) {
      const login = session(credentials)
      return login.kind === 'oauth' ? login.update(credentials) : null
    },
    async revoke(credentials) {
      const login = session(credentials)
      if (login.kind === 'oauth') {
        if (login === active) change()
        await login.revoke()
      }
    },
    async logout() { change() },
    async getProfile(credentials) { return (await account(session(credentials))).profile },
    async getMembership(credentials) { return account(session(credentials)) },
    async validate(credentials) {
      try { await account(session(credentials)); return 'valid' }
      catch (e) {
        const details = (e as Raw)?.details
        const status = details?.apiStatus ?? details?.status
        if (errorCode(e) === 'auth-required' || details?.reason === 'session-guest' ||
            details?.reason === 'identity-mismatch' || status === 401 || status === 'UNAUTHENTICATED') return 'invalid'
        return 'unknown'
      }
    }
  }
  function close() {
    cancel()
    if (active?.kind === 'oauth') active.close()
    active = undefined
  }
  return { auth, close }
}
