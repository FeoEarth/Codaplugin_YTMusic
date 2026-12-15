import { type Raw, rows } from './tree'

const metadata = new Set(['trackingParams', 'adSlotLoggingData', 'adLayoutLoggingData', 'loggingDirectives', 'clickTrackingParams'])
const infoOnly = (v: Raw) => Object.keys(v).every(k => metadata.has(k))

function legacyConfig(item: Raw) {
  const config = item.playerLegacyDesktopWatchAdsRenderer
  if (single(item, 'playerLegacyDesktopWatchAdsRenderer') && typeof config === 'object' && !Array.isArray(config) &&
      Object.keys(config).every(k => metadata.has(k) || ['showInstream', 'showCompanion', 'useGut', 'playerAdParams', 'gutParams'].includes(k))) {
    return config
  }
}

// A disabled in-stream placement or just logging metadata carries no ad media.
function inactiveAd(config: Raw) {
  return infoOnly(config) || config.showInstream === false && (config.useGut === false || config.useGut === undefined)
}

function entries(value: unknown) {
  return Array.isArray(value) ? value.length : value ? 1 : 0
}

function emptyForecast(item: Raw) {
  const placement = item.adPlacementRenderer
  const renderer = placement?.renderer
  const forecast = renderer?.clientForecastingAdRenderer
  // A configured break around a forecast is still a scheduled placement.
  return single(item, 'adPlacementRenderer') && (!placement.config ||
      typeof placement.config === 'object' && infoOnly(placement.config)) &&
    !!forecast && typeof forecast === 'object' && !Array.isArray(forecast) && infoOnly(forecast) &&
    single(renderer, 'clientForecastingAdRenderer') &&
    Object.keys(placement).every(k => k === 'renderer' || k === 'config' || metadata.has(k))
}

function single(value: Raw, name: string) {
  return !!value?.[name] && Object.keys(value).every(k => k === name || metadata.has(k))
}

function offset(value: unknown) {
  // Proto JSON may represent millisecond integers as decimal strings.
  const n = typeof value === 'string' && /^(0|[1-9]\d{0,15})$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined
}

const enum Hold {
  None = 0, Placement = 1, UnknownLayout, NoSkip, Timing, Identity, Pairing
}

// WEB_REMIX can send the ad video, its skip control and the requested
// recording as separate resources. Pair every control with its own layout,
// never by array order. A time offset alone does not identify a skip control.
// Read no creative URL or ping. No clock, click or playback event is simulated.
function inspectPairs(slots: Raw[], videoId: string): Hold {
  if (!videoId) return Hold.Identity
  const videos = new Map<string, number>(), controls = new Map<string, number>()
  for (const item of slots) {
    const slot = item.adSlotRenderer
    const layout = slot?.fulfillmentContent?.fulfilledLayout ?? slot?.fulfilledLayout
    if (!layout || slot.fulfillmentContent && (slot.fulfilledLayout || !single(slot.fulfillmentContent, 'fulfilledLayout'))) {
      return Hold.UnknownLayout
    }
    const media = layout.playerBytesAdLayoutRenderer
    if (media && single(layout, 'playerBytesAdLayoutRenderer')) {
      if (media.renderingContent &&
          (media.instreamVideoAdRenderer || !single(media.renderingContent, 'instreamVideoAdRenderer'))) return Hold.UnknownLayout
      const clip = media.renderingContent?.instreamVideoAdRenderer ?? media.instreamVideoAdRenderer
      if (!clip) return Hold.UnknownLayout
      if (clip.isSkippable != null && clip.isSkippable !== true) return Hold.NoSkip
      const ms = offset(clip.skipOffsetMilliseconds)
      if (ms == null) return clip.skipOffsetMilliseconds == null ? Hold.NoSkip : Hold.Timing
      const key = clip.layoutId ?? media.adLayoutMetadata?.layoutId
      if (typeof key !== 'string' || !key || videos.has(key) ||
          media.adLayoutMetadata?.layoutId != null && media.adLayoutMetadata.layoutId !== key ||
          typeof clip.externalVideoId !== 'string' || !/^[\w-]{11}$/.test(clip.externalVideoId) ||
          clip.externalVideoId === videoId) return Hold.Identity
      videos.set(key, ms)
    } else {
      const content = layout.inPlayerAdLayoutRenderer?.renderingContent
      if (!single(layout, 'inPlayerAdLayoutRenderer') || !single(content, 'instreamAdPlayerOverlayRenderer')) {
        return Hold.UnknownLayout
      }
      const buttons = content.instreamAdPlayerOverlayRenderer.skipOrPreviewRenderer
      const skip = buttons?.skipAdRenderer
      if (!skip?.skippableRenderer || typeof skip.skippableRenderer !== 'object' ||
          Array.isArray(skip.skippableRenderer)) return Hold.NoSkip
      if (!single(buttons, 'skipAdRenderer')) return Hold.UnknownLayout
      const ms = offset(skip.skipOffsetMilliseconds)
      if (ms == null) return Hold.Timing
      const key = slot.adSlotMetadata?.triggeringSourceLayoutId
      if (typeof key !== 'string' || !key || controls.has(key)) return Hold.Pairing
      controls.set(key, ms)
    }
  }
  if (!controls.size) return Hold.NoSkip
  if (videos.size !== controls.size) return Hold.Pairing
  for (const [key, ms] of videos) {
    if (!controls.has(key)) return Hold.Pairing
    if (controls.get(key) !== ms) return Hold.Timing
  }
  return Hold.None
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
  const scheduled = entries(data.adBreaks)
  const known = configs.length === playerAds && !scheduled &&
    slots.length === adSlots && breaks + forecasts === adPlacements && lookups.every(entry => {
      const placement = entry.adPlacementRenderer, renderer = placement.renderer
      const lookup = renderer.adBreakServiceRenderer
      return single(entry, 'adPlacementRenderer') && !placement.requiresPlayback && !placement.config?.requiresPlayback &&
        single(renderer, 'adBreakServiceRenderer') && !Array.isArray(lookup) && typeof lookup === 'object' &&
        Object.keys(lookup).every(k => k === 'prefetchMilliseconds' || k === 'getAdBreakUrl' || metadata.has(k))
    })
  const lookupOnly = known && !adSlots && inactive === playerAds && lookups.every(({ adPlacementRenderer: r }) =>
    !r.config && typeof r.renderer.adBreakServiceRenderer.getAdBreakUrl === 'string' &&
    !!r.renderer.adBreakServiceRenderer.getAdBreakUrl && Object.keys(r).every(k => k === 'renderer' || metadata.has(k)))
  const needsAdPlayer = !lookupOnly
  const adHold = !needsAdPlayer ? Hold.None : !instream ? (scheduled || breaks ? 7 : adSlots ? 8 : 9) :
    !known ? Hold.Placement : inspectPairs(slots, data.videoDetails?.videoId)
  const skippable = !!instream && adHold === Hold.None
  return { adSlots, adPlacements, playerAds, inactive, forecasts, filled: layouts.length, instream, overlays, breaks, skippable, adHold,
    scheduled, lookupOnly: lookupOnly && breaks > 0, needsAdPlayer }
}
