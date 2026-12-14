import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import vm from 'node:vm'
import { archive, file, host, manifest, reply } from './host.mjs'

const read = path => JSON.parse(readFileSync(path, 'utf8'))
test('ZIP, exact permission set, subscription and update SHA-256', () => {
  const { version, id } = manifest
  assert.equal(manifest.coda, 1)
  assert.equal(manifest.main, 'index.js')
  assert.equal(version, read('package.json').version)
  assert.deepEqual(manifest.permissions, ['net', 'ui.web', 'files.pick'])
  assert.deepEqual(manifest.hosts.sort(), ['music.youtube.com', 'oauth2.googleapis.com', 's.youtube.com', 'youtube.com', 'youtubei.googleapis.com'])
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
    platform: 'macos', inputs: ctx.fixture.inputs(), openExternal: ctx.fixture.opened,
    openWebSession: async () => ({ cookies: ctx.fixture.cookies })
  })
  assert.equal(app.definition.id, manifest.sources[0].id)
  assert.deepEqual(Object.keys(app.caps).sort(), [...manifest.sources[0].requires].sort())
  const registry = Object.fromEntries(Object.entries(app.caps).map(([cap, methods]) =>
    [cap, { members: Object.keys(methods).filter(k => typeof methods[k] === 'function') }]))
  const summary = await ctx.scenario((cap, method, args) => app.caps[cap][method](...args), registry, 'macos')
  assert.match(summary, /^PASS 15 capabilities, 52 methods$/)
  app.dispose()
})
