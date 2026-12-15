// Only structural placeholders. No real ad ID, URL, tracking or playback data.
export function skippableAds() {
  const layoutId = 'private-layout'
  const offset = 5000
  const creative = { layoutId, externalVideoId: 'privateAd12', skipOffsetMilliseconds: offset,
    pings: { impression: 'private' } }
  const skip = { skippableRenderer: {}, preskipRenderer: {}, skipOffsetMilliseconds: offset }
  const slot = (fulfilledLayout, adSlotMetadata) => ({
    adSlotRenderer: { fulfillmentContent: { fulfilledLayout }, adSlotMetadata }
  })
  return {
    playerAds: [{ playerLegacyDesktopWatchAdsRenderer: { showInstream: true, showCompanion: true } }],
    adSlots: [
      slot({ playerBytesAdLayoutRenderer: { adLayoutMetadata: { layoutId },
        renderingContent: { instreamVideoAdRenderer: creative } } }, {}),
      slot({ inPlayerAdLayoutRenderer: { renderingContent: {
        instreamAdPlayerOverlayRenderer: { skipOrPreviewRenderer: { skipAdRenderer: skip } }
      } } }, { triggeringSourceLayoutId: layoutId })
    ],
    adPlacements: [{ adPlacementRenderer: { renderer: {
      adBreakServiceRenderer: { prefetchMilliseconds: 1000, getAdBreakUrl: 'private' }
    } } }]
  }
}

// WEB_REMIX preview-only overlay seen on a distinct pre-roll. The content
// response still has its own videoDetails and top-level streamingData.
export function previewAds() {
  const data = skippableAds()
  const [video, overlay] = data.adSlots.map(s => s.adSlotRenderer.fulfillmentContent.fulfilledLayout)
  const clip = video.playerBytesAdLayoutRenderer.renderingContent.instreamVideoAdRenderer
  delete clip.skipOffsetMilliseconds
  clip.playerVars = 'private-vars'
  overlay.inPlayerAdLayoutRenderer.renderingContent.instreamAdPlayerOverlayRenderer.skipOrPreviewRenderer = {
    adPreviewRenderer: { staticPreview: {}, trackingParams: 'private' }
  }
  return data
}
