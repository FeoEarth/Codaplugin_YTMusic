import type { Quality } from '../sdk/coda'
import type { Client } from './client'
import { responseKey } from './account'
import { audio, type Choice, tiers } from './audio'
import { Issue } from './delivery'
import { fileSignature } from './media-url'
import { type Raw, str } from './tree'

// Account entitlement describes the session, never the rights for a video.
// In particular neither a missing renderer nor a high bitrate is a plan.
function plan(data: Raw, user?: string) {
  if (!user) return 'guest'
  const context = data.responseContext
  const primary = context?.mainAppWebResponseContext?.isPremium
  const secondary = context?.webResponseContextExtensionData?.ytConfigData?.isPremium
  if (primary != null && secondary != null && primary !== secondary) return 'unknown'
  const value = primary ?? secondary
  return value === true ? 'premium' : value === false ? 'free' : 'unknown'
}

function content(data: Raw) {
  switch (data.videoDetails?.musicVideoType) {
    case 'MUSIC_VIDEO_TYPE_ATV': return 'song'
    case 'MUSIC_VIDEO_TYPE_OMV': return 'music-video'
    case 'MUSIC_VIDEO_TYPE_UGC': return 'video'
    default: return 'unknown'
  }
}

// Keep parsed resources with the response that granted them. A client owns
// its own weak cache, including for host queue look-ahead. No pending promises.
export function resources(api: Client) {
  const android = String(api.coda.device.platform) === 'android'
  const cache = new WeakMap<Raw, Resource>()
  function describe(id: string, data: Raw) {
    const config = api.playerConfig(data)
    const kind = content(data), membership = plan(data, api.user)
    const tracks = audio(data, android, id, config.signatureTimestamp, membership === 'premium')
    const account = api.user && responseKey(api.coda, data)
    const seconds = data.streamingData?.expiresInSeconds
    const until = seconds == null ? Infinity : config.receivedAt + Number(seconds) * 1000
    const web = config.web
    Object.assign(tracks.shape, { web, video: kind === 'video', song: kind === 'song', musicVideo: kind === 'music-video',
      guest: membership === 'guest', premium: membership === 'premium', free: membership === 'free' })
    return { id, data, web, content: kind, plan: membership, account, until, ...tracks,
      tracking: str(data.playbackTracking?.videostatsPlaybackUrl?.baseUrl) }
  }
  type Resource = ReturnType<typeof describe>
  return (id: string, data: Raw) => {
    const current = cache.get(data)
    if (current?.id === id) return current
    const result = describe(id, data)
    cache.set(data, result)
    return result
  }
}

export type Resource = ReturnType<ReturnType<typeof resources>>

// Order by transport first, then the requested ceiling. Within a tier,
// audio() already ranks native AAC and original, unprocessed recordings.
export function candidates(resource: Resource, requested: Quality, fallback = false): Choice[] | Issue {
  const { choices, playable, best, reason } = resource
  if (!playable.length) return reason
  const index = tiers.indexOf(requested)
  const ranked = choices.filter(t => index < 0 || tiers.indexOf(t.quality) <= index)
    .sort((a, b) => Number(a.inspect) - Number(b.inspect) || tiers.indexOf(b.quality) - tiers.indexOf(a.quality))
  const first = ranked[0]
  if (!first) return best.find(t => t.quality === requested)?.blocked ?? (fallback ? [] : [playable[0]])
  const seen = new Set<string>()
  return ranked.filter(t => {
    if (t.drc !== first.drc || t.voiceBoost !== first.voiceBoost || seen.has(t.source.url)) return false
    seen.add(t.source.url)
    return true
  })
}

export function expiresAt(resource: Resource, choice: Choice) {
  return Math.min(choice.expires ?? Infinity, resource.until)
}

// Query the video catalogue only for a technical delivery gap on an
// identified public video. Never change clients on a playback refusal.
export function needsVideoFile(r: Resource, failure?: { issue: Issue, http: number }) {
  if (r.web || !r.shape.matched || r.content !== 'video' && r.content !== 'music-video' ||
      r.shape.adConflict || r.shape.drm || r.shape.postLiveDvr) return false
  if (failure) return failure.issue === Issue.MediaBytes || failure.issue === Issue.VideoTrack ||
    failure.issue === Issue.MediaStatus && [404, 416].includes(failure.http)
  return !r.choices.length && [Issue.Formats, Issue.VideoOnly, Issue.MissingUrl, Issue.ServerAbr,
    Issue.Manifest, Issue.Codec, Issue.Cipher].includes(r.reason)
}

export function conflict(old: Resource, next: Resource) {
  if (old.id !== next.id || old.content !== next.content && next.content !== 'unknown') return Issue.Video
  if (old.account && next.account !== old.account || old.plan !== 'unknown' &&
      next.plan !== 'unknown' && old.plan !== next.plan) return Issue.Login
  const a = old.primary, b = next.primary
  if (a && b && (a.trackId !== b.trackId || a.language !== b.language || a.variant !== b.variant)) return Issue.AlternateTrack
}

// A renewal is never a new quality selection. A URL, CDN host or signing
// context can change. The original video, audio representation and session
// must not. An unknown account marker cannot establish a different identity.
export function replacement(old: Resource, track: Choice, next: Resource): Choice | Issue {
  if (!next.playable.length) return next.reason
  const mismatch = conflict(old, next)
  if (mismatch) return mismatch
  if (!track.itag) return Issue.Expiry
  const same = next.choices.find(t => t.itag === track.itag && t.trackId === track.trackId &&
    t.language === track.language && t.variant === track.variant && t.drc === track.drc && t.voiceBoost === track.voiceBoost &&
    t.inspect === track.inspect && t.muxed === track.muxed && t.quality === track.quality &&
    t.source.format === track.source.format && t.source.size === track.source.size &&
    t.source.durationMs === track.source.durationMs)
  if (!same) return Issue.AlternateTrack
  if (same.source.url === track.source.url) return Issue.Expiry
  return same
}

// After a partial read, a new player response may separately authorize
// another encoding of this recording. Never replay an old grant or switch
// player clients, audio tracks, effects or accounts to recover a refusal.
export function renewedAlternatives(old: Resource, track: Choice, next: Resource) {
  const duration = track.source.durationMs
  if (next.web !== old.web || conflict(old, next) || !next.shape.audioOnlyAllowed || !duration) return []
  const pool = candidates(next, track.quality, true)
  if (typeof pool === 'number') return []
  const previous = new Set(old.choices.map(t => fileSignature(t.source.url)))
  return pool.filter(t => {
    const signature = fileSignature(t.source.url)
    return signature && !previous.has(signature) && t.itag && t.itag !== track.itag && !t.inspect &&
      t.trackId === track.trackId && t.language === track.language && t.variant === track.variant &&
      t.drc === track.drc && t.voiceBoost === track.voiceBoost &&
      t.source.durationMs && Math.abs(t.source.durationMs - duration) <= 1000
  })
}
