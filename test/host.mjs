import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { unzipSync } from 'fflate'

export const archive = unzipSync(readFileSync('dist/youtube-music.codaplugin'))
export const file = path => Buffer.from(archive[path]).toString()
export const manifest = JSON.parse(file('plugin.json'))
export const reply = (body, status = 200, headers = {}) => ({
  json: async () => body, status, ok: status >= 200 && status < 300,
  headers: { get(name) { return headers[name] ?? null } }
})

export function host(handler, { lang = 'en', platform = 'ios', openWebSession } = {}) {
  const table = JSON.parse(file('locales/' + lang + '.json'))
  const logs = []
  const calls = []
  let definition
  const coda = {
    sources: {
      register(def) {
        if (definition) throw new Error('Duplicate registration')
        definition = def
      },
      error(code, message) { return Object.assign(new Error(message || code), { code }) }
    },
    net: { async fetch(url, init) {
      const call = { url, ...init, path: new URL(url).pathname.replace('/youtubei/v1/', '') }
      calls.push(call)
      return handler(call)
    } },
    device: { platform },
    ui: { openWebSession },
    log: { warn: (...args) => logs.push(args), debug: (...args) => logs.push(args) },
    crypto: { sha1: (x, enc) => createHash('sha1').update(x).digest(enc), randomBytes },
    codec: { base64: { encode: x => Buffer.from(x).toString('base64url') } },
    i18n: { language: () => lang, text: k => table[k] ?? k }
  }
  const module = { exports: {} }
  runInNewContext(file('index.js'), { module, setTimeout, clearTimeout }, { timeout: 5000 })
  const dispose = module.exports.activate(coda)
  if (!definition) throw new Error('activate did not register synchronously')
  return { get caps() { return definition.capabilities }, definition, calls, logs, dispose }
}
