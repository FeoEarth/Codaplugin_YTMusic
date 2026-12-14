import type { Coda } from '../sdk/coda'
import { origin } from './client'
import { checkClient, scope, token } from './oauth'
import { bridgeFailure, fail, safeValue, selectCookies, webCookies } from './session'
import type { Raw } from './tree'

async function pick(coda: Coda, check: () => void, prompt: string): Promise<Raw> {
  coda.ui.toast(coda.i18n.text(prompt))
  const types = String(coda.device.platform) === 'android' ? ['application/json', 'text/plain'] : ['json']
  let handle: string | null
  try { handle = await coda.files.pick({ types }) }
  catch (e) { return bridgeFailure(coda, e, 'session-file') }
  check()
  if (!handle) return fail(coda, 'cancelled')
  const limit = 32768
  let data: Raw
  try {
    const bytes = await coda.files.read(handle, 0, limit + 1)
    if (!bytes.length || bytes.length > limit) return fail(coda, 'session-file')
    data = JSON.parse(coda.codec.utf8.decode(bytes).replace(/^\uFEFF/, ''))
  } catch (e) { return bridgeFailure(coda, e, 'session-file') }
  check()
  if (!data || typeof data !== 'object') return fail(coda, 'session-file')
  return data
}

function requestValid(coda: Coda, request: Raw) {
  if (!Number.isInteger(request.port) || request.port < 1024 || request.port > 65535 ||
      typeof request.state !== 'string' || !/^[a-f0-9]{64}$/.test(request.state) ||
      !Number.isSafeInteger(request.deadline) || request.deadline <= Date.now() ||
      request.deadline > Date.now() + 300_000) fail(coda, 'oauth-callback')
}

// The desktop helper only listens on loopback. The verifier never leaves
// this invocation except in the HTTPS code exchange with Google.
async function desktop(coda: Coda, request: Raw, check: () => void) {
  const { client_id } = checkClient(coda, request)
  requestValid(coda, request)
  const redirect_uri = 'http://127.0.0.1:' + request.port + '/'
  const verifier = coda.codec.hex.encode(coda.crypto.randomBytes(32))
  const challenge = coda.codec.base64.encode(coda.crypto.sha256(verifier, 'bytes'), { url: true }).replace(/=+$/, '')
  if (!/^[0-9a-fA-F]{64}$/.test(verifier) || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) fail(coda, 'oauth-failed')
  const params = {
    client_id, redirect_uri, response_type: 'code', scope, state: request.state,
    code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent select_account'
  }
  const query = Object.entries(params).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&')
  try { await coda.ui.openExternal('https://accounts.google.com/o/oauth2/v2/auth?' + query) }
  catch (e) { return bridgeFailure(coda, e, 'oauth-failed') }
  check()
  const callback = await pick(coda, check, 'pick-callback')
  requestValid(coda, request)
  if (callback.state !== request.state || callback.redirect !== redirect_uri ||
      callback.issuer !== undefined && callback.issuer !== 'https://accounts.google.com') fail(coda, 'oauth-callback')
  if (callback.error === 'access_denied' && callback.code === undefined) fail(coda, 'forbidden')
  if (callback.error !== undefined || !safeValue(callback.code)) fail(coda, 'oauth-callback')
  return token(coda, request, { grant_type: 'authorization_code', code: callback.code, redirect_uri, code_verifier: verifier })
}

export async function signIn(coda: Coda, check: () => void) {
  const file = await pick(coda, check, 'pick-session')
  check()
  if (file.method === 'oauth-desktop') return desktop(coda, file, check)
  if (file.method === 'webview' && Object.keys(file).length === 1) {
    let result
    try {
      result = await coda.ui.openWebSession({
        url: origin + '/', title: coda.i18n.text('login'), finish: { cookie: webCookies.slice() }
      })
    } catch (e) { return bridgeFailure(coda, e, 'login-failed') }
    check()
    return selectCookies(coda, result.cookies, false)
  }
  if (Array.isArray(file)) return selectCookies(coda, file, true)
  if (Object.keys(file).some(k => k !== 'cookies' && k !== 'authUser') || !Array.isArray(file.cookies)) return fail(coda, 'session-file')
  return selectCookies(coda, file.cookies, true, file.authUser)
}
