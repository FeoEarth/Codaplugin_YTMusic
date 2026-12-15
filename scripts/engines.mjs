import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { bundle } from '../test/host.mjs'
import { skippableAds } from '../test/ad-fixture.mjs'
import { testEnvelope } from '../test/envelope.mjs'
import { fixture } from '../test/mp4-fixture.mjs'

const samples = [fixture('audio'), fixture('video', 'audio')].map(bytes =>
  ({ bytes: [...bytes.subarray(0, 4096)], base64: bytes.subarray(0, 4096).toString('base64'), size: bytes.length }))
const common = readFileSync('test/contract.js', 'utf8')
const preloadTest = readFileSync('test/bridge.js', 'utf8')
const sdk = process.env.CODA_ROOT
const android = process.env.CODA_ANDROID_ROOT
if (!sdk || !android) throw new Error('Set CODA_ROOT and CODA_ANDROID_ROOT to the two read-only host checkouts')
const original = readFileSync(sdk + '/Sources/Coda/Core/Plugins/PluginHostPreload.swift', 'utf8')
const appleJS = original.split('#"""')[1].split('"""#')[0]
const androidJS = readFileSync(android + '/app/src/main/assets/coda-host.js', 'utf8')
for (const variant of ['web', 'import']) for (const [engine, platform, preload] of [
  [process.env.JSC || 'jsc', 'ios', appleJS],
  [process.env.JSC || 'jsc', 'macos', appleJS],
  [process.env.QJS || 'qjs', 'android', androidJS]
]) {
  const { file, manifest } = bundle(variant)
  const script = file(manifest.main)
  const setup = { pluginID: manifest.id, pluginVersion: manifest.version, hostVersion: '0.1.7',
    sources: { [manifest.id]: manifest.sources[0] }, device: { platform }, language: 'en',
    locales: { en: JSON.parse(file('locales/en.json')) } }
  const filename = 'dist/test-' + platform + '.js'
  const pieces = preloadTest.split('// HOST PRELOAD')
  const code = ['const pairedSlots = ' + JSON.stringify(skippableAds()),
    'const mediaSamples = ' + JSON.stringify(samples), 'const sampleEnvelope = ' + JSON.stringify(testEnvelope(33, 32)), 'const testVariant = ' + JSON.stringify(variant), 'const setup = ' + JSON.stringify(setup), common, pieces[0], preload,
    pieces[1], '(function(){\n' + script + '\n})()', pieces[2]].join('\n;\n')
  try {
    writeFileSync(filename, code)
    const run = spawnSync(engine, [filename], { encoding: 'utf8', timeout: 30000 })
    console.log(variant, platform, run.stdout?.trim())
    if (run.error) throw run.error
    if (run.status !== 0 || !run.stdout.includes('PASS ' + manifest.sources[0].requires.length + ' capabilities')) {
      throw new Error(run.stderr || 'Contract failed or did not finish')
    }
  } finally { rmSync(filename, { force: true }) }
}
