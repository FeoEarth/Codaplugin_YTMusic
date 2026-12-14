import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { zipSync } from 'fflate'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const format = obj => JSON.stringify(obj, null, 2) + '\n'
const manifest = read('plugin.json')
const { id, name, version, author, repository } = manifest
assert.equal(version, read('package.json').version)
assert.equal(sha(readFileSync('sdk/coda.d.ts')), 'e3d6f99096381d57af2e6767c75d23265165ccacba126be380bd1e178caf087e')
const output = await build({
  entryPoints: ['src/index.ts'], bundle: true, platform: 'neutral', target: ['es2020', 'safari16'],
  format: 'cjs', charset: 'utf8', write: false, legalComments: 'none',
  banner: { js: '// SPDX-License-Identifier: AGPL-3.0-or-later\n// Source: ' + repository + '/tree/v' + version }
})
const files = { 'index.js': output.outputFiles[0].contents }
for (const path of ['plugin.json', 'locales/en.json', 'locales/zh-Hans.json', 'locales/zh-Hant.json', 'LICENSE', 'THIRD_PARTY.md']) {
  files[path] = readFileSync(path)
}
for (const [path, bytes] of Object.entries(files)) {
  mkdirSync('dist/plugin/' + path.split('/').slice(0, -1).join('/'), { recursive: true })
  writeFileSync('dist/plugin/' + path, bytes)
}
const digest = sha(Object.entries(files).map(([path, bytes]) => path + '\0' + sha(bytes)).sort().join('\n'))
// ZIP stores local wall time. Construct the same components in every build time zone.
const archive = zipSync(files, { level: 9, mtime: new Date(2020, 0, 1, 0, 0, 0) })
const filename = id + '.codaplugin'
const sha256 = sha(archive)
const raw = repository.replace('https://github.com/', 'https://raw.githubusercontent.com/')
const update = { version, url: raw + '/v' + version + '/' + filename, sha256 }
const index = { name: 'FeoEarth · YouTube Music', plugins: [
  { id, name, author, description: manifest.description['zh-Hans'], ...update }
] }
writeFileSync('dist/' + filename, archive)
writeFileSync('dist/index.json', format(index))
writeFileSync('dist/update.json', format(update))
writeFileSync('dist/SHA256SUMS', [filename, 'index.json', 'update.json'].map(path =>
  sha(readFileSync('dist/' + path)) + '  ' + path + '\n').join(''))
console.log('Content digest', digest)
console.log(filename, sha256)
