import type { AudioSource, Quality } from '../sdk/coda'
import { type Raw, positive, rows, str } from './tree'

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

export const tiers: Quality[] = ['standard', 'higher', 'exhigh']
type Track = { quality: Quality, title: string, bitrate: number, drc: boolean, estimated: boolean,
  source?: AudioSource & { quality: Quality }, blocked?: Issue }

function quality(f: Raw, bitrate: number): Quality {
  if (f.audioQuality === 'AUDIO_QUALITY_HIGH') return 'exhigh'
  if (f.audioQuality === 'AUDIO_QUALITY_MEDIUM') return 'higher'
  if (f.audioQuality === 'AUDIO_QUALITY_LOW') return 'standard'
  return bitrate >= 200000 ? 'exhigh' : bitrate >= 96000 ? 'higher' : 'standard'
}

function count(value: unknown) {
  return Array.isArray(value) ? value.length : value ? 1 : 0
}

function licensed(f: Raw) {
  return !!(count(f.licenseInfos) || count(f.drmFamilies) || f.drmParams || f.drmTrackType || f.fairPlayKeyUri || f.drmInfo)
}

function cipher(f: Raw) {
  return !!(f.signatureCipher || f.cipher)
}

function address(f: Raw) {
  if (licensed(f)) return Issue.License
  if (cipher(f)) return Issue.Cipher
  if (count(f.requiredHeaders) || count(f.headers)) return Issue.Headers
  if (!f.url) return Issue.MissingUrl
  // The host receives the unmodified URL, never cookies, keys or custom headers.
  if (typeof f.url !== 'string' || f.url.length > 16384 ||
      !/^https:\/\/(?:[a-z0-9-]+\.)+googlevideo\.com\/videoplayback\?[^\s#\\\x00-\x1f\x7f]+$/i.test(f.url)) return Issue.UnsafeUrl
  const expiry = f.url.match(/[?&]expire=([^&]*)/g)
  if (expiry) {
    const value = expiry[0].slice(8)
    if (expiry.length !== 1 || !/^\d{1,12}$/.test(value) || Number(value) * 1000 <= Date.now() + 60000) return Issue.Expiry
  }
}

function codec(mime: string) {
  if (/^audio\/mp4\s*;/i.test(mime) && /;\s*codecs\s*=\s*"?mp4a\.40\.(?:2|5|29)"?\s*(?:;|$)/i.test(mime)) return 'AAC'
  if (/^audio\/webm\s*;/i.test(mime) && /;\s*codecs\s*=\s*"?opus"?\s*(?:;|$)/i.test(mime)) return 'Opus'
}

// InnerTube sends byte lengths and durations as decimal strings. Reject
// coercions (booleans, arrays, etc.) before estimating an average rate.
function metric(value: unknown) {
  if (typeof value === 'number' || typeof value === 'string' && /^\d{1,16}$/.test(value)) return positive(value)
}

function analyze(f: Raw, android: boolean, gate: Issue | 0, allowed: boolean): Track | Issue {
  if (f.audioTrack?.audioIsDefault === false || f.audioTrack?.audioIsDefault === 'false') return Issue.AlternateTrack
  const format = codec(str(f.mimeType))
  if (!format) return Issue.Codec
  const size = metric(f.contentLength), durationMs = metric(f.approxDurationMs)
  const reported = metric(f.averageBitrate) ?? metric(f.bitrate)
  const bitrate = reported ?? (size && durationMs && positive(Math.round(size / durationMs * 8000)))
  if (!bitrate) return Issue.Bitrate
  const title = format + (reported ? ' ' : ' ≈') + Math.round(bitrate / 1000) + ' kbps'
  const tier = quality(f, bitrate)
  const track = { title, bitrate, quality: tier, drc: f.isDrc === true, estimated: !reported }
  const blocked = gate || address(f) || (format === 'Opus' && !android ? Issue.Codec : 0) ||
    (!allowed ? Issue.AudioUnconfirmed : 0)
  if (blocked) return { ...track, blocked }
  return { ...track, source: { url: f.url, bitrate, title, quality: tier, format: format === 'AAC' ? 'm4a' : 'opus',
    size, durationMs } }
}

// Inspect the actual formats even when ads prevent playback. Only counts
// and booleans enter the structure. Never transform a player URL or cipher.
export function audio(data: Raw, android: boolean) {
  const media = data.streamingData
  const adaptive = rows(media?.adaptiveFormats), regular = rows(media?.formats)
  const formats = [...adaptive, ...regular]
  const audio = formats.filter(f => /^audio\//i.test(str(f.mimeType)))
  const grant = data.playabilityStatus?.audioOnlyPlayability?.audioOnlyPlayabilityRenderer
  const shape = {
    audioOnlyPlayabilityRenderer: !!grant, audioOnlyAllowed: grant?.audioOnlyAvailability === 'FEATURE_AVAILABILITY_ALLOWED',
    drmParams: !!media?.drmParams, requiredHeaders: count(media?.requiredHeaders),
    tracksWithHeaders: audio.filter(f => count(f.headers) || count(f.requiredHeaders)).length,
    streamingData: !!media, adaptiveFormats: adaptive.length, formats: regular.length, audio: audio.length,
    direct: audio.filter(f => !!str(f.url) && !cipher(f)).length, cipher: audio.filter(cipher).length,
    drm: audio.filter(licensed).length, licenseInfos: count(media?.licenseInfos),
    adSlots: count(data.adSlots), playerAds: count(data.playerAds), adPlacements: count(data.adPlacements),
    serverAbrStreamingUrl: !!media?.serverAbrStreamingUrl, hlsManifestUrl: !!media?.hlsManifestUrl,
    dashManifestUrl: !!media?.dashManifestUrl
  }
  let gate: Issue | 0 = 0
  if (data.videoDetails?.isLive || data.playabilityStatus?.liveStreamability) gate = Issue.Live
  else if (media && licensed(media)) gate = Issue.License
  else if (shape.adSlots || shape.playerAds || shape.adPlacements) {
    gate = audio.length && shape.cipher === audio.length ? Issue.AdsAndCipher : Issue.Ads
  } else if (!media || typeof media !== 'object' || Array.isArray(media)) gate = Issue.StreamingData
  else if (shape.requiredHeaders || count(media.headers)) gate = Issue.Headers
  else if (media.expiresInSeconds != null && (metric(media.expiresInSeconds) ?? 0) <= 60) gate = Issue.Expiry
  else if (!audio.length) {
    if (shape.serverAbrStreamingUrl) gate = Issue.ServerAbr
    else if (shape.dashManifestUrl || shape.hlsManifestUrl) gate = Issue.Manifest
    else if (!formats.length) gate = Issue.Formats
    else gate = formats.some(f => !str(f.mimeType)) ? Issue.Mime : Issue.VideoOnly
  }
  const tracks: Track[] = []
  const failures = new Set<Issue>()
  for (const f of audio) {
    const result = analyze(f, android, gate, shape.audioOnlyAllowed)
    if (typeof result === 'number') failures.add(result)
    else {
      if (result.blocked) failures.add(result.blocked)
      tracks.push(result)
    }
  }
  // DRC is dynamic range compression, not encryption. Prefer the ordinary
  // default track when both are available at the same tier.
  tracks.sort((a, b) => Number(!!b.source) - Number(!!a.source) || Number(a.drc) - Number(b.drc) || b.bitrate - a.bitrate)
  const best = tiers.map(q => tracks.find(t => t.quality === q)).filter((t): t is Track => !!t)
  const playable = best.flatMap(t => t.source ? [t.source] : [])
  const reason = gate || [Issue.License, Issue.Cipher, Issue.Headers, Issue.UnsafeUrl, Issue.Expiry,
    Issue.AudioUnconfirmed, Issue.Codec, Issue.MissingUrl, Issue.Bitrate, Issue.AlternateTrack].find(n => failures.has(n)) || Issue.Formats
  return { best, playable, reason, shape: { ...shape, tiers: best.length, playable: playable.length,
    restricted: best.length - playable.length, estimated: best.filter(t => t.estimated).length } }
}
