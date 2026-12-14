// Public checks only. Request the addresses an installed host will actually read.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'

const root = 'https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/'
const local = JSON.parse(readFileSync('plugin.json'))
const tag = 'v' + local.version
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
function download(url, path) {
  assert.ok(url.startsWith(root))
  const data = execFileSync('curl', ['--fail', '--silent', '--show-error', '--max-time', '25',
    '--retry', '2', '--proto', '=https', url], { maxBuffer: 32 * 1024 * 1024 })
  assert.equal(sha(data), sha(readFileSync(path)), 'Remote file differs from ' + path)
  console.log('Verified', url)
  return data
}

const index = JSON.parse(download(root + 'main/index.json', 'index.json')).plugins[0]
const update = JSON.parse(download(local.updateURL, 'update.json'))
for (const key of ['version', 'url', 'sha256']) assert.equal(update[key], index[key])
const name = local.id + '.codaplugin'
assert.equal(index.url, root + tag + '/' + name)
const bytes = download(index.url, name)
assert.equal(sha(bytes), index.sha256)
const files = unzipSync(bytes)
assert.deepEqual(JSON.parse(Buffer.from(files['plugin.json'])), local)
assert.ok(files[local.main].length)
for (const path of ['index.json', 'update.json', 'SHA256SUMS', 'advanced/youtube-music-import.codaplugin', 'LOGIN.md', 'DIAGNOSTICS.md', 'PLAYBACK.md', 'VERIFICATION.md']) download(root + tag + '/' + path, path)
console.log('Published ZIP SHA-256', sha(bytes))
