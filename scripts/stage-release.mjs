import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const name = 'youtube-music.codaplugin'
const hash = createHash('sha256').update(readFileSync('dist/' + name)).digest('hex')
const index = JSON.parse(readFileSync('dist/index.json', 'utf8'))
assert.equal(index.plugins[0].sha256, hash)
mkdirSync('advanced', { recursive: true })
for (const file of [name, 'update.json', 'index.json', 'SHA256SUMS', 'advanced/youtube-music-import.codaplugin']) {
  copyFileSync('dist/' + file, file)
}
console.log('Release files refreshed. Verify the links and checksum in VERIFICATION.md before publishing.')
