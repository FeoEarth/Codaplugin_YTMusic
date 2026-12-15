import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { packageId, sha } from './package-id.mjs'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { zipSync } from 'fflate'

const read = path => JSON.parse(readFileSync(path, 'utf8'))
const format = obj => JSON.stringify(obj, null, 2) + '\n'
const manifest = read('plugin.json')
const { id, name, version, author, repository } = manifest
assert.equal(version, read('package.json').version)
assert.equal(sha(readFileSync('sdk/coda.d.ts')), 'e3d6f99096381d57af2e6767c75d23265165ccacba126be380bd1e178caf087e')
const candidate = process.argv.includes('--candidate')
function revision() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  assert.equal(git('status', '--porcelain', '--untracked-files=normal'), '', 'Commit the complete source before packaging a candidate')
  const head = git('rev-parse', 'HEAD')
  assert.match(head, /^[0-9a-f]{40}$/)
  return head
}
const commit = candidate ? revision() : undefined
const series = 'RC'
const buildId = commit ? series + '-' + commit.slice(0, 12) : ''
async function bundle(entry, path, variant) {
  const output = await build({
    entryPoints: [entry], bundle: true, platform: 'neutral', target: ['es2020', 'safari16'],
    format: 'cjs', charset: 'utf8', write: false, legalComments: 'none',
    define: { __YTM_BUILD__: JSON.stringify(buildId) },
    banner: { js: '// SPDX-License-Identifier: AGPL-3.0-or-later\n// Source: ' + repository + '/tree/' + (commit ?? 'v' + version) }
  })
  const files = { 'index.js': output.outputFiles[0].contents }
  for (const file of ['plugin.json', 'locales/en.json', 'locales/zh-Hans.json', 'locales/zh-Hant.json', 'LICENSE', 'THIRD_PARTY.md']) {
    files[file] = readFileSync(file)
  }
  if (commit) {
    const marked = read('plugin.json')
    marked.version = version + '-' + series.toLowerCase() + '.' + commit.slice(0, 12)
    marked.name += ' ' + buildId
    files['plugin.json'] = Buffer.from(format(marked))
  } else if (variant) {
    // Alternate entry points share the account schema, never the interactive permissions.
    const options = read(variant)
    const alternate = read('plugin.json')
    alternate.name = options.name
    alternate.description = alternate.sources[0].enableNotice = options.notice
    alternate.permissions = ['net', 'files.pick']
    alternate.hosts = alternate.hosts.filter(host => host !== 'youtube.com')
    files['plugin.json'] = Buffer.from(format(alternate))
    for (const [lang, labels] of Object.entries(options.locales)) {
      const file = 'locales/' + lang + '.json'
      files[file] = Buffer.from(format({ ...read(file), ...labels }))
    }
  } else {
    for (const [file, bytes] of Object.entries(files)) {
      mkdirSync('dist/plugin/' + file.split('/').slice(0, -1).join('/'), { recursive: true })
      writeFileSync('dist/plugin/' + file, bytes)
    }
  }
  // ZIP stores local wall time. Use fixed components across build time zones.
  const bytes = zipSync(files, { level: 9, mtime: new Date(2020, 0, 1, 0, 0, 0) })
  mkdirSync('dist/' + path.split('/').slice(0, -1).join('/'), { recursive: true })
  writeFileSync('dist/' + path, bytes)
  console.log(path, sha(bytes))
  return bytes
}

if (commit) {
  const file = id + '-' + version + '-' + buildId + '.codaplugin'
  const archive = await bundle('src/index.ts', 'candidate/' + file)
  const receipt = packageId(archive)
  assert.equal(receipt.sourceCommit, commit)
  writeFileSync('dist/candidate/receipt.json', format({ file, ...receipt }))
  writeFileSync('dist/candidate/SHA256SUMS', receipt.archiveSha256 + '  ' + file + '\n')
  console.log('Installed SHA-256', receipt.installedSha256)
  process.exit(0)
}

if (process.argv.includes('--oauth-experiment')) {
  await bundle('tools/oauth-desktop/signin.ts', 'experiments/oauth.codaplugin', 'tools/oauth-desktop/experiment.json')
  process.exit(0)
}

const filename = id + '.codaplugin'
const archive = await bundle('src/index.ts', filename)
const advanced = 'advanced/youtube-music-import.codaplugin'
await bundle('tools/import.ts', advanced, 'tools/import.json')
const sha256 = sha(archive)
const raw = repository.replace('https://github.com/', 'https://raw.githubusercontent.com/')
const update = { version, url: raw + '/v' + version + '/' + filename, sha256 }
const index = { name: 'FeoEarth · YouTube Music', plugins: [
  { id, name, author, description: manifest.description['zh-Hans'], ...update }
] }
writeFileSync('dist/index.json', format(index))
writeFileSync('dist/update.json', format(update))
writeFileSync('dist/SHA256SUMS', [filename, 'index.json', 'update.json', advanced].map(path =>
  sha(readFileSync('dist/' + path)) + '  ' + path + '\n').join(''))
