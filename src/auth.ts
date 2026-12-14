import type { Capabilities, Coda, Cookie, Profile } from '../sdk/coda'
import { Client, type Login, origin } from './client'
import { cover, errorCode, first, label, str } from './tree'

type Credentials = Record<string, string>
const names = ['__Secure-3PAPISID', '__Secure-3PSID']

function session(coda: Coda, credentials: Credentials, initial = false): Login {
  const { api, sid, userid } = credentials
  if ((!initial && !str(userid)) || ![api, sid].every(x =>
    typeof x === 'string' && /^[\x21-\x7e]{1,4096}$/.test(x) && !/[",;\\]/.test(x))) {
    throw coda.sources.error('auth-required', coda.i18n.text('auth-required'))
  }
  return { userid, cookie: names[0] + '=' + api + '; ' + names[1] + '=' + sid, secret: api }
}

function cookie(list: Cookie[], name: string) {
  return list.find(x => x.name === name && /^\.?(music\.)?youtube\.com$/i.test(x.domain))?.value ?? ''
}

export function authentication(coda: Coda, replace: (login?: Login) => void) {
  let sequence = 0
  let verifying: Client | undefined
  function cancel() {
    sequence++
    verifying?.dispose()
    verifying = undefined
  }
  async function account(credentials: Credentials, initial = false) {
    // The host also queries inactive accounts. Never change the current session here.
    const api = new Client(coda, session(coda, credentials, initial))
    if (initial) verifying = api
    try {
      const data = await api.read('account/account_menu', {})
      const header = first(data, 'activeAccountHeaderRenderer')
      if (!header) api.fail('invalid-response')
      const channel = str(header?.navigationEndpoint?.browseEndpoint?.browseId)
      const userId = channel || label(header?.channelHandle) || str(header?.channelId)
      if (!userId || (!initial && userId !== credentials.userid)) api.fail('auth-required')
      const profile: Profile = { userId, nickname: label(header?.accountName) || userId,
        avatarUrl: cover(header?.accountPhoto) }
      const premium = data.responseContext?.mainAppWebResponseContext?.isPremium ??
        data.responseContext?.webResponseContextExtensionData?.ytConfigData?.isPremium
      return { profile, isMember: typeof premium === 'boolean' ? premium : undefined }
    } finally {
      api.dispose()
      if (verifying === api) verifying = undefined
    }
  }

  const auth: NonNullable<Capabilities['auth@1']> = {
    async webLogin() {
      cancel()
      const ticket = sequence
      let cookies: Cookie[]
      try {
        const result = await coda.ui.openWebSession({
          url: origin + '/', title: coda.i18n.text('login'), finish: { cookie: names.slice() }
        })
        cookies = result.cookies
      } catch (e) {
        const code = errorCode(e) === 'cancelled' ? 'cancelled' : 'login-failed'
        throw coda.sources.error(code, coda.i18n.text(code))
      }
      if (ticket !== sequence) throw coda.sources.error('cancelled')
      const pair = { api: cookie(cookies, names[0]), sid: cookie(cookies, names[1]) }
      const { profile } = await account(pair, true)
      if (ticket !== sequence) throw coda.sources.error('cancelled')
      return { credentials: { ...pair, userid: profile.userId }, nickname: profile.nickname }
    },
    async cancelLogin() { cancel() },
    async restoreSession(credentials) {
      cancel()
      // An invalid replacement must never leave the previous account active.
      let next: Login | undefined
      try {
        if (credentials && Object.keys(credentials).length) next = session(coda, credentials)
      } finally {
        replace(next)
      }
    },
    async logout() { cancel(); replace() },
    async getProfile(credentials) { return (await account(credentials)).profile },
    async getMembership(credentials) { return account(credentials) },
    async validate(credentials) {
      try { await account(credentials); return 'valid' }
      catch (e) { return errorCode(e) === 'auth-required' ? 'invalid' : 'unknown' }
    }
  }
  return { auth, cancel }
}
