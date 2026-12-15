import type { AudioSource, Quality } from '../sdk/coda'
import { type MediaContext, address, count, fileIssue, Issue, licensed, requiresPremium } from './delivery'
import { type Format, formats, metric, metrics, primaryTrack, sameTrack } from './formats'
import { playerContext } from './player-context'
import { type Raw, str } from './tree'

export const tiers: Quality[] = ['standard', 'higher', 'exhigh']
type Track = {
  context?: MediaContext, expires?: number, trackId: string, language?: string, variant: string, itag?: number,
  muxed: boolean, inspect: boolean, defaultTrack: boolean, drc: boolean, voiceBoost: boolean, native?: boolean,
  quality: Quality, title: string, bitrate?: number, estimated: boolean,
  source?: AudioSource & { quality: Quality }, blocked?: Issue
}
export type Choice = Track & { source: AudioSource & { quality: Quality } }

function analyze(f: Format, delivery: ReturnType<typeof address>, android: boolean, blocked: Issue | 0,
  context: ReturnType<typeof playerContext>, seconds?: number): Track | Issue {
  const { codec, muxed, inspect, trackId, defaultTrack, drc, voiceBoost, language, variant } = f
  if (blocked === Issue.AlternateTrack) return blocked
  if (!codec) return Issue.Codec
  const { size, durationMs, tier, bitrate, estimated } = metrics(f, typeof delivery === 'number' ? undefined : delivery)
  if (!tier) return Issue.Bitrate
  const title = (inspect ? 'AAC (MP4)' : codec) + (bitrate ? (estimated ? ' ≈' : ' ') + Math.round(bitrate / 1000) + ' kbps' : '')
  const itag = f.itag ?? (typeof delivery !== 'number' ? delivery.itag : undefined)
  const track = { title, bitrate, quality: tier, drc, voiceBoost, estimated, muxed, inspect, itag, trackId, defaultTrack, language, variant }
  if (blocked) return { ...track, blocked }
  if (typeof delivery === 'number') return { ...track, blocked: delivery }
  if (codec === 'Opus' && !android) return { ...track, blocked: Issue.Codec }
  // MP4 inspection and separate ads require an explicit grant plus a
  // signed identity from the original streamingData. Only an
  // independent, signed audio track can stand in for a missing renderer.
  const confirmed = inspect || context.separateAd
    ? context.audioOnlyAllowed && context.matched && delivery.signedFile && delivery.boundMedia
    : context.audioOnlyAllowed || context.matched && delivery.signedAudio
  if (!confirmed) return { ...track, blocked: Issue.AudioUnconfirmed }
  if (seconds && durationMs && Math.abs(durationMs - seconds * 1000) > 2000) return { ...track, blocked: Issue.Video }
  const native = !!(android && !inspect && !muxed && codec === 'AAC' && !voiceBoost && !drc && context.matched &&
    seconds && durationMs && Math.abs(durationMs - seconds * 1000) <= 1000 && bitrate && !estimated &&
    delivery.context && delivery.signedAudio && delivery.boundIndex &&
    (!delivery.unsignedN || delivery.context.normalizedN) && [139, 140, 141].includes(itag ?? 0) && f.indexed)
  return { ...track, native, context: delivery.context, expires: delivery.expires, source: { url: delivery.url, bitrate, title, quality: tier,
    format: inspect ? 'mp4' : codec === 'AAC' ? 'm4a' : 'opus', size, durationMs } }
}

export function audio(data: Raw, android: boolean, id: string, signatureTimestamp?: number, premium = false) {
  const media = data.streamingData, context = playerContext(data, id)
  const { adaptive, regular, all, audio, mp4, muxed, manifests } = formats(media)
  // The v1 SDK cannot disable video. MP4 candidates may enter preflight,
  // never the host, until their actual track table proves audio-only AAC.
  const files = [...audio, ...mp4, ...muxed]
  // Resolve the language once across quality tiers and container fallbacks.
  // A higher bitrate (or a missing URL) cannot choose another language.
  const main = audio.length ? audio : files
  const primary = primaryTrack(main)
  const requiredHeaders = count(media?.requiredHeaders)
  let gate: Issue | 0 = 0
  if (data.playabilityStatus?.status !== 'OK') gate = Issue.Unplayable
  else if (data.videoDetails?.videoId && !context.matched) gate = Issue.Video
  else if (context.audioDenied) gate = Issue.AudioOnly
  else if (context.live) gate = Issue.Live
  else if ((media && licensed(media)) || (main.length && main.every(f => licensed(f.raw)))) gate = Issue.License
  else if (!premium && media && requiresPremium(media)) gate = Issue.Membership
  else if (context.needsAdPlayer) gate = Issue.Ads
  else if (!media || typeof media !== 'object' || Array.isArray(media)) gate = Issue.StreamingData
  else if (requiredHeaders || count(media.headers)) gate = Issue.Headers
  else if (media.expiresInSeconds != null && (metric(media.expiresInSeconds) ?? 0) <= 60) gate = Issue.Expiry
  else if (context.postLiveDvr) gate = Issue.Manifest

  // A higher bitrate preview cannot represent the requested recording.
  // YouTube rounds the video duration; allow up to two seconds of padding.
  const seconds = metric(data.videoDetails?.lengthSeconds)
  // Like YouTube.js, share a transform only within this player response.
  // Each representation keeps its own URL, signature, expiry and rights.
  const nCache = new Map<string, string>()
  const entries = files.map(f => {
    const issue = !sameTrack(f, primary) ? Issue.AlternateTrack :
      !premium && requiresPremium(f.raw) ? Issue.Membership : fileIssue(f.raw)
    const permitted = !gate && !issue && !!f.codec && context.matched && (!f.inspect || context.audioOnlyAllowed)
    return { f, issue, permitted, delivery: address(f.raw, media, permitted, signatureTimestamp, nCache) }
  })
  const delivery = entries.map(e => e.delivery)
  const shape = {
    ...context, drmParams: !!media?.drmParams, requiredHeaders,
    tracksWithHeaders: files.filter(f => count(f.raw.headers) || count(f.raw.requiredHeaders)).length,
    streamingData: !!media, adaptiveFormats: adaptive.length, formats: regular.length, audio: audio.length,
    mp4: mp4.length, muxed: muxed.length, manifests,
    aac: audio.filter(f => f.codec === 'AAC').length, opus: audio.filter(f => f.codec === 'Opus').length,
    signatureConfigured: signatureTimestamp != null,
    cipherHeld: entries.filter(e => !e.permitted && e.delivery === Issue.Cipher).length,
    cipherUnresolved: entries.filter(e => e.permitted && e.delivery === Issue.Cipher).length,
    direct: delivery.filter(d => typeof d !== 'number').length, cipher: delivery.filter(d => d === Issue.Cipher).length,
    normalizedFiles: delivery.filter(d => typeof d !== 'number' && d.context?.normalizedN).length,
    unpacked: delivery.filter(d => typeof d !== 'number' && d.unpacked).length,
    invalidEnvelope: delivery.filter(d => d === Issue.InvalidEnvelope).length,
    signedAudio: delivery.filter(d => typeof d !== 'number' && d.signedAudio).length,
    drm: files.filter(f => licensed(f.raw)).length, licenseInfos: count(media?.licenseInfos),
    serverAbrStreamingUrl: !!media?.serverAbrStreamingUrl,
    hlsManifestUrl: !!media?.hlsManifestUrl, dashManifestUrl: !!media?.dashManifestUrl
  }
  const eligible = entries.filter(e => !e.issue && e.f.codec && (android || e.f.codec !== 'Opus'))
  if (gate === Issue.Ads && eligible.length && eligible.every(e => e.delivery === Issue.Cipher)) gate = Issue.AdsAndCipher
  if (!gate && delivery.every(d => d === Issue.MissingUrl)) {
    if (shape.serverAbrStreamingUrl) gate = Issue.ServerAbr
    else if (manifests || shape.dashManifestUrl || shape.hlsManifestUrl) gate = Issue.Manifest
    else if (!all.length) gate = Issue.Formats
    else if (!files.length) gate = all.some(f => !str(f.mimeType)) ? Issue.Mime : Issue.VideoOnly
  }
  const tracks: Track[] = []
  const failures = new Set<Issue>()
  const rejected: Record<string, number> = {}
  for (const { f, issue, delivery } of entries) {
    const result = analyze(f, delivery, android, gate || issue || 0, context, seconds)
    const rejection = typeof result === 'number' ? result : result.blocked
    if (rejection) {
      failures.add(rejection)
      const key = 'reject' + rejection
      rejected[key] = (rejected[key] || 0) + 1
    }
    if (typeof result !== 'number') tracks.push(result)
  }
  // Android verifies the actual audio duration with MediaExtractor after
  // the bridge returns. Prefer a fully described independent M4A within
  // the same tier and track. Keep WebM for other tiers and byte fallback.
  const nativeAAC = (t: Track) => Number(android && t.source?.format === 'm4a' && !!t.source.size && !!t.source.durationMs)
  tracks.sort((a, b) => Number(!!b.source) - Number(!!a.source) ||
    Number(a.inspect) - Number(b.inspect) || Number(a.muxed) - Number(b.muxed) || Number(b.defaultTrack) - Number(a.defaultTrack) ||
    Number(a.drc) - Number(b.drc) || Number(a.voiceBoost) - Number(b.voiceBoost) ||
    Number(!!b.native) - Number(!!a.native) || nativeAAC(b) - nativeAAC(a) || (b.bitrate || 0) - (a.bitrate || 0))
  // Keep lower-priority files for a failed read, without advertising
  // a second quality based on a video container.
  const independent = tracks.some(t => !t.inspect && t.source)
  const offered = independent ? tracks.filter(t => !t.inspect) : tracks
  const best = tiers.map(q => offered.find(t => t.quality === q)).filter((t): t is Track => !!t)
  const playable = best.filter((t): t is Choice => !!t.source)
  const choices = tracks.filter((t): t is Choice => !!t.source)
  const reason = gate || [Issue.License, Issue.Membership, Issue.Cipher, Issue.InvalidEnvelope, Issue.Headers, Issue.Live, Issue.Video,
    Issue.ServerAbr, Issue.Manifest, Issue.UnsafeUrl, Issue.Expiry, Issue.AudioUnconfirmed, Issue.Codec,
    Issue.MissingUrl, Issue.Bitrate, Issue.AlternateTrack].find(n => failures.has(n)) || Issue.Formats
  return { best, playable, choices, reason, primary, shape: { ...shape, ...rejected, authorized: context.matched && choices.length > 0, candidates: choices.length, tiers: best.length,
    nativeAAC: choices.filter(t => t.native).length, pendingMP4: choices.filter(t => t.inspect).length, playable: playable.filter(t => !t.inspect).length,
    restricted: best.filter(t => t.blocked || t.inspect).length, estimated: best.filter(t => t.estimated).length } }
}
