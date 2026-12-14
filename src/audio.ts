import type { AudioSource, Quality } from '../sdk/coda'
import { type MediaContext, address, count, fileIssue, Issue, licensed } from './delivery'
import { type Format, formats, metric, metrics, primaryTrack, sameTrack } from './formats'
import { playerContext } from './player-context'
import { type Raw, str } from './tree'

export const tiers: Quality[] = ['standard', 'higher', 'exhigh']
type Track = {
  context?: MediaContext, expires?: number, trackId: string, language?: string, variant: string, itag?: number,
  muxed: boolean, defaultTrack: boolean, drc: boolean,
  quality: Quality, title: string, bitrate?: number, estimated: boolean,
  source?: AudioSource & { quality: Quality }, blocked?: Issue
}
export type Choice = Track & { source: AudioSource & { quality: Quality } }

function analyze(f: Format, delivery: ReturnType<typeof address>, android: boolean, blocked: Issue | 0,
  context: ReturnType<typeof playerContext>): Track | Issue {
  const { codec, muxed, trackId, defaultTrack, drc, language, variant } = f
  if (blocked === Issue.AlternateTrack) return blocked
  if (!codec) return Issue.Codec
  const { size, durationMs, tier, bitrate, estimated } = metrics(f)
  if (!tier) return Issue.Bitrate
  const title = (muxed ? 'AAC (MP4)' : codec) + (bitrate ? (estimated ? ' ≈' : ' ') + Math.round(bitrate / 1000) + ' kbps' : '')
  const itag = f.itag ?? (typeof delivery !== 'number' ? delivery.itag : undefined)
  const track = { title, bitrate, quality: tier, drc, estimated, muxed, itag, trackId, defaultTrack, language, variant }
  if (blocked) return { ...track, blocked }
  if (typeof delivery === 'number') return { ...track, blocked: delivery }
  if (codec === 'Opus' && !android) return { ...track, blocked: Issue.Codec }
  // A muxed file needs an explicit grant and a signed identity. Only an
  // independent, signed audio track can stand in for a missing renderer.
  const confirmed = muxed
    ? context.audioOnlyAllowed && context.matched && delivery.signedFile && delivery.boundMedia
    : context.audioOnlyAllowed || context.matched && delivery.signedAudio
  if (!confirmed) return { ...track, blocked: Issue.AudioUnconfirmed }
  return { ...track, context: delivery.context, expires: delivery.expires, source: { url: delivery.url, bitrate, title, quality: tier,
    format: muxed ? 'mp4' : codec === 'AAC' ? 'm4a' : 'opus', size: size ?? delivery.size, durationMs } }
}

export function audio(data: Raw, android: boolean, id: string, muxedEnabled = false, signatureTimestamp?: number) {
  const media = data.streamingData, context = playerContext(data, id)
  const { adaptive, regular, all, audio, muxed, manifests } = formats(media)
  const files = muxedEnabled === true ? [...audio, ...muxed] : audio
  // Resolve the language once across quality tiers and container fallbacks.
  // A higher bitrate (or a missing URL) cannot choose another language.
  const main = audio.length ? audio : files
  const primary = primaryTrack(main)
  const requiredHeaders = count(media?.requiredHeaders)
  let gate: Issue | 0 = 0
  if (data.playabilityStatus?.status !== 'OK') gate = Issue.Unplayable
  else if (data.videoDetails?.videoId && !context.matched) gate = Issue.Video
  else if (data.playabilityStatus.audioOnlyPlayability != null && !context.audioOnlyAllowed) gate = Issue.AudioOnly
  else if (context.live) gate = Issue.Live
  else if ((media && licensed(media)) || (main.length && main.every(f => licensed(f.raw)))) gate = Issue.License
  else if (context.needsAdPlayer) gate = Issue.Ads
  else if (!media || typeof media !== 'object' || Array.isArray(media)) gate = Issue.StreamingData
  else if (requiredHeaders || count(media.headers)) gate = Issue.Headers
  else if (media.expiresInSeconds != null && (metric(media.expiresInSeconds) ?? 0) <= 60) gate = Issue.Expiry
  else if (context.postLiveDvr) gate = Issue.Manifest

  // A higher bitrate preview cannot represent the requested recording.
  // YouTube rounds the video duration; allow up to two seconds of padding.
  const seconds = metric(data.videoDetails?.lengthSeconds)
  const entries = files.map(f => {
    const duration = metric(f.raw.approxDurationMs)
    const mismatch = seconds && duration && Math.abs(duration - seconds * 1000) > 2000
    const issue = !sameTrack(f, primary) ? Issue.AlternateTrack : fileIssue(f.raw) || (mismatch ? Issue.Video : undefined)
    const permitted = !gate && !issue && !!f.codec && context.matched && (!f.muxed || context.audioOnlyAllowed)
    return { f, issue, delivery: address(f.raw, media, permitted, signatureTimestamp) }
  })
  const delivery = entries.map(e => e.delivery)
  const shape = {
    ...context, drmParams: !!media?.drmParams, requiredHeaders,
    tracksWithHeaders: files.filter(f => count(f.raw.headers) || count(f.raw.requiredHeaders)).length,
    streamingData: !!media, adaptiveFormats: adaptive.length, formats: regular.length, audio: audio.length,
    muxed: muxed.length, muxedEnabled: muxedEnabled === true, manifests,
    direct: delivery.filter(d => typeof d !== 'number').length, cipher: delivery.filter(d => d === Issue.Cipher).length,
    unpacked: delivery.filter(d => typeof d !== 'number' && d.unpacked).length,
    invalidEnvelope: delivery.filter(d => d === Issue.InvalidEnvelope).length,
    signedAudio: delivery.filter(d => typeof d !== 'number' && d.signedAudio).length,
    drm: files.filter(f => licensed(f.raw)).length, licenseInfos: count(media?.licenseInfos),
    serverAbrStreamingUrl: !!media?.serverAbrStreamingUrl,
    hlsManifestUrl: !!media?.hlsManifestUrl, dashManifestUrl: !!media?.dashManifestUrl
  }
  if (gate === Issue.Ads && files.length && shape.cipher === files.length) gate = Issue.AdsAndCipher
  if (!gate && delivery.every(d => d === Issue.MissingUrl)) {
    if (shape.serverAbrStreamingUrl) gate = Issue.ServerAbr
    else if (manifests || shape.dashManifestUrl || shape.hlsManifestUrl) gate = Issue.Manifest
    else if (!all.length) gate = Issue.Formats
    else if (!files.length) gate = all.some(f => !str(f.mimeType)) ? Issue.Mime : Issue.VideoOnly
  }
  const tracks: Track[] = []
  const failures = new Set<Issue>()
  for (const { f, issue, delivery } of entries) {
    // Progressive MP4 is a last resort. It cannot fill a higher tier while
    // any independent audio is playable, even if the video has a higher rate.
    if (f.muxed && tracks.some(t => !t.muxed && t.source)) break
    const result = analyze(f, delivery, android, gate || issue || 0, context)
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
  const reason = gate || [Issue.License, Issue.Cipher, Issue.InvalidEnvelope, Issue.Headers, Issue.Live, Issue.Video,
    Issue.ServerAbr, Issue.Manifest, Issue.UnsafeUrl, Issue.Expiry, Issue.AudioUnconfirmed, Issue.Codec,
    Issue.MissingUrl, Issue.Bitrate, Issue.AlternateTrack].find(n => failures.has(n)) || Issue.Formats
  return { best, playable, choices, reason, shape: { ...shape, tiers: best.length, playable: playable.length,
    restricted: best.length - playable.length, estimated: best.filter(t => t.estimated).length } }
}
