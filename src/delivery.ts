import { type Raw, rows, str } from './tree'

export const enum Issue {
  Response = 900, Status = 901, Video = 902, StreamingData = 903,
  Formats = 904, VideoOnly = 905, Bitrate = 906, Mime = 907,
  Login = 910, Membership = 911, Region = 912, Verification = 913,
  Removed = 914, Unplayable = 915, Denied = 916, AudioOnly = 917,
  Live = 918, Ads = 920, License = 921, Cipher = 922,
  AdsAndCipher = 923, ServerAbr = 924, Manifest = 925, MissingUrl = 926,
  Codec = 927, UnsafeUrl = 928, Expiry = 929, AlternateTrack = 930,
  Headers = 931, GuestPermission = 932, MusicPermission = 933, AudioUnconfirmed = 934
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

// A completed signature is data. Never load JS from a player response or
// substitute a challenge for its answer. Preserve the original query bytes.
type Address = { url: string, expires?: number, signedAudio: boolean }
type Envelope = { url?: string, sig?: string, signature?: string, sp?: string }
function envelope(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 65536) return
  const parts: Envelope = {}
  try {
    for (const field of raw.split('&')) {
      const cut = field.indexOf('=')
      const name = field.slice(0, cut)
      if (cut <= 0 || !['url', 'sig', 'signature', 'sp'].includes(name) || name in parts) return
      parts[name as keyof Envelope] = decodeURIComponent(field.slice(cut + 1).replace(/\+/g, ' '))
    }
  } catch { return }
  const { url, sig, signature, sp } = parts
  if (!url || sig != null && signature != null || sp != null && sp !== 'sig' && sp !== 'signature') return
  const value = sig ?? signature
  const signed = /[?&](?:sig|signature)=[^&]+/.test(url)
  if (value == null) return signed ? url : undefined
  if (signed || !/^[a-zA-Z0-9_.~-]{1,1024}={0,2}$/.test(value)) return
  return url + '&' + (sp || 'signature') + '=' + encodeURIComponent(value)
}

export function address(f: Raw): Address | Issue {
  const wrapped = f.signatureCipher || f.cipher
  if (wrapped) {
    if (f.url) {
      const direct = validate(f, f.url)
      if (typeof direct !== 'number' && direct.signedAudio) return direct
    }
    if (f.signatureCipher && f.cipher && f.signatureCipher !== f.cipher) return Issue.Cipher
    const ready = envelope(wrapped)
    if (!ready || f.url && ready !== f.url) return Issue.Cipher
    return validate(f, ready)
  }
  return validate(f, f.url)
}

function validate(f: Raw, url: unknown): Address | Issue {
  if (!url) return Issue.MissingUrl
  if (typeof url !== 'string' || url.length > 16384 ||
      !/^https:\/\/(?:[a-z0-9-]+\.)+googlevideo\.com\/videoplayback\?[^"'\s#\\\x00-\x1f\x7f]+$/i.test(url)) return Issue.UnsafeUrl
  const fields = new Map<string, string>()
  try {
    for (const part of url.slice(url.indexOf('?') + 1).split('&')) {
      const cut = part.indexOf('=')
      const key = decodeURIComponent(cut < 0 ? part : part.slice(0, cut))
      if (!['s', 'sig', 'signature', 'expire', 'mime', 'live', 'source', 'itag'].includes(key)) continue
      if (fields.has(key)) return key === 'expire' ? Issue.Expiry : Issue.UnsafeUrl
      fields.set(key, cut < 0 ? '' : decodeURIComponent(part.slice(cut + 1)))
    }
  } catch { return Issue.UnsafeUrl }
  if (fields.has('s') || fields.has('sig') && fields.has('signature')) return Issue.Cipher
  const signature = fields.get('sig') ?? fields.get('signature')
  if (signature != null && !/^[a-zA-Z0-9_.~-]{1,1024}={0,2}$/.test(signature)) return Issue.Cipher
  const exp = fields.get('expire')
  const expires = exp == null ? undefined : Number(exp) * 1000
  if (exp != null && (!/^\d{1,12}$/.test(exp) || Number(exp) * 1000 <= Date.now() + 60_000)) return Issue.Expiry
  if (fields.get('live') === '1' || fields.get('source') === 'yt_live_broadcast') return Issue.Live
  const mime = fields.get('mime')
  if ((mime != null && mime.toLowerCase() !== str(f.mimeType).split(';')[0].trim().toLowerCase()) ||
      (fields.has('itag') && f.itag != null && fields.get('itag') !== String(f.itag))) return Issue.UnsafeUrl
  return { url, expires, signedAudio: !!(mime && signature && expires) }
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
