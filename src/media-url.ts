// No URL global in the standalone engines. Accept only the existing file
// endpoint. Keep signed query bytes intact, including escaping and order.
export function mediaURL(url: string) {
  if (url.length > 16384 || !/^https:\/\/(?:[a-z0-9-]+\.)+googlevideo\.com\/videoplayback\?[^"'\s#\\\x00-\x1f\x7f]+$/i.test(url)) return false
  const host = url.slice(8, url.indexOf('/', 8))
  return host.length <= 253 && host.split('.').every(label => label.length <= 63 && !label.startsWith('-') && !label.endsWith('-'))
}

export const signaturePattern = /^[a-zA-Z0-9_.~-]{1,1024}={0,2}$/
export const redirectCodes = [301, 302, 303, 307, 308]
const required = ['id', 'itag', 'mime', 'expire']
const identity = [...required, 'source', 'clen', 'dur', 'lmt', 'xtags', 'lang', 'drc', 'vb', 'acont', 'audio_track_id']
const keys = new Set([...identity, 's', 'sig', 'signature', 'live', 'sparams', 'lsparams', 'lsig',
  'c', 'cpn', 'cver', 'n', 'sabr', 'ump', 'sq', 'range', 'otf'])

// A repeated field must not resolve differently in JS and the native client.
export function mediaFields(url: string): Map<string, string> | 'expire' | undefined {
  const fields = new Map<string, string>()
  try {
    for (const part of url.slice(url.indexOf('?') + 1).split('&')) {
      const cut = part.indexOf('=')
      const key = decodeURIComponent(cut < 0 ? part : part.slice(0, cut))
      if (!keys.has(key)) continue
      if (fields.has(key)) return key === 'expire' ? 'expire' : undefined
      const value = cut < 0 ? '' : decodeURIComponent(part.slice(cut + 1))
      if (/[\x00-\x1f\x7f]/.test(value)) return
      fields.set(key, value)
    }
    return fields
  } catch { return }
}

export function boundFile(fields: Map<string, string>) {
  const covered = fields.get('sparams')?.split(',')
  return !!covered && required.every(key => fields.get(key) && covered.includes(key))
}

function signedIdentity(url: string) {
  if (!mediaURL(url)) return
  const f = mediaFields(url)
  if (!f || f === 'expire' || !boundFile(f) || f.has('sig') === f.has('signature') ||
      !signaturePattern.test(f.get('sig') ?? f.get('signature') ?? '') ||
      !/^\d{1,12}$/.test(f.get('expire')!) || Number(f.get('expire')) * 1000 <= Date.now() + 60_000 ||
      ['s', 'range', 'sq'].some(key => f.has(key)) || ['sabr', 'ump', 'live', 'otf'].some(key => f.get(key) === '1') ||
      f.get('source') === 'yt_live_broadcast') return
  return f
}

// A different playback nonce, visitor or redirect does not renew a grant.
export function fileSignature(url: string) {
  const fields = signedIdentity(url)
  return fields?.get('sig') ?? fields?.get('signature')
}

// Routing and edge signatures may change. Compare both signed file
// identities to the first player URL, never just the previous hop.
export function redirectTarget(original: string, current: string, location: string | null) {
  if (typeof location !== 'string' || !location || location.length > 16384 || !mediaURL(current)) return
  const origin = current.slice(0, current.indexOf('/', 8))
  const target = location.startsWith('//') ? 'https:' + location :
    location.startsWith('/videoplayback?') ? origin + location :
    location.startsWith('videoplayback?') ? origin + '/' + location :
    location.startsWith('?') ? origin + '/videoplayback' + location : location
  const first = signedIdentity(original), next = signedIdentity(target)
  if (!first || !next || !identity.every(k => first.get(k) === next.get(k))) return
  return target
}
