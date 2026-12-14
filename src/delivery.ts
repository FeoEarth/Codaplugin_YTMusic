import { mediaSignature } from './media-signature'
import { type Raw, rows, str } from './tree'

export const enum Issue {
  Response = 900, Status = 901, Video = 902, StreamingData = 903,
  Formats = 904, VideoOnly = 905, Bitrate = 906, Mime = 907,
  Login = 910, Membership = 911, Region = 912, Verification = 913,
  Removed = 914, Unplayable = 915, Denied = 916, AudioOnly = 917,
  Live = 918, Ads = 920, License = 921, Cipher = 922,
  AdsAndCipher = 923, ServerAbr = 924, Manifest = 925, MissingUrl = 926,
  Codec = 927, UnsafeUrl = 928, Expiry = 929, AlternateTrack = 930,
  Headers = 931, GuestPermission = 932, MusicPermission = 933, AudioUnconfirmed = 934,
  InvalidEnvelope = 935, MediaPermission = 936, MediaDenied = 937, MediaTransport = 938,
  MediaStatus = 939, MediaBytes = 940
}

export function count(value: unknown) {
  if (Array.isArray(value)) return value.length
  if (value && typeof value === 'object') return Object.keys(value).length ? 1 : 0
  return value ? 1 : 0
}

export function licensed(f: Raw) {
  return !!(count(f.licenseInfos) || count(f.drmFamilies) || f.drmParams || f.drmTrackType ||
    f.fairPlayKeyUri || f.drmInfo || f.drmFamily || f.licenseUrl)
}

export type MediaContext = { addVersion: boolean, addNonce: boolean }
type Address = { context?: MediaContext, url: string, expires?: number, signed: boolean, signedAudio: boolean, unpacked?: boolean }
type Envelope = { url?: string, sig?: string, signature?: string, sp?: string, s?: string }
const signaturePattern = /^[a-zA-Z0-9_.~-]{1,1024}={0,2}$/

// Decode exactly one form layer. The nested URL, including n, lsig and
// the order of its fields, belongs to the service and must not be rebuilt.
function envelope(raw: unknown): Envelope | undefined {
  if (typeof raw !== 'string' || raw.length > 65536) return
  const parts: Envelope = {}
  try {
    for (const field of raw.split('&')) {
      const cut = field.indexOf('=')
      const name = field.slice(0, cut)
      if (cut <= 0 || !['url', 'sig', 'signature', 'sp', 's'].includes(name) || name in parts) return
      parts[name as keyof Envelope] = decodeURIComponent(field.slice(cut + 1).replace(/\+/g, ' '))
    }
  } catch { return }
  if (parts.sp != null && parts.sp !== 'sig' && parts.sp !== 'signature') return
  if (parts.sig != null && parts.signature != null) return
  if (parts.s != null && (!parts.s || parts.sig != null || parts.signature != null)) return
  return parts
}

function unpack(f: Raw, raw: unknown, permitted: boolean): Address | Issue {
  const form = envelope(raw)
  if (!form) return Issue.InvalidEnvelope
  const base = form.url ?? f.url
  if (!base) return Issue.InvalidEnvelope
  const inner = validate(f, base)
  if (typeof inner === 'number') return inner
  if (f.url && f.url !== base) return Issue.InvalidEnvelope
  if (form.s != null) {
    if (inner.signed) return Issue.InvalidEnvelope
    if (!permitted || !form.url || !inner.boundAudio) return Issue.Cipher
    const signature = mediaSignature(form.s)
    if (!signature) return Issue.Cipher
    const result = validate(f, base + '&' + (form.sp || 'signature') + '=' + encodeURIComponent(signature))
    if (typeof result === 'number') return result
    return result.signedAudio ? { ...result, unpacked: true } : Issue.Cipher
  }
  const value = form.sig ?? form.signature
  if (value != null && !signaturePattern.test(value)) return Issue.InvalidEnvelope
  if (!inner.signed && !value) return Issue.InvalidEnvelope
  // Some responses repeat the unsigned base beside the form, or supply
  // the completed signature both inside and outside the URL.
  if (inner.signed) {
    if (value != null && inner.signature !== value || form.sp && form.sp !== inner.signatureName) return Issue.InvalidEnvelope
    return inner
  }
  const result = validate(f, base + '&' + (form.sp || 'signature') + '=' + encodeURIComponent(value!))
  return typeof result === 'number' || result.signed ? result : Issue.InvalidEnvelope
}

export function address(f: Raw, permitted = false): Address | Issue {
  const direct = validate(f, f.url)
  const forms = [f.signatureCipher, f.signature_cipher, f.cipher].filter(v => v != null && v !== '')
  if (!forms.length || (typeof direct !== 'number' && direct.signedAudio)) return direct
  const resolved = unpack(f, forms[0], permitted)
  for (const form of forms.slice(1)) {
    if (form === forms[0]) continue
    const other = unpack(f, form, permitted)
    if (typeof resolved === 'number' || typeof other === 'number' || other.url !== resolved.url) return Issue.InvalidEnvelope
  }
  return resolved
}

export function mediaURL(url: string) {
  return url.length <= 16384 &&
    /^https:\/\/(?:[a-z0-9-]+\.)+googlevideo\.com\/videoplayback\?[^"'\s#\\\x00-\x1f\x7f]+$/i.test(url)
}

function validate(f: Raw, url: unknown): (Address & { signature?: string, signatureName: string, boundAudio: boolean }) | Issue {
  if (!url) return Issue.MissingUrl
  if (typeof url !== 'string' || !mediaURL(url)) return Issue.UnsafeUrl
  const fields = new Map<string, string>()
  try {
    for (const part of url.slice(url.indexOf('?') + 1).split('&')) {
      const cut = part.indexOf('=')
      const key = decodeURIComponent(cut < 0 ? part : part.slice(0, cut))
      if (!['s', 'sig', 'signature', 'expire', 'mime', 'live', 'source', 'itag', 'id', 'sparams', 'lsparams', 'c', 'cpn', 'cver'].includes(key)) continue
      if (fields.has(key)) return key === 'expire' ? Issue.Expiry : Issue.UnsafeUrl
      fields.set(key, cut < 0 ? '' : decodeURIComponent(part.slice(cut + 1)))
    }
  } catch { return Issue.UnsafeUrl }
  if (fields.has('s')) return fields.get('s') ? Issue.Cipher : Issue.InvalidEnvelope
  if (fields.has('sig') && fields.has('signature')) return Issue.InvalidEnvelope
  const signature = fields.get('sig') ?? fields.get('signature')
  if (signature != null && !signaturePattern.test(signature)) return Issue.InvalidEnvelope
  const exp = fields.get('expire')
  const expires = exp == null ? undefined : Number(exp) * 1000
  if (exp != null && (!/^\d{1,12}$/.test(exp) || Number(exp) * 1000 <= Date.now() + 60_000)) return Issue.Expiry
  if (fields.get('live') === '1' || fields.get('source') === 'yt_live_broadcast') return Issue.Live
  const mime = fields.get('mime')
  if ((mime != null && mime.toLowerCase() !== str(f.mimeType).split(';')[0].trim().toLowerCase()) ||
      (fields.has('itag') && f.itag != null && fields.get('itag') !== String(f.itag))) return Issue.UnsafeUrl
  const covered = fields.get('sparams')?.split(',')
  const boundAudio = !!(f.itag && expires && covered &&
    ['id', 'itag', 'mime', 'expire'].every(key => fields.get(key) && covered.includes(key)))
  // Add only missing playback context to a Music URL. Both signatures
  // can protect fields, even ones the service left empty or omitted.
  const locked = (name: string) => fields.has(name) || !!covered?.includes(name) ||
    !!fields.get('lsparams')?.split(',').includes(name)
  const context = fields.get('c') === 'WEB_REMIX' && signature && boundAudio
    ? { addVersion: !locked('cver'), addNonce: !locked('cpn') } : undefined
  return { url, expires, boundAudio, context, signature, signatureName: fields.has('sig') ? 'sig' : 'signature',
    signed: !!signature, signedAudio: !!(mime && signature && expires) }
}

// Hold a ready response briefly across quality selection and queue look-ahead.
// Respect both the server lifetime and the absolute expiry on each CDN URL.
export function playerTTL(data: Raw) {
  const media = data.streamingData
  if (data.playabilityStatus?.status !== 'OK' || !media) return 10_000
  const seconds = media.expiresInSeconds
  if (seconds != null && !/^\d{1,12}$/.test(String(seconds))) return 0
  let ttl = seconds == null ? 12_000 : Math.min(45_000, Number(seconds) * 1000 - 60_000)
  let ready = false
  for (const f of [...rows(media.adaptiveFormats), ...rows(media.formats)]) {
    if (!/^audio\//i.test(str(f.mimeType))) continue
    const result = address(f)
    if (typeof result === 'number') continue
    ready = true
    if (result.expires) ttl = Math.min(ttl, result.expires - Date.now() - 60_000)
  }
  if (!ready || data.adSlots?.length || data.adPlacements?.length || licensed(media)) ttl = Math.min(ttl, 10_000)
  return Math.max(0, ttl)
}
