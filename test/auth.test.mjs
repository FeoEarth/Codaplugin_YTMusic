import { test } from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { host, reply } from './host.mjs'

const code = expected => e => e.code === expected && !/sensitive/i.test(e.message)
const auth = app => app.caps['auth@1']
const scope = 'https://www.googleapis.com/auth/youtube'
const platform = 'macos'
const state = '9'.repeat(64)
const client = { clientId: '100-test.apps.googleusercontent.com', clientSecret: 'sensitive-client' }
const request = () => ({
  method: 'oauth-desktop', ...client, state, port: 49001, deadline: Date.now() + 240000
})
const callback = { state, code: 'sensitive-code', redirect: 'http://127.0.0.1:49001/' }
const renewed = { token_type: 'Bearer', expires_in: 3600, access_token: 'sensitive-fresh' }
const grant = { ...renewed, scope, refresh_token: 'sensitive-refresh' }
const saved = (lifetime = 3600) => ({
  ...client, kind: 'oauth', scope, access: 'old', refresh: 'sensitive-old',
  userid: '@one', expiresAt: String(Date.now() + lifetime * 1000)
})
const loggedIn = { serviceTrackingParams: [{ service: 'GFEEDBACK', params: [{ key: 'logged_in', value: '1' }] }] }
const menu = { activeAccountHeaderRenderer: { channelHandle: '@one', accountName: 'One' } }
const library = { responseContext: loggedIn, contents: { gridRenderer: { items: [] } } }
const normal = call => reply(call.path === '/' ? '<script>ytcfg.set({"SESSION_INDEX":"0"});</script>' : call.path === '/token' ? grant : call.path === 'account/account_menu' ? menu : library)
const cookies = (a = '__Secure-3PAPISID', b = '__Secure-3PSID') =>
  [a, b].map((name, i) => ({ name, domain: '.youtube.com', path: '/', value: 'sensitive-' + i }))
const noIO = () => { throw new Error('unexpected I/O') }
const desktop = (handler = normal, inputs = [request(), callback], openExternal = async () => {}) =>
  host(handler, { variant: 'experiment', platform, inputs, openExternal })
const web = handler => host(handler, { openWebSession: async () => ({ url: 'https://music.youtube.com/', cookies: cookies() }) })
const existing = handler => host(handler, { platform })
const assertPrivate = app => assert.doesNotMatch(JSON.stringify(app.logs), /sensitive|token|code_verifier|oauth2\.googleapis/i)

test('voluntary YouTube-only imports match names and account index, never open the embedded page', async () => {
  for (const rows of [cookies(), cookies('__Secure-1PAPISID', '__Secure-1PSID'), cookies('SAPISID', 'SID')]) {
    const extras = { ...rows[0], name: 'unrelated', value: 'dropped' }
    const app = host(normal, { variant: 'import', inputs: [{ authUser: 2, cookies: [...rows, extras] }], openWebSession: noIO })
    const result = await auth(app).webLogin()
    assert.equal(result.nickname, 'One')
    assert.equal(result.credentials.userid, '@one')
    assert.doesNotMatch(JSON.stringify(result), /dropped/)
    await auth(app).restoreSession(result.credentials)
    assert.equal((await auth(app).getMembership(result.credentials)).isMember, undefined)
    for (const call of app.calls) {
      assert.equal(call.headers.Cookie, rows.map(x => x.name + '=' + x.value).join('; '))
      assert.equal(call.headers['X-Goog-AuthUser'], '2')
      assert.equal(new URL(call.url).origin, 'https://music.youtube.com')
      assert.equal(call.cookies, false)
      assert.equal(call.redirect, 'error')
    }
    assertPrivate(app)
  }
})

test('reject mixed, expired, oversized and malformed sessions before network I/O', async () => {
  const [a, b] = cookies()
  const variants = [
    [a, { ...b, domain: 'music.youtube.com' }], [a, b, { ...a, name: 'other', domain: '.google.com' }],
    [a, a, b], [a, { ...b, partitionKey: {} }], [a, { ...b, storeId: 'other' }],
    [a, { ...b, secure: false }], [a, { ...b, hostOnly: true }], [a, { ...b, path: '/other' }],
    [a, { ...b, expires: 2 }], [a, { ...b, expirationDate: Date.now() / 1000 - 1 }],
    [a, { ...b, value: 'sensitive\r\nbad' }], [a, { ...b, name: 'SID' }], { cookies: [a, b], authUser: 10 },
    { cookies: [a, b], headers: {} }, { method: 'webview', url: 'https://example.org' },
    { password: 'sensitive' }, 'Cookie: sensitive', ' '.repeat(32768) + JSON.stringify([a, b])
  ]
  for (const file of variants) {
    const app = host(noIO, { variant: 'import', inputs: [file], openWebSession: noIO })
    await assert.rejects(auth(app).webLogin(), code('session-file'))
    assert.equal(app.calls.length, 0)
    assertPrivate(app)
  }
})

test('picker cancellation and native errors are sanitized without automatic WebView fallback', async () => {
  let count = 0
  for (const [pick, expected] of [[() => null, 'cancelled'], [() => { throw Error('sensitive') }, 'session-file'],
    [() => { throw { code: 'permission-denied', message: 'sensitive' } }, 'permission-denied']]) {
    const app = host(noIO, { variant: 'import', files: { pick }, openWebSession: () => count++ })
    await assert.rejects(auth(app).webLogin(), code(expected))
    assert.equal(app.calls.length, 0)
    assertPrivate(app)
  }
  assert.equal(count, 0)
})

test('a Cookie, a public page or an anonymous private shelf cannot establish login', async () => {
  for (const [data, expected] of [
    [{ ...library, responseContext: undefined }, 'invalid-response'],
    [{ ...library, responseContext: { mainAppWebResponseContext: { loggedOut: true } } }, 'session-invalid'],
    [{ ...library, responseContext: { serviceTrackingParams: [...loggedIn.serviceTrackingParams,
      { service: 'GFEEDBACK', params: [{ key: 'logged_in', value: '0' }] }] } }, 'session-invalid'],
    [{ responseContext: loggedIn }, 'invalid-response']
  ]) {
    const app = web(c => c.path === 'browse' ? reply(data) : normal(c))
    await assert.rejects(auth(app).webLogin(), code(expected))
    assert.equal(app.calls.at(-1).json.browseId, 'FEmusic_liked_playlists')
    await assert.rejects(app.caps['library@1'].getUserPlaylists(), code('auth-required'))
  }
  const anonymous = web(c => c.path === 'account/account_menu' ? reply({ contents: {} }) : normal(c))
  await assert.rejects(auth(anonymous).webLogin(), code('invalid-response'))
  assert.equal(anonymous.calls.length, 2)
})

test('isolated macOS experiment launches the official consent page with fresh S256 PKCE and binds the loopback code', async () => {
  const challenges = new Set()
  for (let i = 0; i < 2; i++) {
    let url
    const app = desktop(normal, undefined, u => { url = new URL(u) })
    const result = await auth(app).webLogin()
    assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth')
    assert.doesNotMatch(url.toString(), /sensitive|code_verifier/)
    const query = url.searchParams
    assert.equal(query.get('client_id'), client.clientId)
    assert.equal(query.get('code_challenge_method'), 'S256')
    assert.equal(query.get('scope'), scope)
    assert.equal(query.get('state'), state)
    assert.equal(query.get('redirect_uri'), callback.redirect)
    const [exchange, ...music] = app.calls
    assert.equal(exchange.url, 'https://oauth2.googleapis.com/token')
    assert.equal(exchange.method, 'POST')
    assert.equal(exchange.redirect, 'error')
    assert.equal(exchange.cookies, false)
    assert.equal(exchange.form.redirect_uri, callback.redirect)
    assert.equal(exchange.form.grant_type, 'authorization_code')
    assert.equal(exchange.form.code, callback.code)
    assert.equal(exchange.form.client_secret, client.clientSecret)
    assert.equal(query.get('code_challenge'), createHash('sha256').update(exchange.form.code_verifier).digest('base64url'))
    challenges.add(query.get('code_challenge'))
    assert.equal(music.length, 2)
    for (const c of music) {
      assert.equal(c.headers.Authorization, 'Bearer sensitive-fresh')
      assert.equal(c.headers.Cookie, undefined)
      assert.equal(new URL(c.url).origin, 'https://music.youtube.com')
    }
    assert.equal(result.credentials.kind, 'oauth')
    assert.equal(result.credentials.refresh, grant.refresh_token)
    assert.doesNotMatch(JSON.stringify(result), /sensitive-code|code_verifier/)
    assertPrivate(app)
  }
  assert.equal(challenges.size, 2)
})

test('reject wrong platforms, callback issuers, states, redirects, expiry and denials', async () => {
  for (const mobile of ['android', 'ios']) {
    const app = host(noIO, { variant: 'experiment', platform: mobile, inputs: [request()], openExternal: noIO })
    await assert.rejects(auth(app).webLogin(), code('oauth-desktop'))
    assert.equal(app.calls.length, 0)
  }
  for (const change of [{ state: 'short' }, { port: 80 }, { port: '49001' }, { deadline: Date.now() - 1 }]) {
    const app = desktop(noIO, [{ ...request(), ...change }], noIO)
    await assert.rejects(auth(app).webLogin(), code('oauth-callback'))
  }
  for (const change of [{ state: 'b'.repeat(64) }, { issuer: 'https://example.org' }, { code: '' },
    { redirect: callback.redirect + '/other' }, { error: 'access_denied' }]) {
    const app = desktop(noIO, [request(), { ...callback, ...change }])
    await assert.rejects(auth(app).webLogin(), code('oauth-callback'))
    assert.equal(app.calls.length, 0)
  }
  const denied = desktop(noIO, [request(), { ...callback, code: undefined, error: 'access_denied' }])
  await assert.rejects(auth(denied).webLogin(), code('forbidden'))
  const cancelled = desktop(noIO, undefined, () => auth(cancelled).cancelLogin())
  await assert.rejects(auth(cancelled).webLogin(), code('cancelled'))
  assert.equal(cancelled.calls.length, 0)
})

test('token response errors, bad scope and missing offline grants stay private', async () => {
  for (const [data, status, expected] of [
    [{ error: 'invalid_grant' }, 400, 'auth-required'], [{ error: 'invalid_client' }, 401, 'oauth-client'],
    [{ error: 'invalid_scope' }, 400, 'forbidden'], [{}, 503, 'network'], [{}, 429, 'rate-limited'],
    [{ ...grant, scope: scope + '.readonly' }, 200, 'forbidden'],
    [{ ...renewed, scope }, 200, 'oauth-failed'], [{ ...grant, token_type: 'Other' }, 200, 'oauth-failed'],
    [{ ...grant, access_token: 'sensitive\r\nbad' }, 200, 'oauth-failed'],
    [{ ...grant, expires_in: -10 }, 200, 'oauth-failed']
  ]) {
    const app = desktop(() => reply({ ...data, error_description: 'sensitive' }, status))
    await assert.rejects(auth(app).webLogin(), code(expected))
    assert.equal(app.calls.length, 1)
    assertPrivate(app)
  }
})

test('host refresh and private read coalesce, rotated credentials persist and inactive accounts stay separate', async () => {
  let resolve
  const app = existing(c => c.path === '/token' ? new Promise(r => { resolve = r }) : normal(c))
  const old = saved(10)
  await auth(app).restoreSession(old)
  const update = auth(app).refreshSession(old)
  const read = app.caps['library@1'].getUserPlaylists()
  const other = auth(app).refreshSession(old)
  assert.equal(app.calls.length, 1)
  assert.equal(app.calls[0].form.refresh_token, old.refresh)
  resolve(reply(grant))
  const [fresh, playlists, second] = await Promise.all([update, read, other])
  assert.equal(fresh.credentials.refresh, grant.refresh_token)
  assert.equal(fresh.credentials.userid, old.userid)
  assert.ok(fresh.nextCheckSeconds > 3450 && fresh.nextCheckSeconds <= 3480)
  assert.deepEqual(second.credentials, fresh.credentials)
  assert.ok(Math.abs(second.nextCheckSeconds - fresh.nextCheckSeconds) <= 1)
  assert.equal(playlists.length, 0)
  assert.equal(app.calls[1].headers.Authorization, 'Bearer sensitive-fresh')
  await auth(app).restoreSession(fresh.credentials)
  assert.equal((await auth(app).refreshSession(fresh.credentials)).credentials, undefined)
  const inactive = { ...saved(), access: 'other', userid: '@another' }
  assert.equal(await auth(app).validate(inactive), 'invalid')
  assert.equal(app.calls.at(-1).headers.Authorization, 'Bearer other')
  const membership = await auth(app).getMembership(fresh.credentials)
  assert.equal(app.calls.at(-1).headers.Authorization, 'Bearer sensitive-fresh')
  assert.doesNotMatch(JSON.stringify(membership), /sensitive/)
  assert.equal(membership.isMember, undefined)
  assertPrivate(app)
})

test('401 refreshes and retries only reads, never replay a failed authenticated write', async () => {
  for (const write of [false, true]) {
    let attempt = 0
    const app = existing(c => c.path === '/token' ? reply(renewed) : ++attempt === 1 ? reply({}, 401) : normal(c))
    const old = saved()
    await auth(app).restoreSession(old)
    if (write) {
      await assert.rejects(app.caps['mutations@1'].likeSong({ id: 'abcdefghijk' }, true), code('auth-required'))
      assert.equal(app.calls.length, 1)
    } else {
      await app.caps['library@1'].getUserPlaylists()
      assert.equal(app.calls.length, 3)
      const persisted = (await auth(app).refreshSession(old)).credentials
      assert.equal(persisted.refresh, old.refresh)
      assert.equal(persisted.access, renewed.access_token)
    }
  }
})

test('invalid grants stop further refresh, 429 pauses, transport errors are unknown', async () => {
  for (const [status, expected] of [[400, 'invalid'], [429, 'unknown'], [500, 'unknown']]) {
    const app = existing(() => reply({ error: 'invalid_grant' }, status))
    const credentials = saved(-10)
    await auth(app).restoreSession(credentials)
    assert.equal(await auth(app).validate(credentials), expected)
    assert.equal(await auth(app).validate(credentials), expected)
    assert.equal(app.calls.length, status === 500 ? 2 : 1)
    assertPrivate(app)
  }
})

test('switch or logout during refresh drops late credentials and never revokes a different account', async () => {
  for (const op of ['restore', 'logout']) {
    let resolve
    const old = saved(0)
    const app = existing(c => c.path === '/token' ? new Promise(r => { resolve = r }) : normal(c))
    await auth(app).restoreSession(old)
    const update = auth(app).refreshSession(old)
    if (op === 'restore') await auth(app).restoreSession({ api: 'test', sid: 'example', userid: '@two' })
    else await auth(app).logout()
    resolve(reply(grant))
    await assert.rejects(update, code('cancelled'))
    assert.equal(app.calls.length, 1)
    await auth(app).revoke(old)
    const last = app.calls.at(-1)
    assert.equal(last.url, 'https://oauth2.googleapis.com/revoke')
    assert.equal(last.form.token, old.refresh)
    if (op === 'restore') {
      await app.caps['library@1'].getUserPlaylists()
      assert.ok(app.calls.at(-1).headers.Cookie.endsWith('=example'))
    } else await assert.rejects(app.caps['library@1'].getUserPlaylists(), code('auth-required'))
    assertPrivate(app)
  }
})

test('a second rotation uses the host’s acknowledged grant and never rewrites the original request', async () => {
  let renewals = 0
  const app = existing(c => {
    if (c.path === '/token') {
      renewals++
      return reply({ ...renewed, access_token: 'next-' + renewals, refresh_token: 'rotation-' + renewals })
    }
    if (c.path === 'browse' && c.headers.Authorization !== 'Bearer next-2') return reply({}, 401)
    return normal(c)
  })
  const old = saved(0)
  await auth(app).restoreSession(old)
  const first = (await auth(app).refreshSession(old)).credentials
  await auth(app).restoreSession(first)
  await app.caps['library@1'].getUserPlaylists()
  assert.equal(app.calls[1].headers.Authorization, 'Bearer next-1')
  assert.equal(app.calls[2].form.refresh_token, 'rotation-1')
  assert.equal(app.calls[3].headers.Authorization, 'Bearer next-2')
  const second = (await auth(app).refreshSession(first)).credentials
  assert.equal(second.refresh, 'rotation-2')
  assert.equal(renewals, 2)
})

test('late authorization code exchange does not start a login after cancellation', async () => {
  let release
  const app = desktop(() => new Promise(resolve => { release = resolve }))
  const pending = auth(app).webLogin()
  await new Promise(resolve => setImmediate(resolve))
  await auth(app).cancelLogin()
  release(reply(grant))
  await assert.rejects(pending, code('cancelled'))
  assert.equal(app.calls.length, 1)
  assertPrivate(app)
})

test('one tap starts the official web session immediately on Apple and Android', async () => {
  for (const [platform, lang] of [['ios', 'zh-Hans'], ['ios', 'zh-Hant'], ['macos', 'en'], ['android', 'zh-Hans']]) {
    const events = []
    const android = platform === 'android'
    let options
    const app = host(c => {
      events.push(c.path)
      assert.equal(c.headers.Cookie, '__Secure-3PAPISID=sensitive-0; __Secure-3PSID=sensitive-1')
      assert.equal(c.headers['X-Goog-AuthUser'], c.path === '/' ? undefined : '0')
      assert.equal(c.cookies, false)
      assert.equal(c.redirect, 'error')
      return normal(c)
    }, {
      platform, lang, files: { pick: noIO, read: noIO }, openExternal: noIO,
      openWebSession: params => {
        events.push('web')
        options = params
        return { url: android ? 'https://music.youtube.com' : 'https://www.youtube.com/?private=sensitive',
          cookies: [
            ...cookies().map(c => ({ ...c, domain: '.google.com', value: 'other-site' })),
            ...cookies(), { name: 'other', domain: 'music.youtube.com', value: 'unused' }
          ] }
      }
    })
    assert.deepEqual(events, [])
    const pending = auth(app).webLogin()
    assert.deepEqual(events, ['web'])
    assert.equal(options.userAgent, undefined)
    assert.equal(options.cookies, undefined)
    if (android) {
      assert.equal(options.url, 'https://music.youtube.com/')
      assert.deepEqual(Array.from(options.finish.cookie), ['SAPISID', 'SID', '__Secure-3PAPISID', '__Secure-3PSID',
        '__Secure-1PAPISID', '__Secure-1PSID', 'HSID', 'SSID', 'APISID'])
      assert.equal(options.finish.button, undefined)
    } else {
      assert.equal(options.url, 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fwww.youtube.com%2F')
      assert.match(options.title, /YouTube/)
      assert.equal(options.finish.button, lang === 'en' ? 'Done' : '完成')
      assert.deepEqual(Object.keys(options.finish), ['button'])
    }
    const result = await pending
    assert.equal(result.credentials.userid, '@one')
    assert.equal(result.credentials.kind, 'cookie')
    assert.doesNotMatch(JSON.stringify(result), /other-site|unused|private=/)
    assert.deepEqual(events, ['web', '/', 'account/account_menu', 'browse'])
    assertPrivate(app)
    assert.ok(app.logs.some(entry => entry[1] === 'library' && entry[2] === 'confirmed'))
    app.dispose()
  }
})

test('cancellation and web errors never open a picker, contact account services or log a URL', async () => {
  for (const failure of ['cancelled', 'permission-denied', 'unsupported', 'web-error']) {
    let picker = 0
    const app = host(noIO, {
      files: { pick: () => picker++ }, openExternal: noIO,
      openWebSession: () => { throw { code: failure, message: 'sensitive' } }
    })
    await assert.rejects(auth(app).webLogin(), code(['cancelled', 'permission-denied'].includes(failure) ? failure : 'login-failed'))
    assert.equal(picker, 0)
    assert.equal(app.calls.length, 0)
    assertPrivate(app)
  }
})

test('returning too early or on the wrong origin never consumes even a complete pair', async () => {
  for (const url of [undefined, 'http://music.youtube.com/', 'https://accounts.google.com/',
    'https://music.youtube.com.evil.example/', 'https://music.youtube.com@evil.example/',
    'https://music.youtube.com:8443/', 'https://music.youtube.com\\@evil.example/']) {
    const app = host(noIO, { openWebSession: () => ({ url, cookies: cookies() }) })
    await assert.rejects(auth(app).webLogin(), code('invalid-state'))
    assert.equal(app.calls.length, 0)
    assertPrivate(app)
  }
  for (const rows of [[], cookies().slice(0, 1), cookies('SAPISID', '__Secure-3PSID'),
    cookies().map(c => ({ ...c, domain: '.google.com' }))]) {
    const app = host(noIO, { openWebSession: () => ({ url: 'https://music.youtube.com/', cookies: rows }) })
    await assert.rejects(auth(app).webLogin(), code('missing-cookie'))
    assert.equal(app.calls.length, 0)
  }
})

test('restoring 1.0 and 1.1 Cookie accounts needs no login UI and preserves account selection', async () => {
  const app = host(normal, { openWebSession: noIO, files: { pick: noIO }, openExternal: noIO })
  const legacy = { userid: '@one', api: 'old', sid: 'old-session' }
  const imported = { userid: '@one', api: 'new', sid: 'new-session', pair: 'SAPISID', authUser: '3', kind: 'cookie' }
  for (const credentials of [legacy, imported, legacy]) {
    await auth(app).restoreSession(credentials)
    await app.caps['library@1'].getUserPlaylists()
    const h = app.calls.at(-1).headers
    assert.equal(h.Cookie, credentials === legacy ? '__Secure-3PAPISID=old; __Secure-3PSID=old-session' : 'SAPISID=new; SID=new-session')
    assert.equal(h['X-Goog-AuthUser'], credentials.authUser ?? '0')
  }
  assertPrivate(app)
})

test('an abandoned web login cannot replace an account or continue its library verification', async () => {
  let finish
  const app = host(c => c.path === 'account/account_menu'
    ? new Promise(resolve => { finish = resolve }) : normal(c), {
    openWebSession: () => ({ url: 'https://music.youtube.com/', cookies: cookies() })
  })
  const pending = auth(app).webLogin()
  await new Promise(resolve => setImmediate(resolve))
  await auth(app).restoreSession({ userid: '@two', sid: 'different', api: 'another' })
  finish(reply(menu))
  await assert.rejects(pending, code('cancelled'))
  assert.equal(app.calls.length, 2)
  await app.caps['library@1'].getUserPlaylists()
  assert.ok(app.calls.at(-1).headers.Cookie.endsWith('=different'))
  assertPrivate(app)
})
