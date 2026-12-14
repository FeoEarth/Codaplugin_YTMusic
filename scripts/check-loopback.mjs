// Linux/macOS integration check. Real helper, files, HTTP and PKCE. No Google
// account, browser, external network requests or credential input.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { resolve } from 'node:path'
import { host, reply } from '../test/host.mjs'

const dir = mkdtempSync(resolve('dist/loopback-'))
const tool = dir + '/receiver'
const config = dir + '/client.json'
let child, stopped
try {
  execFileSync('go', ['build', '-o', tool, '.'], { cwd: 'tools/oauth-desktop', stdio: 'inherit' })
  writeFileSync(config, JSON.stringify({ installed: {
    client_id: '100-test.apps.googleusercontent.com', client_secret: 'synthetic'
  } }))
  child = spawn(tool, [config], { env: { HOME: dir }, stdio: ['ignore', 'pipe', 'ignore'] })
  stopped = once(child, 'exit')
  await Promise.race([once(child.stdout, 'data'), stopped, new Promise((_, reject) =>
    setTimeout(() => reject(new Error('No listener')), 5000).unref())])
  const folder = readdirSync(dir).find(n => /^Coda-OAuth-\d+$/.test(n))
  assert.ok(folder)
  const names = ['request.json', 'callback.json']
  let authorization
  const app = host(c => {
    if (c.path === '/token') return reply({ error: 'invalid_grant' }, 400)
    throw Error('No account calls allowed')
  }, {
    platform: 'macos', variant: 'experiment',
    files: {
      pick: async () => names.shift(),
      read: async name => readFileSync(dir + '/' + folder + '/' + name)
    },
    async openExternal(raw) {
      const url = new URL(raw)
      assert.equal(url.origin, 'https://accounts.google.com')
      authorization = url.searchParams
      const callback = new URL(authorization.get('redirect_uri'))
      assert.equal(callback.hostname, '127.0.0.1')
      assert.equal(callback.protocol, 'http:')
      callback.searchParams.set('code', '4/synthetic')
      callback.searchParams.set('state', authorization.get('state'))
      callback.searchParams.set('iss', 'https://accounts.google.com')
      await new Promise((resolve, reject) => {
        const req = request(callback, { agent: false, timeout: 3000 }, res => {
          res.resume()
          res.on('end', () => res.statusCode === 200 ? resolve() : reject(new Error('Bad callback')))
        })
        req.on('error', reject).on('timeout', () => req.destroy()).end()
      })
    }
  })
  // Terminate at the mocked exchange. A captured response is not a login.
  await assert.rejects(app.caps['auth@1'].webLogin(), e => e.code === 'auth-required')
  assert.equal(app.calls.length, 1)
  const { url, form } = app.calls[0]
  assert.equal(url, 'https://oauth2.googleapis.com/token')
  assert.equal(form.redirect_uri, authorization.get('redirect_uri'))
  assert.equal(form.code, '4/synthetic')
  assert.equal(createHash('sha256').update(form.code_verifier).digest('base64url'), authorization.get('code_challenge'))
  assert.equal(names.length, 0)
  app.dispose()
  child.kill('SIGINT')
  const [status] = await stopped
  assert.equal(status, 0)
  assert.ok(!readdirSync(dir).includes(folder))
  console.log('PASS desktop receiver, PKCE, rejected synthetic grant and temporary file cleanup')
} finally {
  if (child && child.exitCode === null) child.kill('SIGINT')
  await stopped
  rmSync(dir, { recursive: true, force: true })
}
