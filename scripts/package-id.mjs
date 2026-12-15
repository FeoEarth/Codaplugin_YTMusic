import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { unzipSync } from 'fflate'
import assert from 'node:assert/strict'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')

// The SHA printed in Android's plugin details covers the installed files,
// not the compressed ZIP. Mirror the two hosts for our fixed file set.
export function packageId(bytes) {
  const files = unzipSync(bytes)
  const paths = Object.keys(files).filter(p => p !== 'coda.sig.json')
  paths.sort((a, b) => Buffer.compare(Buffer.from(a.normalize('NFC')), Buffer.from(b.normalize('NFC'))))
  assert.deepEqual(paths, ['LICENSE', 'THIRD_PARTY.md', 'index.js', 'locales/en.json',
    'locales/zh-Hans.json', 'locales/zh-Hant.json', 'plugin.json'])
  const installed = paths.map(p => p + '\0' + sha(files[p])).join('\n')
  const { id, version, main } = JSON.parse(Buffer.from(files['plugin.json']).toString())
  assert.equal(id, 'youtube-music')
  assert.equal(main, 'index.js')
  assert.match(version, /^\d+\.\d+\.\d+(?:-(?:[fghij]|rc)\.[0-9a-f]{12})?$/)
  const entry = Buffer.from(files[main]).toString()
  const sourceCommit = entry.match(/^\/\/ Source: https:\/\/github\.com\/FeoEarth\/Codaplugin_YTMusic\/tree\/([a-f0-9]{40})$/m)?.[1]
  const series = version.match(/-([fghij]|rc)\./)?.[1]
  if (series) {
    assert.ok(sourceCommit && version.endsWith(sourceCommit.slice(0, 12)))
    assert.ok(entry.includes('"' + series.toUpperCase() + '-' + sourceCommit.slice(0, 12) + '"'))
    assert.doesNotMatch(entry, /ytopen|\.openExternal\(/i)
  }
  return { id, version, sourceCommit, main, archiveSha256: sha(bytes),
    installedSha256: sha(installed), entrySha256: sha(files[main]) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const path of process.argv.slice(2)) console.log(JSON.stringify(packageId(readFileSync(path)), null, 2))
}
