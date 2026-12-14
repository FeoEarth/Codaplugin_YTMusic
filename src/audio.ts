import type { AudioSource, Quality } from '../sdk/coda'
import { type MediaContext, address, count, Issue, licensed } from './delivery'
import { advertising, live } from './player-context'
import { type Raw, positive, rows, str } from './tree'

export const tiers: Quality[] = ['standard', 'higher', 'exhigh']
type Track = { context?: MediaContext, trackId: string, defaultTrack: boolean, quality: Quality, title: string, bitrate?: number, drc: boolean, estimated: boolean,
  source?: AudioSource & { quality: Quality }, blocked?: Issue }

function quality(f: Raw, bitrate?: number): Quality | undefined {
  if (f.audioQuality === 'AUDIO_QUALITY_HIGH') return 'exhigh'
  if (f.audioQuality === 'AUDIO_QUALITY_MEDIUM') return 'higher'
  if (f.audioQuality === 'AUDIO_QUALITY_LOW') return 'standard'
  if (bitrate) return bitrate >= 200000 ? 'exhigh' : bitrate >= 96000 ? 'higher' : 'standard'
}

function codec(f: Raw) {
  const mime = str(f.mimeType)
  const [type, ...params] = mime.toLowerCase().split(';').map(x => x.trim())
  const codecs = params.filter(x => /^codecs\b/.test(x))
  if (codecs.length) {
    if (codecs.length !== 1) return
    const value = codecs[0].match(/^codecs\s*=\s*(?:"([^"]+)"|([\w.]+))$/)
    const name = value?.[1] || value?.[2]
    if (type === 'audio/mp4' && name && /^mp4a\.40\.(?:2|5|29)$/.test(name)) return 'AAC'
    if (type === 'audio/webm' && name === 'opus') return 'Opus'
    return
  }
  // Only infer a missing codec for known, matching audio container + itag pairs.
  if (type === 'audio/mp4' && [139, 140, 141].includes(f.itag)) return 'AAC'
  if (type === 'audio/webm' && [249, 250, 251].includes(f.itag)) return 'Opus'
}

function metric(value: unknown) {
  if (typeof value === 'number' || typeof value === 'string' && /^\d{1,16}$/.test(value)) return positive(value)
}

function analyze(f: Raw, delivery: ReturnType<typeof address>, android: boolean, gate: Issue | 0,
  allowed: boolean, matched: boolean): Track | Issue {
  if (f.audioTrack?.audioIsDefault === false || f.audioTrack?.audioIsDefault === 'false') return Issue.AlternateTrack
  const format = codec(f)
  if (!format) return Issue.Codec
  const size = metric(f.contentLength), durationMs = metric(f.approxDurationMs)
  const reported = metric(f.averageBitrate) ?? metric(f.bitrate)
  const bitrate = reported ?? (size && durationMs && positive(Math.round(size / durationMs * 8000)))
  const tier = quality(f, bitrate)
  if (!tier) return Issue.Bitrate
  const title = format + (bitrate ? (reported ? ' ' : ' ≈') + Math.round(bitrate / 1000) + ' kbps' : '')
  // Keep track identity private. A higher bitrate alone should not outrank
  // an explicitly selected language or authorize a different alternate.
  const track = { title, bitrate, quality: tier, drc: f.isDrc === true, estimated: !!bitrate && !reported,
    trackId: str(f.audioTrack?.id), defaultTrack: f.audioTrack?.audioIsDefault === true || f.audioTrack?.audioIsDefault === 'true' }
  const blocked = gate || (licensed(f) ? Issue.License : 0) ||
    (count(f.headers) || count(f.requiredHeaders) ? Issue.Headers : 0) ||
    (f.targetDurationSec || f.type === 'FORMAT_STREAM_TYPE_OTF' ? Issue.Manifest : 0)
  if (blocked) return { ...track, blocked }
  if (typeof delivery === 'number') return { ...track, blocked: delivery }
  if (format === 'Opus' && !android) return { ...track, blocked: Issue.Codec }
  // Explicit denials have already stopped the request. Without the optional
  // renderer, require an exact video AND a separately signed audio resource.
  if (!allowed && !(matched && delivery.signedAudio)) return { ...track, blocked: Issue.AudioUnconfirmed }
  return { ...track, context: delivery.context, source: { url: delivery.url, bitrate, title, quality: tier,
    format: format === 'AAC' ? 'm4a' : 'opus', size, durationMs } }
}

export type Choice = Track & { source: AudioSource & { quality: Quality } }

export function audio(data: Raw, android: boolean, id: string) {
  const media = data.streamingData
  const adaptive = rows(media?.adaptiveFormats), regular = rows(media?.formats)
  const formats = [...adaptive, ...regular]
  const audio = formats.filter(f => /^audio\//i.test(str(f.mimeType)))
  const ads = advertising(data), broadcast = live(data)
  // Playback authorization is checked before this point. Only unpack
  // same-video, finite media with no pending ad or license obligations.
  const permitted = data.videoDetails?.videoId === id && !broadcast && !ads.needsAdPlayer &&
    !!media && !licensed(media) && !count(media.headers) && !count(media.requiredHeaders)
  const delivery = audio.map(f => address(f, permitted && !licensed(f) &&
    !count(f.headers) && !count(f.requiredHeaders) && !f.targetDurationSec && f.type !== 'FORMAT_STREAM_TYPE_OTF'))
  const grant = data.playabilityStatus?.audioOnlyPlayability?.audioOnlyPlayabilityRenderer
  const shape = {
    audioOnlyPlayabilityRenderer: !!grant, audioOnlyAllowed: grant?.audioOnlyAvailability === 'FEATURE_AVAILABILITY_ALLOWED',
    liveStreamability: !!data.playabilityStatus?.liveStreamability, live: broadcast,
    drmParams: !!media?.drmParams, requiredHeaders: count(media?.requiredHeaders),
    tracksWithHeaders: audio.filter(f => count(f.headers) || count(f.requiredHeaders)).length,
    streamingData: !!media, adaptiveFormats: adaptive.length, formats: regular.length, audio: audio.length,
    direct: delivery.filter(d => typeof d !== 'number').length, cipher: delivery.filter(d => d === Issue.Cipher).length,
    unpacked: delivery.filter(d => typeof d !== 'number' && d.unpacked).length,
    invalidEnvelope: delivery.filter(d => d === Issue.InvalidEnvelope).length,
    signedAudio: delivery.filter(d => typeof d !== 'number' && d.signedAudio).length,
    drm: audio.filter(licensed).length, licenseInfos: count(media?.licenseInfos),
    ...ads, serverAbrStreamingUrl: !!media?.serverAbrStreamingUrl,
    hlsManifestUrl: !!media?.hlsManifestUrl, dashManifestUrl: !!media?.dashManifestUrl
  }
  let gate: Issue | 0 = 0
  if (shape.live) gate = Issue.Live
  else if ((media && licensed(media)) || (audio.length && shape.drm === audio.length)) gate = Issue.License
  else if (shape.needsAdPlayer) {
    gate = audio.length && shape.cipher === audio.length ? Issue.AdsAndCipher : Issue.Ads
  } else if (!media || typeof media !== 'object' || Array.isArray(media)) gate = Issue.StreamingData
  else if (shape.requiredHeaders || count(media.headers)) gate = Issue.Headers
  else if (media.expiresInSeconds != null && (metric(media.expiresInSeconds) ?? 0) <= 60) gate = Issue.Expiry
  else if (!audio.length || delivery.every(d => d === Issue.MissingUrl)) {
    if (shape.serverAbrStreamingUrl) gate = Issue.ServerAbr
    else if (shape.dashManifestUrl || shape.hlsManifestUrl) gate = Issue.Manifest
    else if (!formats.length) gate = Issue.Formats
    else if (!audio.length) gate = formats.some(f => !str(f.mimeType)) ? Issue.Mime : Issue.VideoOnly
  }
  const tracks: Track[] = []
  const failures = new Set<Issue>()
  for (let i = 0; i < audio.length; i++) {
    const result = analyze(audio[i], delivery[i], android, gate, shape.audioOnlyAllowed, data.videoDetails?.videoId === id)
    if (typeof result === 'number') failures.add(result)
    else {
      if (result.blocked) failures.add(result.blocked)
      tracks.push(result)
    }
  }
  tracks.sort((a, b) => Number(!!b.source) - Number(!!a.source) || Number(b.defaultTrack) - Number(a.defaultTrack) ||
    Number(a.drc) - Number(b.drc) || (b.bitrate || 0) - (a.bitrate || 0))
  const best = tiers.map(q => tracks.find(t => t.quality === q)).filter((t): t is Track => !!t)
  const playable = best.filter((t): t is Choice => !!t.source)
  const choices = tracks.filter((t): t is Choice => !!t.source)
  const reason = gate || [Issue.License, Issue.Cipher, Issue.InvalidEnvelope, Issue.Headers, Issue.Live, Issue.Manifest,
    Issue.UnsafeUrl, Issue.Expiry, Issue.AudioUnconfirmed, Issue.Codec, Issue.MissingUrl,
    Issue.Bitrate, Issue.AlternateTrack].find(n => failures.has(n)) || Issue.Formats
  return { best, playable, choices, reason, shape: { ...shape, tiers: best.length, playable: playable.length,
    restricted: best.length - playable.length, estimated: best.filter(t => t.estimated).length } }
}
