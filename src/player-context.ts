import { type Raw, findAll, rows, positive } from './tree'

// The legacy renderer is also sent as an empty ad configuration. An actual
// slot, a service break, an enabled ad path or an unknown shape needs the UI.
function inactiveAd(item: Raw) {
  const config = item.playerLegacyDesktopWatchAdsRenderer
  if (!config || typeof config !== 'object' || Array.isArray(config) ||
      !Object.keys(item).every(k => k === 'playerLegacyDesktopWatchAdsRenderer' || k === 'trackingParams')) return false
  // Proto JSON can omit a false companion flag. Do not infer a disabled
  // in-stream path from omission or disregard any positive ad signal.
  return config.showInstream === false && (config.showCompanion === false || config.showCompanion === undefined) &&
    (config.useGut === false || config.useGut === undefined) &&
    Object.keys(config).every(k => ['showInstream', 'showCompanion', 'useGut', 'playerAdParams', 'gutParams'].includes(k))
}

function entries(value: unknown) {
  return Array.isArray(value) ? value.length : value ? 1 : 0
}

function emptyForecast(item: Raw) {
  const placement = item.adPlacementRenderer
  const renderer = placement?.renderer
  const forecast = renderer?.clientForecastingAdRenderer
  // A configured break around a forecast is still a scheduled placement.
  return (!placement?.config || typeof placement.config === 'object' && !Object.keys(placement.config).length) &&
    !!forecast && typeof forecast === 'object' && !Array.isArray(forecast) &&
    !Object.keys(forecast).length && Object.keys(renderer).length === 1 &&
    Object.keys(placement).every(k => ['renderer', 'config', 'trackingParams'].includes(k)) &&
    Object.keys(item).length === 1
}

export function advertising(data: Raw) {
  const adSlots = entries(data.adSlots), adPlacements = entries(data.adPlacements), playerAds = entries(data.playerAds)
  const inactive = rows(data.playerAds).filter(inactiveAd).length
  const forecasts = rows(data.adPlacements).filter(emptyForecast).length
  // An in-stream creative and its controls are separate, fulfilled slots.
  // Neither count tells us what the official player actually displayed.
  const layouts = rows(data.adSlots).map(entry => {
    const slot = entry.adSlotRenderer
    return slot?.fulfillmentContent?.fulfilledLayout ?? slot?.fulfilledLayout
  }).filter(Boolean)
  const instream = layouts.filter(layout => {
    const renderer = layout.playerBytesAdLayoutRenderer
    return renderer?.renderingContent?.instreamVideoAdRenderer || renderer?.instreamVideoAdRenderer
  }).length
  const overlays = layouts.filter(layout =>
    layout.inPlayerAdLayoutRenderer?.renderingContent?.instreamAdPlayerOverlayRenderer).length
  const breaks = rows(data.adPlacements).filter(entry => !!entry.adPlacementRenderer?.renderer?.adBreakServiceRenderer).length
  return { adSlots, adPlacements, playerAds, inactive, forecasts, filled: layouts.length, instream, overlays, breaks,
    needsAdPlayer: !!(adSlots || adPlacements > forecasts || playerAds > inactive || entries(data.adBreaks)) }
}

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

// The Music renderer is optional. Only independent, signed audio from this
// exact video can establish an implicit grant when the renderer is missing.
export function playerContext(data: Raw, id: string) {
  const status = data.playabilityStatus, video = data.videoDetails
  const grant = status?.audioOnlyPlayability?.audioOnlyPlayabilityRenderer
  return {
    matched: video?.videoId === id,
    audioOnlyPlayabilityRenderer: !!grant,
    audioOnlyAllowed: grant?.audioOnlyAvailability === 'FEATURE_AVAILABILITY_ALLOWED',
    liveStreamability: !!status?.liveStreamability, live: live(data),
    postLiveDvr: !!video?.isPostLiveDvr,
    ...advertising(data)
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
