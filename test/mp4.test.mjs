import { fixture } from './mp4-fixture.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['src/mp4.ts'], bundle: true, platform: 'neutral', format: 'esm', write: false
})
const { inspectMP4 } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

// Local structural checks only. Neither an online source nor a playback test.
const limit = 128 * 1024
function box(type, ...parts) {
  const bytes = Buffer.concat([Buffer.alloc(8), ...parts])
  bytes.writeUInt32BE(bytes.length)
  bytes.write(type, 4)
  return bytes
}
const ftyp = box('ftyp', Buffer.from('isom0000iso2'))
const empty = box('free')

test('a prefix is bounded and fourcc strings outside the box hierarchy never establish audio', () => {
  const fake = Buffer.from('traksounmp4aesds')
  for (const bytes of [Buffer.alloc(0), Buffer.alloc(4096), fake, ftyp.subarray(0, 4),
    Buffer.concat([ftyp, box('moov', fake)]), Buffer.concat([ftyp, box('pssh')]),
    Buffer.concat([ftyp, box('free', Buffer.alloc(limit))]),
    Buffer.concat([ftyp, box('free', Buffer.alloc(limit - ftyp.length - 8))]),
    Buffer.concat([ftyp, ...Array(512).fill(empty)])]) assert.equal(inspectMP4(bytes), 'invalid')
  const next = Buffer.concat([ftyp, box('moov', Buffer.alloc(4096))])
  assert.equal(inspectMP4(next.subarray(0, 4096)), 'more')
  assert.equal(inspectMP4(next), 'invalid')
  next.writeUInt32BE(limit, ftyp.length)
  assert.equal(inspectMP4(next), 'invalid')
})

const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 5000 }).stdout || ''
const skip = (!encoders.includes(' aac ') || !encoders.includes(' mpeg4 ')) && 'FFmpeg encoders unavailable'
test('complete moov distinguishes a single AAC track from mixed, silent and ambiguous files', { skip }, () => {
  for (const [tracks, expected] of [
    [['audio'], 'audio'], [['video', 'audio'], 'muxed'], [['audio', 'video'], 'muxed'],
    [['video'], 'invalid'], [['audio', 'audio'], 'invalid']
  ]) {
    const bytes = fixture(...tracks)
    const start = bytes.indexOf('moov') - 4
    const end = start + bytes.readUInt32BE(start)
    assert.equal(inspectMP4(bytes.subarray(0, end - 1)), 'more')
    assert.equal(inspectMP4(bytes.subarray(0, end)), expected)
    assert.equal(inspectMP4(bytes.subarray(0, 4096)), expected)
    assert.equal(inspectMP4(Buffer.concat([empty, bytes]).subarray(8)), expected)
  }
})

test('the second range can complete the same initialization but never override protection or malformed children', { skip }, () => {
  const bytes = fixture('audio')
  const start = bytes.indexOf('moov') - 4
  const end = start + bytes.readUInt32BE(start)
  const padded = Buffer.concat([bytes.subarray(0, start), box('free', Buffer.alloc(4070)), bytes.subarray(start)])
  assert.equal(inspectMP4(padded.subarray(0, 4096)), 'more')
  assert.equal(inspectMP4(padded), 'audio')
  assert.equal(inspectMP4(Buffer.concat([bytes, bytes.subarray(start, end)])), 'invalid')
  for (const [tag, replacement] of [['mp4a', 'enca'], ['esds', 'sinf'], ['soun', 'vide'], ['soun', 'hint'],
    ['mvex', 'pssh'], ['esds', 'free'], ['mdia', 'skip'], ['dref', 'free']]) {
    const copy = Buffer.from(bytes)
    const at = copy.indexOf(tag)
    assert.ok(at > 0)
    copy.write(replacement, at)
    assert.equal(inspectMP4(copy), 'invalid', tag)
  }
  for (const [tag, offset, value] of [['trak', -4, 0], ['hdlr', -4, 1], ['minf', -4, 0xffffffff],
    ['stsd', 8, 2], ['url ', 4, 0], ['esds', 8, 0]]) {
    const copy = Buffer.from(bytes)
    copy.writeUInt32BE(value, copy.indexOf(tag) + offset)
    assert.equal(inspectMP4(copy), 'invalid', tag)
  }
})
