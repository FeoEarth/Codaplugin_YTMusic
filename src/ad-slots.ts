import { type Raw, rows } from './tree'

function legacyConfig(item: Raw) {
  const config = item.playerLegacyDesktopWatchAdsRenderer
  if (config && typeof config === 'object' && !Array.isArray(config) &&
      Object.keys(item).every(k => k === 'playerLegacyDesktopWatchAdsRenderer' || k === 'trackingParams') &&
      Object.keys(config).every(k => ['showInstream', 'showCompanion', 'useGut', 'playerAdParams', 'gutParams'].includes(k))) {
    return config
  }
}

// Proto JSON can omit a false companion flag. Never infer a disabled
// in-stream path from omission or disregard a positive ad signal.
function inactiveAd(config: Raw) {
  return config.showInstream === false && (config.showCompanion === false || config.showCompanion === undefined) &&
    (config.useGut === false || config.useGut === undefined)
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

// WEB_REMIX can send the ad video, its skip control and the requested
// recording as separate resources. Pair every control with its own layout,
// never by array order. A time offset alone does not identify a skip control.
// Read no creative URL or ping. No clock, click or playback event is simulated.
function separateSkippableAds(slots: Raw[], videoId: string) {
  if (!videoId || !slots.length) return false
  const videos = new Map<string, number>(), controls = new Map<string, number>()
  for (const item of slots) {
    const slot = item.adSlotRenderer
    const layout = slot?.fulfillmentContent?.fulfilledLayout ?? slot?.fulfilledLayout
    const media = layout?.playerBytesAdLayoutRenderer
    const clip = media?.renderingContent?.instreamVideoAdRenderer ?? media?.instreamVideoAdRenderer
    const buttons = layout?.inPlayerAdLayoutRenderer?.renderingContent?.instreamAdPlayerOverlayRenderer?.skipOrPreviewRenderer
    const skip = buttons?.skipAdRenderer
    if (!layout || Object.keys(layout).length !== 1 || !!clip === !!skip) return false
    if (slot.fulfillmentContent && (slot.fulfilledLayout || Object.keys(slot.fulfillmentContent).length !== 1)) return false
    const content = (media ?? layout.inPlayerAdLayoutRenderer).renderingContent
    if (content && Object.keys(content).length !== 1) return false
    const offset = (clip ?? skip).skipOffsetMilliseconds
    if (!Number.isSafeInteger(offset) || offset < 0) return false
    if (clip) {
      const key = clip.layoutId ?? media.adLayoutMetadata?.layoutId
      if (typeof key !== 'string' || !key || videos.has(key) ||
          media.adLayoutMetadata?.layoutId != null && media.adLayoutMetadata.layoutId !== key ||
          typeof clip.externalVideoId !== 'string' || !/^[\w-]{11}$/.test(clip.externalVideoId) ||
          clip.externalVideoId === videoId || clip.isSkippable != null && clip.isSkippable !== true) return false
      videos.set(key, offset)
    } else {
      const key = slot.adSlotMetadata?.triggeringSourceLayoutId
      if (typeof key !== 'string' || !key || controls.has(key) || Object.keys(buttons).length !== 1 ||
          !skip.skippableRenderer || typeof skip.skippableRenderer !== 'object' || Array.isArray(skip.skippableRenderer)) return false
      controls.set(key, offset)
    }
  }
  if (!videos.size || videos.size !== controls.size) return false
  for (const [key, offset] of videos) if (controls.get(key) !== offset) return false
  return true
}

export function advertising(data: Raw) {
  const adSlots = entries(data.adSlots), adPlacements = entries(data.adPlacements), playerAds = entries(data.playerAds)
  const slots = rows(data.adSlots), placements = rows(data.adPlacements)
  const configs = rows(data.playerAds).map(legacyConfig).filter(Boolean)
  const inactive = configs.filter(inactiveAd).length
  const forecasts = placements.filter(emptyForecast).length
  // An in-stream creative and its controls are separate, fulfilled slots.
  // Neither count tells us what the official player actually displayed.
  const layouts = slots.map(entry => {
    const slot = entry.adSlotRenderer
    return slot?.fulfillmentContent?.fulfilledLayout ?? slot?.fulfilledLayout
  }).filter(Boolean)
  const instream = layouts.filter(layout => {
    const renderer = layout.playerBytesAdLayoutRenderer
    return renderer?.renderingContent?.instreamVideoAdRenderer || renderer?.instreamVideoAdRenderer
  }).length
  const overlays = layouts.filter(layout =>
    layout.inPlayerAdLayoutRenderer?.renderingContent?.instreamAdPlayerOverlayRenderer).length
  const lookups = placements.filter(entry => entry.adPlacementRenderer?.renderer?.adBreakServiceRenderer)
  const breaks = lookups.length
  // A service lookup may accompany the two slots. It is not itself an
  // ad creative. Unknown renderers and concrete additional breaks stay held.
  const skippable = !!instream && configs.length === playerAds && !entries(data.adBreaks) &&
    slots.length === adSlots && breaks + forecasts === adPlacements && lookups.every(entry => {
      const renderer = entry.adPlacementRenderer.renderer
      const lookup = renderer.adBreakServiceRenderer
      return Object.keys(renderer).length === 1 && !Array.isArray(lookup) && typeof lookup === 'object' &&
        Object.keys(lookup).every(k => k === 'prefetchMilliseconds' || k === 'getAdBreakUrl')
    }) && separateSkippableAds(slots, data.videoDetails?.videoId)
  return { adSlots, adPlacements, playerAds, inactive, forecasts, filled: layouts.length, instream, overlays, breaks, skippable,
    needsAdPlayer: !!(adSlots || adPlacements > forecasts || playerAds > inactive || entries(data.adBreaks)) }
}
