import type { Capabilities, Coda, Profile } from '../sdk/coda'
import { Client, type Login, signedIn } from './client'
import { OAuth } from './oauth'
import { shelf } from './pages'
import { type Credentials, cookieLogin, fail } from './session'
import { cover, errorCode, first, label, str } from './tree'

async function identity(api: Client, initial: boolean) {
  const data = await api.read('account/account_menu', {})
  const header = first(data, 'activeAccountHeaderRenderer')
  if (!header) api.fail('invalid-response')
  const channel = str(header?.navigationEndpoint?.browseEndpoint?.browseId) || str(header?.channelId)
  const handle = label(header?.channelHandle)
  // Earlier releases sometimes stored the handle even if a channel ID existed.
  const userId = !initial && handle && api.user === handle ? handle : channel || handle
  if (!userId || !initial && userId !== api.user) api.fail('auth-required')
  if (initial) {
    // A valid grant or public home page does not prove Music access.
    const library = await api.browse('FEmusic_liked_playlists')
    const available = shelf(library) || first(library, 'musicNotifierShelfRenderer')
    if (signedIn(library) !== true || !available) api.fail('library-denied')
  }
  const profile: Profile = { userId, nickname: label(header?.accountName) || userId,
    avatarUrl: cover(header?.accountPhoto) }
  const premium = data.responseContext?.mainAppWebResponseContext?.isPremium ??
    data.responseContext?.webResponseContextExtensionData?.ytConfigData?.isPremium
  return { profile, isMember: typeof premium === 'boolean' ? premium : undefined }
}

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
  async function account(login: Login, initial = false) {
    const api = new Client(coda, login)
    if (initial) verifying = api
    try { return await identity(api, initial) }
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
      const credentials = await signIn(coda, check)
      check()
      const login = session(credentials, true)
      const { profile } = await account(login, true)
      check()
      const verified = login.kind === 'oauth' ? login.snapshot : credentials
      return { credentials: { ...verified, userid: profile.userId }, nickname: profile.nickname }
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
      catch (e) { return errorCode(e) === 'auth-required' ? 'invalid' : 'unknown' }
    }
  }
  function close() {
    cancel()
    if (active?.kind === 'oauth') active.close()
    active = undefined
  }
  return { auth, close }
}
