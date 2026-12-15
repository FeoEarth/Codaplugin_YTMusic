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
