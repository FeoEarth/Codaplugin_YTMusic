import { type Raw, rows } from './tree'

// Only the top-level streamingData is a source of tracks. An overlay, a
// countdown or an ad lookup cannot grant or withdraw access to that file.
// Inspect identities and counts only. Never fetch a creative or fire a ping.
export function advertising(data: Raw, id: string) {
  const slots = rows(data.adSlots)
  const placements = rows(data.adPlacements).map(p => p.adPlacementRenderer?.renderer)
  const layouts = slots.map(({ adSlotRenderer: slot }) =>
    slot?.fulfillmentContent?.fulfilledLayout ?? slot?.fulfilledLayout).filter(Boolean)
  const clips = layouts.map(layout => {
    const media = layout.playerBytesAdLayoutRenderer
    return media?.renderingContent?.instreamVideoAdRenderer ?? media?.instreamVideoAdRenderer
  }).concat(placements.map(p => p?.instreamVideoAdRenderer)).filter(Boolean)
  const overlays = layouts.map(l => l.inPlayerAdLayoutRenderer?.renderingContent?.instreamAdPlayerOverlayRenderer)
    .filter(Boolean)
  return {
    adSlots: slots.length, adPlacements: placements.length, playerAds: rows(data.playerAds).length,
    filled: layouts.length, instream: clips.length, overlays: overlays.length,
    previews: overlays.filter(o => o.skipOrPreviewRenderer?.adPreviewRenderer).length,
    breaks: placements.filter(p => p?.adBreakServiceRenderer).length,
    scheduled: rows(data.adBreaks).length, separateAd: clips.length > 0,
    adConflict: data.videoDetails?.isAd === true || data.streamingData?.isAd === true ||
      clips.some(clip => clip.externalVideoId === id)
  }
}
