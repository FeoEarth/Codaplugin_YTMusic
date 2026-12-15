import { test } from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { host, reply } from './host.mjs'

const origin = 'https://music.youtube.com'
const menu = 'account/account_menu', list = 'account/accounts_list'
const signed = { mainAppWebResponseContext: { loggedOut: false } }
const guest = { responseContext: { mainAppWebResponseContext: { loggedOut: true } } }
const library = { responseContext: signed, contents: { gridRenderer: { items: [] } } }
const header = { channelHandle: { runs: [{ text: '@private-user' }] }, accountName: { simpleText: 'Private-name' } }
const popup = (active = header) => ({
  responseContext: signed,
  actions: [{ openPopupAction: { popup: { popupContent: { multiPageMenuRenderer: {
    header: { activeAccountHeaderRenderer: active }
  } } } } }]
})
const make = (name, value = 'secret-' + name) => ({ name, value, domain: 'youtube.com', path: '/' })
const pair = [make('__Secure-3PAPISID'), make('__Secure-3PSID')]
const full = [...pair, ...['SAPISID', 'SID', 'APISID', 'SSID', 'HSID', '__Secure-1PSID', '__Secure-1PAPISID'].map(name => make(name))]
const config = (index = 2) => '<script>ytcfg.set(' + JSON.stringify({
  SESSION_INDEX: index, VISITOR_DATA: 'private-visitor', LOGGED_IN: true, unrelated: 'secret-config'
}) + ');</script>'
function setup(routes = {}, { platform = 'android', cookies = full, url = origin, lang = 'en' } = {}) {
  const app = host(call => {
    const page = routes[call.path]
    if (typeof page === 'function') return page(call)
    return reply(page ?? (call.path === '/' ? config() : call.path === menu ? popup() : library))
  }, { platform, lang, openWebSession: () => ({ url, cookies }) })
  return Object.assign(app, { auth: app.caps['auth@1'] })
}
function privateLogs(app, error) {
  const messages = JSON.stringify([app.logs, error?.message, error?.details])
  assert.doesNotMatch(messages, /private-|secret-|SAPISID|youtube\.com|https?:|@|authorization|__secure-|authuser=/i)
}
async function failed(app, code, stage, reason, status, apiStatus) {
  await assert.rejects(app.auth.webLogin(), e => {
    assert.equal(e.code, code)
    const { code: diagnostic, structure, ...fields } = e.details
    if (structure) assert.ok(Object.values(structure).every(v => typeof v === 'boolean' || Number.isInteger(v)))
    assert.ok(Number.isInteger(diagnostic) && diagnostic >= 600 && diagnostic <= 807)
    assert.deepEqual(fields, { stage, reason, ...(status && { status }), ...(apiStatus && { apiStatus }) })
    assert.ok(app.logs.some(row => row[0] === 'YTM auth' && row[1] === stage && row[2] === reason))
    assert.ok(e.message.startsWith('[' + [stage, status, apiStatus].filter(Boolean).join('/') + '] '))
    assert.ok(!e.message.endsWith(' ' + reason))
    privateLogs(app, e)
    return true
  })
}

test('HTTP 200 guest regression needs scoped companions, a matching signature, visitor and selected account across host rechecks', async () => {
  const app = setup({
    [menu]: call => {
      const h = call.headers
      const required = full.every(row => h.Cookie.split('; ').includes(row.name + '=' + row.value))
      const time = h.Authorization.split(' ')[1].split('_')[0]
      const hash = createHash('sha1').update(time + ' secret-SAPISID ' + origin).digest('hex')
      const correct = required && h.Authorization === 'SAPISIDHASH ' + time + '_' + hash &&
        h['X-Goog-AuthUser'] === '2' && h['X-Goog-Visitor-Id'] === 'private-visitor' &&
        call.json.context.client.visitorData === 'private-visitor'
      return reply(correct ? popup() : guest)
    }
  }, { cookies: [
    ...full, { ...make('SAPISID', 'excluded'), domain: '.google.com' },
    make('VISITOR_INFO1_LIVE', 'excluded'), { ...make('SIDCC', 'excluded'), domain: 'music.youtube.com' },
    { ...make('__Secure-3PSIDTS', 'excluded'), expires: 1 }
  ] })
  const { credentials } = await app.auth.webLogin()
  assert.equal(credentials.userid, '@private-user')
  assert.equal(credentials.authUser, '2')
  assert.ok(Object.values(credentials).every(v => typeof v === 'string'))
  assert.doesNotMatch(JSON.stringify(credentials), /excluded|secret-config/)
  assert.equal((await app.auth.getProfile(credentials)).userId, credentials.userid)
  await app.auth.restoreSession(credentials)
  assert.equal(await app.auth.validate(credentials), 'valid')
  await app.caps['library@1'].getUserPlaylists()
  const [get, ...posts] = app.calls
  assert.equal(get.method, 'GET')
  assert.equal(get.url, origin + '/')
  assert.deepEqual(Object.keys(get.headers), ['Cookie'])
  assert.doesNotMatch(get.headers.Cookie, /excluded/)
  for (const call of app.calls) {
    assert.equal(call.redirect, 'error')
    assert.equal(call.cookies, false)
    assert.equal(call.headers.Cookie, get.headers.Cookie)
    assert.equal(new URL(call.url).origin, origin)
  }
  for (const { headers } of posts) {
    assert.equal(headers.Origin, origin)
    assert.equal(headers['X-Origin'], origin)
    assert.equal(headers['X-Goog-AuthUser'], '2')
    assert.equal(headers['X-Goog-Visitor-Id'], 'private-visitor')
  }
  await app.auth.restoreSession({ api: 'legacy', sid: 'old', userid: '@other' })
  await app.caps['library@1'].getUserPlaylists()
  const other = app.calls.at(-1).headers
  assert.equal(other['X-Goog-Visitor-Id'], undefined)
  assert.equal(other['X-Goog-AuthUser'], '0')
  assert.doesNotMatch(JSON.stringify(other), /secret-|private-/)
  privateLogs(app)
})

test('Android early completion rejects partial or conflicted cookies before sending a request', async () => {
  for (const cookies of [[], [make('HSID')], pair.slice(0, 1), [pair[0], make('SID')], pair.map(c => ({ ...c, partitioned: true }))]) {
    const app = setup({}, { cookies, lang: 'zh-Hans' })
    await failed(app, 'missing-cookie', 'cookies', 'missing-cookie')
    assert.equal(app.calls.length, 0)
    assert.ok(app.logs.some(row => row[0].startsWith('[cookies]')))
  }
  for (const extra of [pair[0], { ...make('SSID'), storeId: 'different' }, make('HSID', 'secret-\r\nx: 1')]) {
    const app = setup({}, { cookies: [...pair, extra] })
    await failed(app, 'session-invalid', 'cookies', 'cookie-conflict')
    assert.equal(app.calls.length, 0)
  }
})

test('Apple YouTube returns carry only the selected index into an independent Music verification', async () => {
  for (const site of ['www.youtube.com', 'm.youtube.com', 'youtube.com', 'music.youtube.com', 'WWW.YouTube.com:443']) {
    const url = 'https://' + site + '/?continue=https%3A%2F%2Fprivate-page%2F%3Fauthuser%3D1&authuser=%32#authuser=4'
    const cookies = [
      ...pair.map(c => ({ ...c, domain: '.youtube.com' })),
      ...full.map(c => ({ ...c, domain: 'www.youtube.com', value: 'private-www' }))
    ]
    const app = setup({}, { platform: 'ios', url, cookies })
    const { credentials } = await app.auth.webLogin()
    assert.equal(credentials.userid, '@private-user')
    assert.equal(credentials.cookieScope, 'youtube.com')
    assert.equal(credentials.authUser, '2')
    assert.doesNotMatch(JSON.stringify(credentials), /private-www|private-page/)
    assert.deepEqual(app.calls.map(c => c.path), ['/', menu, 'browse'])
    assert.equal(app.calls[0].url, origin + '/?authuser=2')
    assert.equal(app.calls[2].json.browseId, 'FEmusic_liked_playlists')
    for (const call of app.calls) {
      assert.equal(new URL(call.url).origin, origin)
      assert.doesNotMatch(call.url + call.headers.Cookie, /private-www|private-page/)
      assert.equal(call.redirect, 'error')
      assert.equal(call.cookies, false)
      if (call.method === 'POST') assert.equal(call.headers['X-Goog-AuthUser'], '2')
    }
    privateLogs(app)
    app.dispose()
  }
})

test('only trusted YouTube landing pages complete Apple login, without exposing the rejected address', async () => {
  for (const url of ['https://accounts.google.com/?continue=https://www.youtube.com/',
    'https://consent.youtube.com/', 'https://private-unknown.youtube.com/', 'https://www.youtube.com.private-site/',
    'https://www.youtube.com@private-site/', 'https://private-name@www.youtube.com/', 'https://m.youtube.com:444/',
    'https://youtube.com\\@private-site/', 'http://www.youtube.com/', 'https://www.youtube.com/\nprivate-token']) {
    const app = setup({}, { platform: 'macos', url: url + '?private-query' })
    await failed(app, 'invalid-state', 'web', 'login-incomplete')
    assert.equal(app.calls.length, 0)
    assert.ok(app.logs.some(r => r[2] === (url.startsWith('https://accounts.google.com/') ? 'google-pending' : 'unexpected-return')))
  }
  const android = setup({}, { platform: 'android', url: 'https://www.youtube.com/' })
  await failed(android, 'invalid-state', 'web', 'login-incomplete')
  assert.equal(android.calls.length, 0)
})

test('a YouTube return cannot override cookie scope, account selection, menu or private library checks', async () => {
  const apple = { platform: 'macos', url: 'https://www.youtube.com/?authuser=2' }
  for (const domain of ['www.youtube.com', 'm.youtube.com', '.google.com']) {
    const app = setup({}, { ...apple, cookies: pair.map(c => ({ ...c, domain })) })
    await failed(app, 'missing-cookie', 'cookies', 'missing-cookie')
    assert.equal(app.calls.length, 0)
  }
  const duplicate = setup({}, { ...apple, url: apple.url + '&authuser=3' })
  await failed(duplicate, 'invalid-state', 'web', 'account-index')
  assert.equal(duplicate.calls.length, 0)
  const switched = setup({ '/': config(1) }, apple)
  await failed(switched, 'invalid-state', 'context', 'account-index', 200)
  assert.equal(switched.calls.length, 1)
  await failed(setup({ [menu]: guest }, apple), 'session-invalid', 'menu', 'session-guest', 200)
  await failed(setup({ browse: guest }, apple), 'session-invalid', 'library', 'session-guest', 200)
})

test('the final Music URL and literal page context must agree, never sweep other account indexes', async () => {
  const url = origin + '/?continue=https%3A%2F%2Fprivate-example%2F%3Fauthuser%3D1&authuser=%33#authuser=4'
  const app = setup({ '/': config('3') }, { platform: 'ios', url })
  assert.equal((await app.auth.webLogin()).credentials.authUser, '3')
  assert.equal(app.calls[0].url, origin + '/?authuser=3')
  privateLogs(app)
  for (const text of [config(2), config(3) + config(0), config('secret-1'), config([]), config(10)]) {
    const bad = setup({ '/': text }, { platform: 'ios', url })
    await failed(bad, 'invalid-state', 'context', 'account-index', 200)
    assert.equal(bad.calls.length, 1)
  }
  for (const suffix of ['?authuser=2&authuser=3', '?authuser=private-mail', '?authuser=', '?authuser=%0A']) {
    const bad = setup({}, { url: origin + suffix })
    await failed(bad, 'invalid-state', 'web', 'account-index')
    assert.equal(bad.calls.length, 0)
  }
})

test('unavailable context or unrelated page data never substitutes for the private account checks', async () => {
  for (const page of [() => { throw Error('secret-network') }, () => reply('', 503),
    '<div>ytcfg.set({"SESSION_INDEX":5});</div><script>ytcfg.set({"nested":{"SESSION_INDEX":4},"VISITOR_DATA":"secret-\\n"});</script>',
    '<script>ytcfg.set({"SESSION_INDEX":4,"LOGGED_IN":false});</script>']) {
    const app = setup({ '/': page })
    const { credentials } = await app.auth.webLogin()
    assert.equal(credentials.authUser, '0')
    assert.equal(credentials.visitor, undefined)
    assert.deepEqual(app.calls.map(c => c.path), ['/', menu, 'browse'])
    privateLogs(app)
  }
  const denied = setup({ '/': () => reply('secret-body', 429) })
  await failed(denied, 'rate-limited', 'context', 'rate-limited', 429)
  assert.equal(denied.calls.length, 1)
})

test('HTTP 200 anonymous, API errors, invalid JSON, absent account and library responses have distinct safe diagnostics', async () => {
  for (const [data, code, reason, status = 200, apiStatus] of [
    [guest, 'session-invalid', 'session-guest'],
    [{ ...popup(), responseContext: { ...signed, serviceTrackingParams: [
      { service: 'GFEEDBACK', params: [{ key: 'logged_in', value: '0' }] }
    ] } }, 'session-invalid', 'session-guest'],
    [{ error: { code: 401, message: 'secret-server' } }, 'refused', 'api-denied', 200, 401],
    [{ error: { status: 'PERMISSION_DENIED', message: 'secret-server' } }, 'refused', 'api-denied', 200, 'PERMISSION_DENIED'],
    [{}, 'refused', 'api-denied', 401], [{}, 'refused', 'api-denied', 403],
    [[], 'invalid-response', 'bad-response'],
    [{ actions: [], unrelated: popup() }, 'invalid-response', 'menu-missing'],
    [popup({}), 'invalid-profile', 'identity-missing'],
    [{ ...popup(), activeAccountHeaderRenderer: header }, 'invalid-profile', 'identity-conflict']
  ]) {
    const app = setup({ [menu]: () => reply(data, status) })
    await failed(app, code, 'menu', reason, status, apiStatus)
    assert.equal(app.calls.length, 2)
  }
  const invalid = setup({ [menu]: () => ({ ...reply({}), json: () => { throw Error('secret-page') } }) })
  await failed(invalid, 'invalid-response', 'menu', 'bad-json', 200)
  for (const [data, code, reason] of [
    [guest, 'session-invalid', 'session-guest'],
    [{ contents: library.contents }, 'invalid-response', 'library-signal'],
    [{ ...library, contents: { gridRenderer: {} } }, 'invalid-response', 'library-structure'],
    [{ error: { code: 403 } }, 'refused', 'api-denied']
  ]) {
    const app = setup({ browse: data })
    await failed(app, code, 'library', reason, 200, data.error?.code)
    assert.equal(app.calls.at(-1).json.browseId, 'FEmusic_liked_playlists')
  }
})

test('a missing channel handle is resolved only by the uniquely selected account in a known switcher', async () => {
  const account = popup({ accountName: header.accountName, email: 'private-mail' })
  const selected = { ...header, isSelected: true }
  const other = { channelHandle: '@private-other', isSelected: false }
  const page = items => ({ actions: [{ updateChannelSwitcherPageAction: { page: { channelSwitcherPageRenderer: {
    contents: items.map(accountItemRenderer => ({ accountItemRenderer }))
  } } } }] })
  const nested = { actions: [{ getMultiPageMenuAction: { menu: { multiPageMenuRenderer: { sections: [
    { accountSectionListRenderer: { contents: [
      { accountItemSectionRenderer: { contents: [{ accountItem: other }, { accountItem: selected }] } }
    ] } }
  ] } } } }] }
  for (const data of [page([other, selected]), nested]) {
    const app = setup({ [menu]: account, [list]: data })
    const { credentials } = await app.auth.webLogin()
    assert.equal(credentials.userid, '@private-user')
    assert.equal(app.calls[2].json.requestType, 'ACCOUNTS_LIST_REQUEST_TYPE_CHANNEL_SWITCHER')
    assert.deepEqual(app.calls.map(c => c.path), ['/', menu, list, 'browse'])
    assert.equal((await app.auth.getProfile(credentials)).userId, credentials.userid)
    assert.equal(await app.auth.validate({ ...credentials, userid: '@private-other' }), 'invalid')
    privateLogs(app)
  }
  for (const [data, code, reason] of [
    [page([other]), 'invalid-profile', 'channel-unselected'],
    [page([{ ...selected, accountName: 'private-different' }]), 'invalid-profile', 'identity-conflict'],
    [page([selected, { ...other, isSelected: true }]), 'invalid-profile', 'identity-conflict'],
    [page([{ isSelected: true, email: 'private-mail', accountName: header.accountName }]), 'invalid-profile', 'identity-missing'],
    [{ ...page([selected]), ...guest }, 'session-invalid', 'session-guest']
  ]) {
    const app = setup({ [menu]: account, [list]: data })
    await failed(app, code, 'channel', reason, 200)
    assert.equal(app.calls.length, 3)
  }
})

test('channel IDs must come from the active header and saved accounts must match', async () => {
  const channelId = 'UC' + 'a'.repeat(22)
  const direct = { responseContext: signed, actions: [{ openPopupAction: { popup: { multiPageMenuRenderer: {
    header: { activeAccountHeaderRenderer: { ...header, channelId } }
  } } } }] }
  const app = setup({ [menu]: direct })
  const { credentials } = await app.auth.webLogin()
  assert.equal(credentials.userid, channelId)
  assert.equal(await app.auth.validate({ ...credentials, userid: '@private-user' }), 'valid')
  assert.equal(await app.auth.validate({ ...credentials, userid: '@private-another' }), 'invalid')
  const malformed = setup({ [menu]: { actions: [] } })
  assert.equal(await malformed.auth.validate(credentials), 'unknown')
  privateLogs(app)
})

test('restore rejects injected companions and never trusts arbitrary header strings', async () => {
  const app = setup()
  for (const companions of ['not JSON', '[]', 'null', '{"__proto__":"secret-name"}', '{"SID":"new"}',
    '{"HSID":"secret-; bad=1"}', '{"Cookie":"secret-inject"}', '{"HSID":false}', ' '.repeat(17000)]) {
    await assert.rejects(app.auth.restoreSession({ api: 'test', sid: 'example', pair: 'SAPISID', userid: '@one', companions }),
      e => e.code === 'auth-required')
  }
  assert.equal(app.calls.length, 0)
  privateLogs(app)
})

test('cancel while loading Music context prevents all subsequent account traffic', async () => {
  let resolve
  const app = setup({ '/': () => new Promise(r => { resolve = r }) })
  const pending = app.auth.webLogin()
  await new Promise(r => setImmediate(r))
  await app.auth.cancelLogin()
  resolve(reply(config()))
  await assert.rejects(pending, e => e.code === 'cancelled')
  assert.equal(app.calls.length, 1)
  privateLogs(app)
})

test('a host profile lookup keeps the precise failure category and cannot silently switch users or invalidate on a parse error', async () => {
  for (const [data, code, validation] of [
    [guest, 'session-invalid', 'invalid'],
    [{ error: { status: 'UNAUTHENTICATED' } }, 'refused', 'invalid'],
    [{ error: { code: 403 } }, 'refused', 'unknown'],
    [popup({ channelHandle: '@private-different' }), 'invalid-profile', 'invalid'],
    [{ actions: [] }, 'invalid-response', 'unknown'],
    [{ ...popup(), activeAccountHeaderRenderer: header }, 'invalid-profile', 'unknown']
  ]) {
    const app = setup({ [menu]: data })
    const credentials = { userid: '@private-user', api: 'secret-api', sid: 'secret-sid' }
    await assert.rejects(app.auth.getProfile(credentials), e => e.code === code && e.details.stage === 'profile')
    assert.equal(await app.auth.validate(credentials), validation)
    assert.ok(app.logs.every(row => !row[0].startsWith('[')))
    privateLogs(app)
  }
})

test('the last verified visitor context survives the host profile call and is kept out of public lyric requests', async () => {
  const app = setup({
    [menu]: { ...popup(), responseContext: { ...signed, visitorData: 'private-from-menu' } },
    next: { contents: { tabRenderer: { endpoint: { browseEndpoint: { browseId: 'LYRICS',
      browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_TRACK_LYRICS' } }
    } } } } },
    browse: call => reply(call.json.browseId === 'LYRICS'
      ? { contents: { musicDescriptionShelfRenderer: { description: { simpleText: 'one' } } } }
      : { ...library, responseContext: { ...signed, visitorData: 'private-from-library' } })
  })
  const { credentials } = await app.auth.webLogin()
  assert.equal(app.calls[2].headers['X-Goog-Visitor-Id'], 'private-from-menu')
  assert.equal(credentials.visitor, 'private-from-library')
  await app.auth.getProfile(credentials)
  assert.equal(app.calls.at(-1).headers['X-Goog-Visitor-Id'], 'private-from-library')
  await app.auth.restoreSession(credentials)
  await app.caps['lyrics@1'].getLyrics({ id: 'abcdefghijk', title: 'Fixture' })
  const timed = app.calls.at(-1)
  assert.equal(timed.json.context.client.clientName, 'ANDROID_MUSIC')
  assert.equal(timed.headers.Cookie, undefined)
  assert.equal(timed.headers.Authorization, undefined)
  assert.doesNotMatch(JSON.stringify(timed), /private-|secret-|Visitor-Id|visitorData/)
  await app.auth.logout()
  await assert.rejects(app.caps['library@1'].getUserPlaylists(), e => e.code === 'auth-required')
  assert.equal(app.calls.length, 7)
  privateLogs(app)
})

const noHandle = { accountName: { runs: [{ text: 'Private-' }, { text: 'name' }] }, email: 'private-mail' }
const active = () => ({ actions: [{ openPopupAction: { popup: { multiPageMenuRenderer: {
  header: { activeAccountHeaderRenderer: noHandle }
} } } }] })
const channelList = (...items) => ({ actions: [{ updateChannelSwitcherPageAction: { page: {
  channelSwitcherPageRenderer: { contents: items.map(accountItemRenderer => ({ accountItemRenderer })) }
} } }] })
const channel = (sync, page = '') => ({
  ...noHandle, isSelected: true,
  serviceEndpoint: { selectActiveIdentityEndpoint: { supportedTokens: [
    { accountSigninToken: { signinUrl: 'https://private-example.invalid/' } },
    { pageIdToken: { pageId: page } },
    { datasyncIdToken: { datasyncIdToken: sync } }
  ] } }
})
const contextFor = id => ({ mainAppWebResponseContext: { loggedOut: false, datasyncId: id } })

test('three HTTP 200 responses without a handle still need a stable selected identity plus a fourth private-library response', async () => {
  let id = '||private-personal'
  const app = setup({
    '/': '<script>ytcfg.set({"LOGGED_IN":true,"DATASYNC_ID":"private-personal||","SESSION_INDEX":"1"});</script>',
    [menu]: () => reply({ ...active(), responseContext: contextFor(id) }),
    [list]: () => reply(channelList({ ...channel('private-other||private-personal'), isSelected: false }, channel(id))),
    browse: { ...library, responseContext: contextFor('private-personal||') }
  })
  const { credentials } = await app.auth.webLogin()
  assert.deepEqual(app.calls.map(x => x.path), ['/', menu, list, 'browse'])
  assert.equal(app.calls.at(-1).json.browseId, 'FEmusic_liked_playlists')
  assert.ok(app.calls.slice(1).every(c => c.headers['X-Goog-AuthUser'] === '1'))
  assert.match(credentials.userid, /^ytm-[a-f0-9]{64}$/)
  assert.doesNotMatch(JSON.stringify(credentials), /webHint|private-/)
  assert.equal((await app.auth.getProfile(credentials)).userId, credentials.userid)
  id = 'private-personal||'
  assert.equal(await app.auth.validate(credentials), 'valid')
  id = 'private-brand||private-personal'
  assert.equal(await app.auth.validate(credentials), 'invalid')
  assert.doesNotMatch(JSON.stringify(app.calls), /private-|ytm-[a-f0-9]{64}/)
  privateLogs(app)
})

test('relocated and repeated selected rows keep one identity, including a channel page without a handle', async () => {
  const picked = { ...channel('', 'private-brand'), isSelected: 'true' }
  const nested = { actions: [
    { newChannelSwitcherAction: { contents: [{ accountItemRenderer: picked }] } },
    { getMultiPageMenuAction: { menu: { multiPageMenuRenderer: {
      sections: [{ accountSectionListRenderer: { contents: [{ accountItemSectionRenderer: {
        contents: [{ accountItem: picked }]
      } }] } }]
    } } } }
  ] }
  const app = setup({
    [menu]: { actions: [{ relocated: { header: { activeAccountHeaderRenderer: noHandle } } }] },
    [list]: nested
  })
  const result = await app.auth.webLogin()
  assert.equal(result.nickname, 'Private-name')
  assert.match(result.credentials.userid, /^ytm-[a-f0-9]{64}$/)
  assert.equal(await app.auth.validate(result.credentials), 'valid')
  assert.doesNotMatch(JSON.stringify(result.credentials), /private-(brand|mail|example)|accountSigninToken|pageIdToken/)
  privateLogs(app)
})

test('business codes distinguish missing selection, conflicting identities, disabled channels and unverified libraries', async () => {
  const current = channel('||private-personal')
  const other = channel('private-brand||private-personal')
  for (const [routes, code] of [
    [{ [list]: { actions: [] } }, 736],
    [{ [list]: channelList({ ...current, isSelected: false }) }, 737],
    [{ [list]: channelList({ ...current, isDisabled: true }) }, 738],
    [{ [list]: channelList(current, other) }, 734],
    [{ [list]: channelList(channel('||private-personal','private-other')) }, 734],
    [{ [list]: channelList({ ...noHandle, isSelected: true, hasChannel: false }) }, 733],
    [{ [list]: channelList(channel('||')) }, 733],
    [{ [list]: channelList(current), [menu]: { ...active(), responseContext: contextFor('private-other||') } }, 739],
    [{ [list]: channelList(current), browse: { ...library, responseContext: contextFor('private-other||') } }, 769],
    [{ [list]: channelList(current), browse: guest }, 758],
    [{ [list]: channelList(current), browse: { contents: library.contents } }, 770],
    [{ [list]: channelList(current), browse: { responseContext: signed } }, 771]
  ]) {
    const app = setup({ [menu]: active(), ...routes })
    await assert.rejects(app.auth.webLogin(), e => {
      assert.equal(e.details.code, code)
      privateLogs(app, e)
      return true
    })
    assert.equal(app.calls.length, code >= 750 ? 4 : 3)
    await assert.rejects(app.caps['library@1'].getUserPlaylists(), e => e.code === 'auth-required')
  }
})

test('neither a web hint nor an unselected account can take the place of an active identity', async () => {
  const page = '<script>ytcfg.set({"SESSION_INDEX":2,"LOGGED_IN":true,"DATASYNC_ID":"||private-personal"});</script>'
  for (const [routes, code] of [
    [{ [menu]: { ...active(), responseContext: contextFor('private-wrong||') } }, 709],
    [{ [list]: channelList({ ...channel('||private-personal'), isSelected: false }) }, 737],
    [{ [list]: channelList({ ...noHandle, isSelected: true }) }, 733],
    [{ [list]: channelList(channel('private-brand||private-personal')) }, 739],
    [{ [menu]: guest }, 698],
    [{ [menu]: { actions: [] } }, 702]
  ]) {
    const app = setup({ '/': page, [menu]: active(), ...routes })
    await assert.rejects(app.auth.webLogin(), e => e.details.code === code)
    assert.ok(app.calls.every(c => c.path !== 'browse'))
    privateLogs(app)
  }
})

test('a tokenless selected row requires two signed-in server identity confirmations, never a single page or menu hint', async () => {
  const sync = contextFor('||private-subject')
  const byName = channelList({ ...noHandle, isSelected: true })
  const routes = {
    [menu]: { ...active(), responseContext: sync },
    [list]: { ...byName, responseContext: sync }
  }
  const app = setup(routes)
  const { credentials } = await app.auth.webLogin()
  assert.match(credentials.userid, /^ytm-[a-f0-9]{64}$/)
  assert.equal(await app.auth.validate(credentials), 'valid')
  privateLogs(app)
  for (const change of [
    { [menu]: active() }, { [list]: byName },
    { [list]: { ...byName, responseContext: { mainAppWebResponseContext: { datasyncId: '||private-subject' } } } }
  ]) {
    const rejected = setup({ ...routes, ...change })
    await assert.rejects(rejected.auth.webLogin(), e => e.code === 'invalid-profile' && e.details.code === 733)
    assert.equal(rejected.calls.length, 3)
    privateLogs(rejected)
  }
})

test('the Music menu and library surround a WEB channel switcher with its own origin-bound signature', async () => {
  const www = 'https://www.youtube.com'
  const app = setup({
    [menu]: { ...active(), responseContext: { ...signed, visitorData: 'private-music' } },
    [list]: c => {
      const h = c.headers, b = c.json
      const t = h.Authorization.match(/^SAPISIDHASH (\d+)_/)?.[1]
      const hash = createHash('sha1').update(t + ' secret-SAPISID ' + www).digest('hex')
      if (new URL(c.url).origin !== www || h.Origin !== www || h['X-Origin'] !== www ||
          h.Referer !== www + '/' || h.Authorization !== 'SAPISIDHASH ' + t + '_' + hash ||
          h['X-YouTube-Client-Name'] !== '1' || h['X-Goog-AuthUser'] !== '2' ||
          h['X-YouTube-Client-Version'] !== b.context.client.clientVersion ||
          b.context.client.clientName !== 'WEB' || !/^2\.\d{8}\./.test(b.context.client.clientVersion) ||
          b.requestType !== 'ACCOUNTS_LIST_REQUEST_TYPE_CHANNEL_SWITCHER' ||
          b.callCircumstance !== 'SWITCHING_USERS_FULL') return reply({ responseContext: signed, selectText: {} })
      return reply({ responseContext: { ...signed, visitorData: 'private-www' },
        onResponseReceivedActions: channelList(channel('||private-account')).actions })
    }
  })
  const { credentials } = await app.auth.webLogin()
  assert.equal(credentials.cookieScope, 'youtube.com')
  assert.equal((await app.auth.getProfile(credentials)).userId, credentials.userid)
  assert.deepEqual(app.calls.map(c => c.path), ['/', menu, list, 'browse', menu, list])
  for (const c of app.calls) {
    assert.equal(c.cookies, false)
    assert.equal(c.redirect, 'error')
    assert.equal(new URL(c.url).origin, c.path === list ? www : origin)
    if (c.path === '/') continue
    assert.equal(c.json.context.client.clientName, c.path === list ? 'WEB' : 'WEB_REMIX')
    assert.equal(c.json.context.user.onBehalfOfUser, undefined)
    assert.equal(c.headers['X-Goog-AuthUser'], '2')
    assert.doesNotMatch(JSON.stringify(c), /private-www|private-account/)
  }
  assert.equal(app.calls[3].json.browseId, 'FEmusic_liked_playlists')
  assert.equal(app.calls[3].headers['X-Goog-Visitor-Id'], 'private-music')
  privateLogs(app)
})

test('music-only and legacy cookies never travel to a sibling domain, even during profile checks', async () => {
  const app = setup({ [menu]: active(), [list]: channelList({ ...noHandle, isSelected: true, channelHandle: '@test' }) },
    { cookies: pair.map(row => ({ ...row, domain: 'music.youtube.com', hostOnly: true })) })
  const { credentials } = await app.auth.webLogin()
  assert.equal(credentials.cookieScope, undefined)
  for (const cookieScope of [undefined, 'other.example', '.youtube.com']) {
    assert.equal((await app.auth.getProfile({ ...credentials, cookieScope })).userId, '@test')
  }
  for (const c of app.calls) {
    assert.equal(new URL(c.url).origin, origin)
    if (c.path === list) {
      assert.equal(c.headers.Origin, origin)
      assert.equal(c.json.context.client.clientName, 'WEB')
    }
  }
  privateLogs(app)
})

test('switcher response wrappers accept only known item renderers and preserve every disagreement', async () => {
  const item = { ...channel('||private-personal'), channelHandle: '@selected' }
  const wrapper = { accountItemSectionRenderer: { contents: [{ accountItem: item }] } }
  for (const data of [wrapper, { onResponseReceivedEndpoints: [wrapper] }, { onResponseReceivedCommands: [wrapper] },
    { updateChannelSwitcherPageAction: channelList(item).actions[0].updateChannelSwitcherPageAction },
    { continuationContents: { accountItemRenderer: item } }]) {
    const app = setup({ [menu]: { onResponseReceivedCommands: active().actions }, [list]: data })
    assert.equal((await app.auth.webLogin()).credentials.userid, '@selected')
    assert.equal(app.calls.at(-1).json.browseId, 'FEmusic_liked_playlists')
    privateLogs(app)
  }
  for (const data of [{ actions: [], unrelated: wrapper }, { responseContext: wrapper }, { trackingParams: wrapper },
    { actions: [item] }, { ...channelList(item), onResponseReceivedCommands: [
      { accountItem: { ...item, channelHandle: '@private-other' } }
    ] }, { ...channelList(item), contents: [{ accountItem: null }] }]) {
    const app = setup({ [menu]: active(), [list]: data })
    await assert.rejects(app.auth.webLogin(), e => ['channel-list', 'identity-conflict'].includes(e.details.reason))
    assert.equal(app.calls.length, 3)
    privateLogs(app)
  }
})

test('channel-list export encodes only known response shapes, counts and sign-in flags', async () => {
  const secret = 'private-hidden'
  for (const [payload, code] of [
    [{ actions: [] }, 736],
    [{ accountItemRenderer: null }, 898],
    [{ accountItem: null, responseContext: signed }, 899],
    [{ selectText: secret }, 874],
    [{ selectText: secret, responseContext: signed }, 875],
    [{ actions: [{}, {}], responseContext: signed }, 885],
    [{ actions: [{ channelSwitcherPageRenderer: { contents: [] } }] }, 866],
    [{ contents: [{ accountItemSectionRenderer: {} }, { accountItemSectionRenderer: {} }] }, 860],
    [{ onResponseReceivedEndpoints: [{ [secret + 'Renderer']: secret }] }, 878],
    [{ responseContext: signed }, 895],
    [{ [secret + 'Renderer']: { accountItemRenderer: channel(secret) } }, 890]
  ]) {
    const app = setup({ [menu]: active(), [list]: payload })
    await assert.rejects(app.auth.webLogin(), e => {
      assert.equal(e.details.code, code)
      assert.equal(e.details.reason, 'channel-list')
      assert.equal(e.details.structure.rows, 0)
      assert.equal(e.details.structure.selected, 0)
      assert.ok(Object.values(e.details.structure).every(n => typeof n === 'boolean' || Number.isInteger(n)))
      privateLogs(app, e)
      return true
    })
    assert.equal(app.calls.length, 3)
    privateLogs(app)
  }
  const app = setup({ [menu]: active(), [list]: { ...guest, selectText: secret } })
  await assert.rejects(app.auth.webLogin(), e => e.details.code === 728)
  privateLogs(app)
})

test('a switcher-only identity hint can veto a library mismatch but cannot identify a tokenless account', async () => {
  const row = { ...noHandle, isSelected: true }
  const routes = {
    [menu]: active(),
    [list]: { ...channelList({ ...row, channelHandle: '@selected' }), responseContext: contextFor('||private-one') },
    browse: { ...library, responseContext: contextFor('||private-two') }
  }
  const mismatch = setup(routes)
  await assert.rejects(mismatch.auth.webLogin(), e => e.details.code === 769)
  assert.equal(mismatch.calls.length, 4)
  const unknown = setup({ ...routes, [list]: { ...channelList(row), responseContext: contextFor('||private-one') } })
  await assert.rejects(unknown.auth.webLogin(), e => e.details.code === 733)
  assert.equal(unknown.calls.length, 3)
  privateLogs(mismatch)
  privateLogs(unknown)
})
