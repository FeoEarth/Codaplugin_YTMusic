// Native calls are test doubles. The JS host preload and plugin are unmodified.
const android = setup.device.platform === 'android'
const importing = testVariant === 'import'
let dispatch, registration
let id = 0
const callbacks = new Map()
const turn = (op, args) => android ? dispatch('test', op, JSON.stringify(args)) :
  globalThis['__coda_' + (op === 'reply' ? 'settle' : op) + '__'](...args)
const pendingCall = (op, args) => new Promise((resolve, reject) => {
  callbacks.set(++id, { resolve, reject })
  turn(op, [id, ...args])
})
let clock = Date.now()
Date.now = () => (clock += 120)
function done(n, ok, value) {
  const cb = callbacks.get(n)
  callbacks.delete(n)
  if (ok) cb.resolve(JSON.parse(value))
  else cb.reject(value)
}
function syncBridge(name, args) {
  switch (name) {
    case 'sources.register': registration = args[1].capabilities; return
    case 'settle': return done(...args)
    case 'hash': return args[0] === 'sha256' ? 'challenge' : 'mock'
    case 'hex.encode': return args[0] === 'test-nonce' ? 'b'.repeat(64) : 'mock'
    case 'random': return 'test-nonce'
    case 'base64.encode': return args[0] === 'challenge' ? 'x'.repeat(43) : typeof args[0] === 'string' ? args[0] : 'test-nonce'
    case 'text.decode': return android ? encoded() : args[0]
    case 'log': case 'ui.toast': return
    default: throw new Error('Unhandled sync ' + name)
  }
}
let response
const encoded = () => typeof response === 'string' ? response : JSON.stringify(response)
function asyncBridge(name, key, args) {
  let result
  if (importing && name === 'files.pick') result = 'test-handle'
  else if (importing && name === 'files.read') {
    response = fixture.cookies.slice(1)
    result = android ? 'e30=' : encoded()
  } else if (!importing && name === 'ui.webSession') result = fixture.web(setup.device.platform, args[0])
  else if (name === 'net.fetch') {
    const init = args[0]
    const body = init.url.startsWith('https://oauth2.googleapis.com/') ?
      Object.fromEntries(args[1].split('&').map(p => p.split('=').map(decodeURIComponent))) : JSON.parse(args[1] || '{}')
    response = fixture.network(init.url, init, body)
    result = { status: 200, headers: {}, body: android ? 'e30=' : encoded() }
  } else throw new Error('Unhandled async ' + name)
  Promise.resolve().then(() => turn('reply', [key, true, result]))
}
if (android) globalThis.__coda_host__ = {
  call(secret, name, json, key) {
    const args = JSON.parse(json)
    if (key) { asyncBridge(name, key, args[1]); return '{}' }
    return JSON.stringify({ value: syncBridge(name, args) })
  }
}
else globalThis.__coda_native__ = { setup, sync: syncBridge, async: asyncBridge, settle: done }
// HOST PRELOAD
if (android) dispatch = globalThis.__coda_setup__('test', setup)
// HOST PRELOAD
pendingCall('activate', []).then(() => scenario((cap, name, args) =>
  pendingCall('invoke', [setup.pluginID, cap, name, android ? args : JSON.stringify(args)]), registration, setup.device.platform))
  .then(result => { turn('deactivate', []); print(result) })
  .catch(e => print('FAIL', e.code, e.message, e.stack))
