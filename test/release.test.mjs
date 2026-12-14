import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import vm from 'node:vm'
import { bundle, archive, file, host, manifest, reply } from './host.mjs'

const read = path => JSON.parse(readFileSync(path, 'utf8'))
test('ZIP, exact permission set, subscription and update SHA-256', () => {
  const { version, id } = manifest
  assert.equal(manifest.coda, 1)
  assert.equal(manifest.main, 'index.js')
  assert.equal(version, read('package.json').version)
  assert.deepEqual(manifest.permissions, ['net', 'ui.web'])
  assert.deepEqual(manifest.hosts.sort(), ['*.googlevideo.com', 'music.youtube.com', 'oauth2.googleapis.com', 's.youtube.com', 'www.youtube.com', 'youtube.com', 'youtubei.googleapis.com'])
  const locales = readdirSync('locales').map(n => 'locales/' + n)
  assert.deepEqual(Object.keys(archive).sort(), ['LICENSE', 'THIRD_PARTY.md', 'index.js', 'plugin.json', ...locales].sort())
  const table = JSON.parse(file('locales/en.json'))
  for (const path of locales) {
    const messages = JSON.parse(file(path))
    assert.deepEqual(Object.keys(messages).sort(), Object.keys(table).sort())
    assert.ok(Object.values(messages).every(x => x.length))
  }
  const entry = file('index.js')
  assert.doesNotMatch(entry, /\brequire\s*\(|\bprocess\.|\bBuffer\b|eval\(|new Function\(|sourceMappingURL/)
  for (const match of entry.matchAll(/\.fail\("([\w-]+)"\)/g)) assert.ok(table[match[1]], match[1])
  const zip = readFileSync('dist/' + id + '.codaplugin')
  const sha256 = createHash('sha256').update(zip).digest('hex')
  const [record] = read('dist/index.json').plugins
  assert.equal(manifest.updateURL, 'https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/update.json')
  assert.equal(record.sha256, sha256)
  assert.equal(record.version, version)
  assert.equal(record.id, id)
  assert.deepEqual(read('dist/update.json'), { version, sha256, url: record.url })
  assert.equal(record.url, 'https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v' + version + '/' + id + '.codaplugin')
})

test('every registered method runs using offline responses', async () => {
  const ctx = vm.createContext({})
  vm.runInContext(readFileSync('test/contract.js', 'utf8'), ctx)
  const app = host(c => reply(ctx.fixture.network(c.url, { headers: {}, ...c }, c.form || c.json)), {
    platform: 'macos', openWebSession: async options => ctx.fixture.web('macos', options)
  })
  assert.equal(app.definition.id, manifest.sources[0].id)
  assert.deepEqual(Object.keys(app.caps).sort(), [...manifest.sources[0].requires].sort())
  const registry = Object.fromEntries(Object.entries(app.caps).map(([cap, methods]) =>
    [cap, { members: Object.keys(methods).filter(k => typeof methods[k] === 'function') }]))
  const summary = await ctx.scenario((cap, method, args) => app.caps[cap][method](...args), registry, 'macos')
  assert.match(summary, /^PASS 15 capabilities, 52 methods$/)
  app.dispose()
})

test('production, optional import and local OAuth experiment have separate entry points', () => {
  assert.equal(read('dist/index.json').plugins.length, 1)
  const web = file('index.js')
  assert.match(web, /ui\.openWebSession\(/)
  assert.doesNotMatch(web, /files\.(pick|read)|code_challenge|authorization_code|code_verifier|request\.json|callback\.json/)
  for (const path of Object.keys(archive).filter(k => k.endsWith('.json'))) {
    assert.doesNotMatch(file(path), /webview\.json|request\.json|callback\.json|files\.pick|pick-session|pick-request|pick-callback|Google Cloud/i)
  }
  // The official handoff is the only external call site in either release.
  for (const js of [web, bundle('import').file('index.js')]) {
    assert.equal(js.match(/\.openExternal\(/g)?.length, 1)
    assert.match(js, /\.openExternal\(origin \+ "\/watch\?v=" \+ item\.id\)/)
  }
  const checks = readFileSync('dist/SHA256SUMS', 'utf8')
  for (const variant of ['import', 'experiment']) {
    const alt = bundle(variant)
    assert.equal(alt.manifest.id, manifest.id)
    assert.equal(alt.manifest.version, manifest.version)
    assert.equal(alt.manifest.sources[0].id, manifest.sources[0].id)
    assert.deepEqual(alt.manifest.permissions, ['net', 'files.pick'])
    assert.ok(!alt.manifest.hosts.includes('youtube.com'))
    const js = alt.file(alt.manifest.main)
    assert.match(js, /files\.pick\(/)
    assert.doesNotMatch(js, /openWebSession/)
    if (variant === 'import') {
      assert.doesNotMatch(js, /code_verifier|authorization_code/)
      const hash = createHash('sha256').update(readFileSync('dist/' + alt.filename)).digest('hex')
      assert.ok(checks.includes(hash + '  ' + alt.filename + '\n'))
    } else {
      assert.match(js, /code_challenge_method/)
      assert.ok(!checks.includes(alt.filename))
    }
  }
})

test('localized risk notices cover service terms, accounts and playback and the handoff fits the Android picker', () => {
  for (const variant of ['web', 'import']) for (const lang of ['zh-Hans', 'zh-Hant', 'en']) {
    const app = bundle(variant)
    const text = app.manifest.sources[0].enableNotice[lang]
    for (const key of [/非官方|unofficial/i, /账号|帳號|account/i, /播放|player/i, /服务条款|服務條款|terms of service/i]) {
      assert.match(text, key)
    }
    const table = JSON.parse(app.file('locales/' + lang + '.json'))
    for (const issue of ['live', 'ads', 'drm', 'cipher', 'ads-cipher', 'manifest', 'unconfirmed', 'envelope']) {
      const line = '[923] ' + table['player-open'] + ' ytopen123456 · ' + table['player-' + issue]
      assert.ok(line.length <= 120, lang + ': ' + issue)
    }
  }
})
