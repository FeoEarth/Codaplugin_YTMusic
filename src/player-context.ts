import { type Raw, findAll, positive } from './tree'
import { advertising } from './ad-slots'

export function live(data: Raw) {
  const video = data.videoDetails
  const broadcast = data.microformat?.playerMicroformatRenderer?.liveBroadcastDetails
  if (video?.isLive || video?.isLiveNow || video?.isUpcoming || video?.musicVideoType === 'MUSIC_VIDEO_TYPE_LIVE' ||
      broadcast?.isLiveNow) return true
  // Observed on finite public videos too: videoId, pollDelayMs and
  // displayEndscreen alone describe a polling UI, not a live transport.
  return !!(video?.isLiveContent || data.playabilityStatus?.liveStreamability) &&
    !positive(video?.lengthSeconds) && !broadcast?.endTimestamp
}

export function audioGrant(status?: Raw) {
  const wrapper = status?.audioOnlyPlayability
  const renderer = wrapper?.audioOnlyPlayabilityRenderer
  const grants = [renderer?.audioOnlyAvailability, wrapper?.audioOnlyAvailability, status?.audioOnlyAvailability]
    .filter(value => value !== undefined)
  if (!grants.length) return wrapper == null ? undefined : false
  return grants.every(value => value === 'FEATURE_AVAILABILITY_ALLOWED')
}

// The Music renderer is optional. Only independent, signed audio from this
// exact video can establish an implicit grant when the renderer is missing.
export function playerContext(data: Raw, id: string) {
  const status = data.playabilityStatus, video = data.videoDetails
  const grant = status?.audioOnlyPlayability?.audioOnlyPlayabilityRenderer
  const ads = advertising(data)
  const matched = video?.videoId === id
  const permission = audioGrant(status)
  const audioOnlyAllowed = permission === true
  const separateAd = ads.skippable && matched && audioOnlyAllowed && status?.status === 'OK'
  return {
    matched, audioOnlyPlayabilityRenderer: !!grant, audioOnlyAllowed, audioDenied: permission === false,
    liveStreamability: !!status?.liveStreamability, live: live(data),
    postLiveDvr: !!video?.isPostLiveDvr,
    ...ads, separateAd, needsAdPlayer: ads.needsAdPlayer && !separateAd
  }
}

// Only a Music play button or primary watch endpoint for this exact video
// can contribute playerParams. Never persist navigation or tracking data.
export class PlayerHints {
  private entries = new Map<string, { value: string, until: number }>()
  clear() { this.entries.clear() }
  remember(data: Raw) {
    const until = Date.now() + 120_000
    for (const row of findAll(data, 'musicResponsiveListItemRenderer', 'musicTwoRowItemRenderer', 'playlistPanelVideoRenderer')) {
      const title = row.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text ?? row.title
      const primary = row.navigationEndpoint?.watchEndpoint ?? title?.runs?.[0]?.navigationEndpoint?.watchEndpoint
      const button = row.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      const overlay = button?.playNavigationEndpoint?.watchEndpoint
      const id = row.playlistItemData?.videoId ?? row.videoId ?? primary?.videoId ?? overlay?.videoId
      if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) continue
      for (const watch of [overlay, primary]) {
        const value = watch?.playerParams
        if (watch?.videoId !== id || typeof value !== 'string' || !/^(?:[a-zA-Z0-9+/_=-]|%[a-fA-F0-9]{2}){1,1024}$/.test(value)) continue
        this.entries.delete(id)
        this.entries.set(id, { value, until })
        if (this.entries.size > 96) this.entries.delete(this.entries.keys().next().value!)
        break
      }
    }
  }
  get(id: string) {
    const hint = this.entries.get(id)
    if (hint && hint.until > Date.now()) return hint.value
    this.entries.delete(id)
  }
}
