// Public discovery and negative checks only. Never accept account credentials.
import { execFileSync } from 'node:child_process'

let failures = 0
function check(name, url, body, predicate, limited = false) {
  const args = ['-q', '--silent', '--max-time', '12', '--max-filesize', '4000000', '--proto', '=https', '-w', '\n%{http_code}']
  if (typeof body === 'string') args.push('--data', body)
  if (body && typeof body === 'object') {
    const web = body.context.client.clientName === 'WEB'
    args.push('-H', 'Content-Type: application/json', '-H', 'Origin: https://' + (web ? 'www' : 'music') + '.youtube.com',
      '-H', 'X-YouTube-Client-Name: ' + (web ? '1' : '67'), '-H', 'X-YouTube-Client-Version: ' + body.context.client.clientVersion,
      '--data-binary', JSON.stringify(body))
  }
  let status = 0
  try {
    const text = execFileSync('curl', [...args, url], { encoding: 'utf8', maxBuffer: 4e6, stdio: ['ignore', 'pipe', 'ignore'] })
    const split = text.lastIndexOf('\n')
    status = Number(text.slice(split + 1))
    if (predicate(status, JSON.parse(text.slice(0, split)))) {
      console.log('PASS', name, status)
      return
    }
  } catch { /* Do not output the exception, response, headers or request. */ }
  if (limited && !status) { console.log('LIMITED', name, 'unreachable'); return }
  console.log('FAIL', name, status)
  failures++
}

check('Google S256 and endpoints', 'https://accounts.google.com/.well-known/openid-configuration', null,
  (s, d) => s === 200 && d.code_challenge_methods_supported.includes('S256') &&
    d.authorization_endpoint === 'https://accounts.google.com/o/oauth2/v2/auth' &&
    d.token_endpoint === 'https://oauth2.googleapis.com/token' && d.revocation_endpoint === 'https://oauth2.googleapis.com/revoke')
check('Google rejects missing credentials', 'https://oauth2.googleapis.com/token', 'grant_type=authorization_code',
  (s, d) => s === 400 && d.error === 'invalid_request')

const clientVersion = '1.' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.01.00'
const context = { client: { clientName: 'WEB_REMIX', hl: 'en', clientVersion } }
for (const origin of ['youtubei.googleapis.com', 'music.youtube.com']) {
  const library = ['FEmusic_liked_playlists', 'FEmusic_liked_albums', 'FEmusic_library_corpus_artists']
  for (const [path, body] of [['account/account_menu', {}], ...library.map(browseId => ['browse', { browseId }])]) {
    check('anonymous ' + origin + ' ' + (body.browseId || path), 'https://' + origin + '/youtubei/v1/' + path + '?prettyPrint=false',
      { context, ...body }, (s, d) => s === 401 || s === 403 || (s === 200 &&
        !JSON.stringify(d).includes('activeAccountHeaderRenderer') &&
        (d.responseContext?.mainAppWebResponseContext?.loggedOut === true ||
        d.responseContext?.serviceTrackingParams?.some(x => x.service === 'GFEEDBACK' &&
          x.params?.some(p => p.key === 'logged_in' && p.value === '0')))), origin === 'music.youtube.com')
  }
}
// Compare the two client contexts without any user data or credentials.
// A successful HTTP status is insufficient. Require an explicit guest marker.
for (const web of [true, false]) {
  const client = web ? { clientName: 'WEB', hl: 'en', clientVersion: '2.' + clientVersion.slice(2, 10) + '.00.00' } : context.client
  for (const domain of ['youtubei.googleapis.com', web ? 'www.youtube.com' : 'music.youtube.com']) {
    check('anonymous ' + domain + ' switcher ' + client.clientName,
      'https://' + domain + '/youtubei/v1/account/accounts_list?prettyPrint=false', {
        context: { client, user: {} }, requestType: 'ACCOUNTS_LIST_REQUEST_TYPE_CHANNEL_SWITCHER',
        callCircumstance: 'SWITCHING_USERS_FULL'
      }, (s, d) => s === 401 || s === 403 || (s === 200 && !JSON.stringify(d).includes('accountItem') &&
        (d.responseContext?.mainAppWebResponseContext?.loggedOut === true ||
        d.responseContext?.serviceTrackingParams?.some(x => x.service === 'GFEEDBACK' &&
          x.params?.some(p => p.key === 'logged_in' && p.value === '0')))), domain !== 'youtubei.googleapis.com')
  }
}
process.exitCode = failures ? 1 : 0
