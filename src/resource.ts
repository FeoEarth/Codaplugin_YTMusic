import type { Quality } from '../sdk/coda'
import type { Client } from './client'
import { responseKey } from './account'
import { audio, type Choice, tiers } from './audio'
import { Issue } from './delivery'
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
    // Neither of the v1 hosts advertises an audio-only renderer for mixed
    // MP4, a manifest reader, or a SABR data source. Never infer one from OS.
    const tracks = audio(data, android, id, false, config.signatureTimestamp)
    const account = api.user && responseKey(api.coda, data)
    const seconds = data.streamingData?.expiresInSeconds
    const until = seconds == null ? Infinity : config.receivedAt + Number(seconds) * 1000
    return { id, data, content: content(data), plan: plan(data, api.user), account, until, ...tracks,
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

export function selectTier(resource: Resource, requested: Quality): Choice | Issue {
  const { best, playable, reason } = resource
  if (!playable.length) return reason
  const index = tiers.indexOf(requested)
  const eligible = playable.filter(t => index < 0 || tiers.indexOf(t.quality) <= index)
  // Do not turn a known blocked selection into an unsolicited upgrade.
  return eligible[eligible.length - 1] ?? best.find(t => t.quality === requested)?.blocked ?? playable[0]
}

export function expiresAt(resource: Resource, choice: Choice) {
  return Math.min(choice.expires ?? Infinity, resource.until)
}

// A renewal is never a new quality selection. A URL, CDN host or signing
// context can change. The original video, audio representation and session
// must not. An unknown account marker cannot establish a different identity.
export function replacement(old: Resource, track: Choice, next: Resource): Choice | Issue {
  if (!next.playable.length) return next.reason
  if (old.id !== next.id || old.content !== next.content) return Issue.Video
  if (old.account && next.account !== old.account || old.plan !== 'unknown' &&
      next.plan !== 'unknown' && old.plan !== next.plan) return Issue.Login
  if (!track.itag) return Issue.Expiry
  const same = next.choices.find(t => t.itag === track.itag && t.trackId === track.trackId &&
    t.language === track.language && t.variant === track.variant && t.drc === track.drc &&
    t.muxed === track.muxed && t.quality === track.quality &&
    t.source.format === track.source.format && t.source.size === track.source.size &&
    t.source.durationMs === track.source.durationMs)
  if (!same) return Issue.AlternateTrack
  if (same.source.url === track.source.url) return Issue.Expiry
  return same
}
