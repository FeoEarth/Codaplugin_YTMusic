import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { unzipSync } from 'fflate'
import { decode } from '../scripts/inspect-export.mjs'

const bundles = new Map()
export function bundle(variant = 'web') {
  if (!bundles.has(variant)) {
    const filename = { web: 'youtube-music.codaplugin', import: 'advanced/youtube-music-import.codaplugin',
      experiment: 'experiments/oauth.codaplugin' }[variant]
    const path = variant === 'legacyE' ? 'candidates/1.2.7-E/youtube-music.codaplugin'
      : variant === 'legacyF' ? 'candidates/1.2.7-F-c00d5be7fb1d/youtube-music-1.2.7-F-c00d5be7fb1d.codaplugin'
      : variant === 'legacyG' ? 'candidates/1.2.7-G-43dff672d1eb/youtube-music-1.2.7-G-43dff672d1eb.codaplugin'
      : variant === 'legacyH' ? 'candidates/1.2.7-H-a1eceb73f72d/youtube-music-1.2.7-H-a1eceb73f72d.codaplugin'
      : variant === 'legacyI' ? 'candidates/1.2.7-I-cccd8dc6380a/youtube-music-1.2.7-I-cccd8dc6380a.codaplugin'
      : variant === 'web' && process.env.YTM_PACKAGE || 'dist/' + filename
    const archive = unzipSync(readFileSync(path))
    const file = path => Buffer.from(archive[path]).toString()
    bundles.set(variant, { filename, archive, file, manifest: JSON.parse(file('plugin.json')) })
  }
  return bundles.get(variant)
}
export const { archive, file, manifest } = bundle()
// Candidate Android exports pack the media route into a negative code. Check both fields.
export function androidIssue(e, issue) {
  const code = e.details.code
  const packed = manifest.version.includes('-rc.') && (issue === 922 || issue === 934 || issue >= 936 && issue <= 941)
  return e.details.issue === issue && (packed ? code < 0 && decode(code)?.issue === issue : code === issue)
}

export const reply = (body, status = 200, headers = {}) => ({
  bytes: async () => new Uint8Array(body), json: async () => body, text: async () => typeof body === 'string' ? body : JSON.stringify(body), status, ok: status >= 200 && status < 300,
  headers: { get(name) { return headers[name] ?? null } }
})

// Synthetic bytes for offline bridge tests only. Live checks supply the actual CDN response.
export function prefix(format = 'm4a', range = 'bytes=0-4095', total = 50000) {
  const bytes = format === 'm4a' ? [0,0,0,24,102,116,121,112,105,115,111,109] : [26,69,223,163,159,66,134,129,1,66,247,129]
  const block = new Uint8Array(4096)
  if (range.startsWith('bytes=0-')) block.set(bytes)
  return reply(block, 206, { 'Content-Range': range.replace('=', ' ') + '/' + total })
}

export function host(handler, { lang = 'en', platform = 'ios', openWebSession, openExternal,
  variant = 'web', inputs = [], files, timer = setTimeout, clock } = {}) {
  const { file, manifest } = bundle(variant)
  const table = JSON.parse(file('locales/' + lang + '.json'))
  const logs = []
  const calls = []
  let definition
  const coda = {
    plugin: { id: manifest.id, version: manifest.version },
    sources: {
      register(def) {
        if (definition) throw new Error('Duplicate registration')
        definition = def
      },
      error(code, message, details) { return Object.assign(new Error(message || code), { code, details }) }
    },
    net: { async fetch(url, init) {
      const call = { url, ...init, path: new URL(url).pathname.replace('/youtubei/v1/', '') }
      calls.push(call)
      return handler(call)
    } },
    device: { platform },
    ui: { openWebSession, openExternal, toast: (...args) => logs.push(args) },
    files: files ?? {
      pick: async () => inputs.length ? 'chosen' : null,
      read: async (_, offset, length) => {
        const data = inputs.shift()
        return Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)).subarray(offset, offset + length)
      }
    },
    log: { warn: (...args) => logs.push(args), debug: (...args) => logs.push(args) },
    crypto: { sha1: (x, enc) => createHash('sha1').update(x).digest(enc), sha256: (x, enc) => createHash('sha256').update(x).digest(enc === 'bytes' ? undefined : enc), randomBytes },
    codec: { utf8: { decode: x => Buffer.from(x).toString('utf8') },
      hex: { encode: x => Buffer.from(x).toString('hex') }, base64: { encode: x => Buffer.from(x).toString('base64url') } },
    i18n: { language: () => lang, text: k => table[k] ?? k }
  }
  const module = { exports: {} }
  runInNewContext(file(manifest.main), { module, setTimeout: timer, clearTimeout, ...(clock && { Date: clock }) }, { timeout: 5000 })
  const dispose = module.exports.activate(coda)
  if (!definition) throw new Error('activate did not register synchronously')
  return { get caps() { return definition.capabilities }, definition, calls, logs, dispose }
}
