import type { Coda } from '../../sdk/coda'
import { plugin } from '../../src/plugin'
import { checkClient, scope, token } from '../../src/oauth'
import { bridgeFailure, fail, safeValue } from '../../src/session'
import type { Raw } from '../../src/tree'
import { pick } from '../pick'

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

export const activate = plugin(async (coda, check) => {
  if (coda.device.platform !== 'macos') fail(coda, 'oauth-desktop')
  const request = await pick(coda, check, 'pick-request')
  check()
  if (request.method !== 'oauth-desktop') fail(coda, 'oauth-client')
  return desktop(coda, request, check)
})
