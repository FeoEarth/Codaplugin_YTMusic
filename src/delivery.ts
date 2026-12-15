import { boundFile, mediaFields, mediaURL, signaturePattern } from './media-url'
import { durationMatches, fileDuration } from './indexed-audio'
import { envelope } from './envelope'
import { mediaSignature, supportedPlayer } from './media-signature'
import { normalizeMediaN } from './media-n'
import { container, knownContainer, metric } from './formats'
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
  MediaStatus = 939, MediaBytes = 940, VideoTrack = 941, Inspect = 942, WebPermission = 943, MediaRedirect = 948
}

export function count(value: unknown) {
  if (Array.isArray(value)) return value.length
  if (value && typeof value === 'object') return Object.keys(value).length ? 1 : 0
  return value ? 1 : 0
}

const protection = new Set(['licenseinfo', 'licenseinfos', 'licenseurl', 'drmfamilies', 'drmfamily',
  'drmparams', 'drmparameters', 'drmtracktype', 'drminfo', 'fairplaykeyuri', 'fairplay', 'widevine',
  'playready', 'contentprotection', 'contentprotectionids'])

// InnerTube can populate unused protection fields with empty or false
// placeholders. Check only the streaming object and individual formats.
export function licensed(f: Raw) {
  return Object.keys(f).some(key => {
    if (!protection.has(key.replace(/_/g, '').toLowerCase())) return false
    const value = f[key]
    if (typeof value === 'string') return !!value.trim() && value !== '0' && value !== 'false'
    return !!count(value)
  })
}

function segmented(value: unknown) {
  return value != null && value !== 0 && value !== '0'
}

export function requiresPremium(f: Raw) {
  return f.requiresPremium === true || f.isPremiumOnly === true
}

export function fileIssue(f: Raw) {
  if (licensed(f)) return Issue.License
  if (count(f.headers) || count(f.requiredHeaders)) return Issue.Headers
  if (segmented(f.targetDurationSec) || segmented(f.maxDvrDurationSec) ||
    ['FORMAT_STREAM_TYPE_OTF', 'FORMAT_STREAM_TYPE_HLS', 'FORMAT_STREAM_TYPE_DASH'].includes(f.type)) return Issue.Manifest
  if (f.type === 'FORMAT_STREAM_TYPE_SABR') return Issue.ServerAbr
}

export type MediaContext = { addVersion: boolean, addNonce: boolean, normalizedN?: boolean }
type Address = { context?: MediaContext, url: string, expires?: number, signed: boolean, signedAudio: boolean,
  signedFile: boolean, boundMedia: boolean, boundIndex: boolean, durationMs?: number, unsignedN?: boolean, itag?: number, size?: number, unpacked?: boolean }

function unpack(f: Raw, raw: unknown, permitted: boolean, signatureTimestamp?: number): Address | Issue {
  const form = envelope(raw)
  if (!form) return Issue.InvalidEnvelope
  const base = form.url ?? f.url
  if (!base) return Issue.InvalidEnvelope
  const inner = validate(f, base)
  if (typeof inner === 'number') return inner
  if (f.url && f.url !== base) return Issue.InvalidEnvelope
  if (form.s != null) {
    if (inner.signed) return Issue.InvalidEnvelope
    if (!permitted || !form.url || !inner.boundMedia) return Issue.Cipher
    const signature = mediaSignature(form.s, signatureTimestamp)
    if (!signature) return Issue.Cipher
    const result = validate(f, base + '&' + (form.sp || 'signature') + '=' + encodeURIComponent(signature))
    if (typeof result === 'number') return result
    return result.signedFile ? { ...result, unpacked: true } : Issue.Cipher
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

function resolve(f: Raw, permitted: boolean, signatureTimestamp?: number): Address | Issue {
  const direct = validate(f, f.url)
  const forms = [f.signatureCipher, f.signature_cipher, f.cipher].filter(v => v != null && v !== '')
  if (!forms.length || (typeof direct !== 'number' && direct.signedFile)) return direct
  const resolved = unpack(f, forms[0], permitted, signatureTimestamp)
  for (const form of forms.slice(1)) {
    if (form === forms[0]) continue
    const other = unpack(f, form, permitted, signatureTimestamp)
    if (typeof resolved === 'number' || typeof other === 'number' || other.url !== resolved.url) return Issue.InvalidEnvelope
  }
  return resolved
}

// A SABR endpoint can share the CDN's /videoplayback path. Check the raw
// file, the resolved envelope and any locally normalized URL.
function protocol(url: string, media: Raw) {
  if (url === media.serverAbrStreamingUrl) return Issue.ServerAbr
  if (url === media.hlsManifestUrl || url === media.dashManifestUrl) return Issue.Manifest
}

export function address(f: Raw, media: Raw, permitted = false, signatureTimestamp?: number, nCache?: Map<string, string>): Address | Issue {
  const raw = typeof f.url === 'string' && protocol(f.url, media)
  if (raw) return raw
  const result = resolve(f, permitted, signatureTimestamp)
  if (typeof result === 'number') return result
  const blocked = protocol(result.url, media)
  if (blocked) return blocked
  // Both direct and wrapped files must have a signed identity. Either
  // signature can protect the n field. Never change a protected field.
  if (permitted && result.context && result.unsignedN && signatureTimestamp === supportedPlayer.signatureTimestamp) {
    const url = normalizeMediaN(result.url, nCache)
    if (url !== result.url) {
      return protocol(url, media) ?? { ...result, url, context: { ...result.context, normalizedN: true } }
    }
  }
  return result
}

function validate(f: Raw, url: unknown): (Address & { signature?: string, signatureName: string }) | Issue {
  if (!url) return Issue.MissingUrl
  if (typeof url !== 'string' || !mediaURL(url)) return Issue.UnsafeUrl
  const fields = mediaFields(url)
  if (!fields || fields === 'expire') return fields === 'expire' ? Issue.Expiry : Issue.UnsafeUrl
  if (fields.has('s')) return fields.get('s') ? Issue.Cipher : Issue.InvalidEnvelope
  if (fields.has('sig') && fields.has('signature')) return Issue.InvalidEnvelope
  const signature = fields.get('sig') ?? fields.get('signature')
  if (signature != null && !signaturePattern.test(signature)) return Issue.InvalidEnvelope
  const exp = fields.get('expire')
  const expires = exp == null ? undefined : Number(exp) * 1000
  if (exp != null && (!/^\d{1,12}$/.test(exp) || Number(exp) * 1000 <= Date.now() + 60_000)) return Issue.Expiry
  if (fields.get('live') === '1' || fields.get('source') === 'yt_live_broadcast') return Issue.Live
  if (fields.get('sabr') === '1' || fields.get('ump') === '1') return Issue.ServerAbr
  if (fields.has('sq') || fields.has('range') || fields.get('otf') === '1') return Issue.Manifest
  const mime = fields.get('mime'), itag = metric(fields.get('itag')), size = metric(fields.get('clen'))
  const declared = metric(f.itag), type = str(f.mimeType).split(';')[0].trim().toLowerCase()
  const expected = knownContainer(declared ?? itag)
  const actual = container(type)
  if (mime != null && container(mime.toLowerCase()) !== actual) return Issue.UnsafeUrl
  // A generic MP4 can carry a known AAC representation. Its signed MIME
  // must still match and the track table will be inspected before delivery.
  if (expected && expected !== actual && !(actual === 'application/mp4' && expected === 'audio/mp4')) return Issue.UnsafeUrl
  // FormatId.itag is a positive int32. A CDN file length is a byte count.
  if (f.itag != null && (!declared || declared > 0x7fffffff)) return Issue.UnsafeUrl
  if (fields.has('itag') && (!itag || itag > 0x7fffffff || declared && itag !== declared)) return Issue.UnsafeUrl
  if (fields.has('clen') && (!size || f.contentLength != null && size !== metric(f.contentLength))) return Issue.UnsafeUrl
  const covered = fields.get('sparams')?.split(',')
  const boundMedia = !!(itag && expires && boundFile(fields))
  // Cross-check independently supplied player and signed file metadata.
  // An unsigned parameter alone must never supply the host's duration.
  const durationMs = boundMedia && signature && covered?.includes('dur') ? fileDuration(fields.get('dur')) : undefined
  const approximate = metric(f.approxDurationMs)
  if (durationMs && approximate && !durationMatches(approximate, durationMs)) return Issue.Video
  const modified = fields.get('lmt')
  if (boundMedia && signature && covered?.includes('lmt') && modified && f.lastModified != null &&
      String(f.lastModified) !== modified) return Issue.UnsafeUrl
  const boundIndex = !!(durationMs && size && approximate && Math.abs(durationMs - approximate) <= 1 &&
    covered?.includes('clen') && covered.includes('lmt') && modified && /^\d{1,16}$/.test(modified) &&
    String(f.lastModified) === modified)
  // Add only missing playback context to a Music URL. Both signatures
  // can protect fields, even ones the service left empty or omitted.
  const local = fields.get('lsparams')?.split(',')
  const protectedField = (key: string) => !!covered?.includes(key) || !!local?.includes(key)
  const locked = (key: string) => fields.has(key) || protectedField(key)
  const unsignedN = fields.has('n') && !protectedField('n')
  const context = fields.get('c') === 'WEB_REMIX' && signature && boundMedia
    ? { addVersion: !locked('cver'), addNonce: !locked('cpn') } : undefined
  const signedFile = !!(mime && signature && expires)
  return { url, expires, itag, size, durationMs, boundIndex, boundMedia, unsignedN, context, signature, signatureName: fields.has('sig') ? 'sig' : 'signature',
    signed: !!signature, signedFile, signedAudio: signedFile && type.startsWith('audio/') }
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
  // Inspect only the wire URL here. Track parsing and the version-bound
  // signature operation run once, when the host consumes this response.
  for (const f of [...rows(media.adaptiveFormats ?? media.adaptive_formats), ...rows(media.formats)]) {
    if (!/^audio\//i.test(str(f.mimeType))) continue
    const result = address(f, media)
    if (typeof result === 'number') continue
    ready = true
    if (result.expires) ttl = Math.min(ttl, result.expires - Date.now() - 60_000)
  }
  if (!ready || data.adSlots?.length || data.adPlacements?.length || licensed(media)) ttl = Math.min(ttl, 10_000)
  return Math.max(0, ttl)
}
