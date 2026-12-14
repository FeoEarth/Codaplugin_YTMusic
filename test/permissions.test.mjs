import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host, manifest, reply } from './host.mjs'

const music = 'music.youtube.com', web = 'www.youtube.com'
const list = 'account/accounts_list', menu = 'account/account_menu'
const context = { mainAppWebResponseContext: { loggedOut: false, datasyncId: '||private-sync' } }
const base = { accountName: { simpleText: 'private-display' } }
const current = { ...base, isSelected: true, serviceEndpoint: { selectActiveIdentityEndpoint: {
  supportedTokens: [{ datasyncIdToken: { datasyncIdToken: '||private-sync' } }]
} } }
const page = { channelSwitcherPageRenderer: { contents: [{ accountItemRenderer: current }] } }
const playlists = { responseContext: context, contents: { gridRenderer: { items: [{ musicTwoRowItemRenderer: {
  title: 'private-playlist', navigationEndpoint: { browseEndpoint: { browseId: 'VLPLfixture' } }
} }] } } }
const denied = (code = 'permission-denied') => {
  throw { code, message: 'private-error https://private.invalid/', details: { status: 403, secret: 'private-details' } }
}

// Model the retained host set after an update, independent of what is
// declared in the package. The native permission check happens before HTTP.
function upgrade({ lang = 'zh-Hans', platform = 'android', domain = '.youtube.com', routes = {} } = {}) {
  const grants = new Set(manifest.hosts.filter(h => h !== web))
  const delivered = []
  const app = host(c => {
    const hostname = new URL(c.url).hostname
    if (!grants.has(hostname)) denied()
    delivered.push(c.path)
    if (routes[c.path]) return routes[c.path](c)
    if (c.path === '/') return reply('<script>ytcfg.set({"LOGGED_IN":true,"SESSION_INDEX":2});</script>')
    if (c.path === menu) return reply({ activeAccountHeaderRenderer: base, responseContext: context })
    if (c.path === list) return reply({ page, responseContext: context })
    if (c.path === 'browse' && c.json.browseId === 'FEmusic_liked_playlists') return reply(playlists)
    throw Error('unexpected request')
  }, { platform, lang, openWebSession: () => ({
    url: 'https://' + music + '/',
    cookies: ['SAPISID', 'SID'].map(name => ({ domain, name, value: 'private-' + name, path: '/' }))
  }) })
  return Object.assign(app, { grants, delivered, auth: app.caps['auth@1'] })
}

const toasts = app => app.logs.filter(row => row.length === 1).map(row => row[0])
function clean(app, e) {
  assert.doesNotMatch(JSON.stringify([app.logs, e?.details, e?.message]), /private-|https?:|SAPISID|Cookie:|Authorization:|youtubei\/|authuser=|@/i)
}

test('two blocked upgrades stop at 744, granting just www enables fresh verification, restore and private library', async () => {
  const app = upgrade()
  assert.equal(manifest.hosts.filter(h => h === web).length, 1)
  assert.deepEqual(manifest.hosts.filter(h => h.includes('*')), ['*.googlevideo.com'])
  for (let attempt = 1; attempt <= 2; attempt++) {
    await assert.rejects(app.auth.webLogin(), e => {
      assert.equal(e.code, 'permission-denied')
      assert.equal(e.details.code, 744)
      assert.equal(e.details.status, undefined)
      assert.equal(e.details.stage, 'channel')
      assert.match(e.message, /前往权限管理.*高级网络设置.*www\.youtube\.com.*保存更改/)
      clean(app, e)
      return true
    })
    assert.equal(app.calls.length, 3 * attempt)
    assert.deepEqual(app.delivered.slice(-2), ['/', menu])
    assert.equal(app.delivered.length, 2 * attempt)
    assert.match(toasts(app).at(-1), /^744 · www\.youtube\.com.*高级网络设置/)
    await assert.rejects(app.caps['library@1'].getUserPlaylists(), e => e.code === 'auth-required')
  }
  app.grants.add(web)
  const { credentials } = await app.auth.webLogin()
  assert.deepEqual(app.delivered.slice(-4), ['/', menu, list, 'browse'])
  assert.equal(credentials.cookieScope, 'youtube.com')
  assert.match(credentials.userid, /^ytm-[a-f0-9]{64}$/)
  assert.equal((await app.auth.getProfile(credentials)).userId, credentials.userid)
  const restored = upgrade()
  restored.grants.add(web)
  await restored.auth.restoreSession(credentials)
  assert.equal(await restored.auth.validate(credentials), 'valid')
  const library = await restored.caps['library@1'].getUserPlaylists()
  assert.equal(library.length, 1)
  assert.equal(library[0].id, 'PLfixture')
  assert.deepEqual(restored.delivered, [menu, list, 'browse'])
  for (const c of [...app.calls, ...restored.calls]) {
    assert.equal(new URL(c.url).hostname, c.path === list ? web : music)
    assert.equal(c.cookies, false)
    assert.equal(c.redirect, 'error')
    if (c.path !== '/') assert.equal(c.headers['X-Goog-AuthUser'], '2')
  }
  restored.grants.delete(web)
  assert.equal(await restored.auth.validate(credentials), 'unknown')
  await assert.rejects(restored.auth.getProfile(credentials), e => e.details.code === 744)
  assert.equal(toasts(restored).length, 0)
  restored.grants.add(web)
  assert.equal(await restored.auth.validate(credentials), 'valid')
  assert.equal(toasts(app).length, 2)
  clean(app)
  clean(restored)
})

test('host denials direct only the relevant origin to permission settings, without retry or credential leakage', async () => {
  for (const lang of ['zh-Hans', 'zh-Hant', 'en']) {
    for (const platform of ['android', 'ios', 'macos']) {
      const app = upgrade({ lang, platform })
      await assert.rejects(app.auth.webLogin(), e => {
        assert.equal(e.details.code, 744)
        assert.ok(e.message.includes(web))
        assert.ok(!e.message.includes(music))
        if (platform !== 'android') assert.doesNotMatch(e.message, /高级网络设置|進階網路設定|Advanced network settings/)
        clean(app, e)
        return true
      })
      assert.equal(toasts(app).length, platform === 'android' ? 1 : 0)
      for (const text of toasts(app)) assert.ok(text.startsWith('744 · ' + web) && text.length <= 90)
    }
    const scoped = upgrade({ lang, domain: music, routes: { [list]: () => denied('permission') } })
    await assert.rejects(scoped.auth.webLogin(), e => {
      assert.equal(e.code, 'permission-denied')
      assert.equal(e.details.code, 748)
      assert.ok(e.message.includes(music))
      assert.ok(!e.message.includes(web))
      clean(scoped, e)
      return true
    })
    assert.deepEqual(scoped.delivered, ['/', menu, list])
    assert.ok(scoped.calls.every(c => new URL(c.url).hostname === music))
  }
})

test('granting www does not conflate server denial, absent switcher rows or guest library with host denial', async () => {
  for (const [routes, code] of [
    [{ [list]: () => reply({}, 403) }, 729],
    [{ [list]: () => reply({ error: { status: 'PERMISSION_DENIED', message: 'private-text' } }) }, 729],
    [{ [list]: () => reply({ actions: [] }) }, 736],
    [{ [list]: () => reply({ page: { channelSwitcherPageRenderer: { contents: [] } }, responseContext: context }) }, 867],
    [{ [list]: () => reply({ selectText: 'private-name', responseContext: context }) }, 875],
    [{ browse: () => reply({ ...playlists, responseContext: { mainAppWebResponseContext: { loggedOut: true } } }) }, 758],
    [{ browse: () => reply({ ...playlists, responseContext: { mainAppWebResponseContext: {
      loggedOut: false, datasyncId: '||private-other'
    } } }) }, 769]
  ]) {
    const app = upgrade({ routes })
    app.grants.add(web)
    await assert.rejects(app.auth.webLogin(), e => {
      assert.equal(e.details.code, code)
      assert.notEqual(e.code, 'permission-denied')
      assert.ok(!e.message.includes(web))
      clean(app, e)
      return true
    })
    assert.equal(app.delivered.length, routes.browse ? 4 : 3)
    await assert.rejects(app.caps['library@1'].getUserPlaylists(), e => e.code === 'auth-required')
  }
})

test('an active menu with its own stable handle needs no www grant or permission probe', async () => {
  const app = upgrade({ routes: { [menu]: () => reply({
    activeAccountHeaderRenderer: { ...base, channelHandle: '@handle' }, responseContext: context
  }) } })
  const { credentials } = await app.auth.webLogin()
  assert.equal(credentials.userid, '@handle')
  assert.deepEqual(app.delivered, ['/', menu, 'browse'])
  assert.equal(app.calls.length, 3)
  assert.equal(toasts(app).length, 0)
})

test('typed switcher menus and pages merge only selected rows with common stable proof', async () => {
  const menuFor = row => ({ multiPageMenuRenderer: { sections: [{ accountSectionListRenderer: { contents: [
    { accountItemSectionRenderer: { contents: [{ accountItem: row }] } }
  ] } }] } })
  for (const wrapper of [{ menu: menuFor(current) }, { popup: { popupContent: menuFor(current) } },
    { sections: menuFor(current).multiPageMenuRenderer.sections }, { page },
    { page, menu: menuFor({ ...current, channelHandle: '@selected' }) }]) {
    const app = upgrade({ routes: { [list]: () => reply(wrapper) } })
    app.grants.add(web)
    const { credentials } = await app.auth.webLogin()
    assert.equal(await app.auth.validate(credentials), 'valid')
    clean(app)
  }
  for (const row of [{ ...current, accountName: 'private-different' }, { ...base, isSelected: true, channelHandle: '@other' },
    { ...current, isDisabled: true }]) {
    const app = upgrade({ routes: { [list]: () => reply({ page, menu: menuFor(row) }) } })
    app.grants.add(web)
    await assert.rejects(app.auth.webLogin(), e => e.details.code === 734 || e.details.code === 738)
    assert.equal(app.delivered.length, 3)
    clean(app)
  }
})

test('denials on the Music origin or before the web callback do not prompt a www grant', async () => {
  for (const [path, code, attempts] of [['/', 684, 1], [menu, 714, 2], ['browse', 774, 4]]) {
    const app = upgrade({ routes: { [path]: () => denied('permission') } })
    app.grants.add(web)
    await assert.rejects(app.auth.webLogin(), e => {
      assert.equal(e.code, 'permission-denied')
      assert.equal(e.details.code, code)
      assert.equal(e.details.status, undefined)
      assert.ok(!e.message.includes(web))
      clean(app, e)
      return true
    })
    assert.equal(app.calls.length, attempts)
    assert.equal(toasts(app).some(t => t.includes(web)), false)
  }
  const app = host(() => { throw Error('unexpected network') }, {
    platform: 'android', openWebSession: () => denied('permission')
  })
  await assert.rejects(app.caps['auth@1'].webLogin(), e => e.code === 'permission-denied' && e.details.code === 624)
  assert.equal(app.calls.length, 0)
  assert.equal(toasts(app).some(t => t.includes(web)), false)
  clean(app)
})
