import type { Client } from './client'
import { Issue } from './delivery'

declare const __YTM_BUILD__: string
export const build = typeof __YTM_BUILD__ === 'string' ? __YTM_BUILD__ : ''

export type Shape = Record<string, boolean | number>
type Stage = 'source' | 'options' | 'selection' | 'range' | 'redirect' | 'retry' | 'renew' | 'prepared' | 'rejected'
type Format = 'aac' | 'opus' | 'mp4' | 'none'
export function formatOf(format?: string): Format {
  return format === 'm4a' ? 'aac' : format === 'opus' || format === 'mp4' ? format : 'none'
}

// Only fixed enums, counts and booleans cross the diagnostic boundary.
// No player dictionaries, remote labels, identifiers, URLs or session values.
export function route(api: Client, stage: Stage, shape: Shape, format: Format = 'none', issue = 0) {
  const selection = stage === 'selection' || stage === 'options' || stage === 'rejected' || stage === 'prepared'
  const keys = selection
    ? ['video', 'song', 'musicVideo', 'guest', 'free', 'premium', 'matched', 'audioOnlyAllowed', 'authorized', 'audio', 'aac', 'opus', 'mp4', 'muxed', 'direct', 'adSlots',
       'cipher', 'cipherHeld', 'cipherUnresolved', 'unpacked', 'normalizedFiles', 'drm', 'filled', 'instream', 'breaks', 'scheduled', 'lookupOnly', 'adHold', 'skippable', 'separateAd', 'needsAdPlayer',
       'candidates', 'eligible', 'nativeAAC', 'pendingMP4', 'signatureConfigured', 'tiers', 'playable', 'restricted', 'estimated']
    : ['tier', 'expanded']
  const fields: Shape = {}
  if (selection) for (const key of Object.keys(shape)) {
    if (/^reject9\d\d$/.test(key) && Number.isInteger(shape[key])) fields[key] = shape[key]
  }
  for (const key of [...keys, 'web', 'requested', 'tier', 'selected', 'lastHttp', 'lastIssue', 'downgrade', 'seekRange', 'normalizedN', 'mediaHttp', 'reads', 'redirects', 'native', 'fallback', 'renewed', 'cache', 'videoTrack']) {
    const value = shape[key]
    if (typeof value === 'boolean' || Number.isInteger(value)) fields[key] = value
  }
  if (selection) {
    if (shape.serverAbrStreamingUrl) fields.sabr = true
    if (shape.hlsManifestUrl) fields.hls = true
    if (shape.dashManifestUrl) fields.dash = true
  }
  const transport = shape.native ? 'native' : shape.reads ? 'range' : shape.cache ? 'cache' : stage === 'prepared' ? 'native' : 'none'
  try { api.coda.log.warn('YTM route', build || 'local', stage, format, transport, issue, JSON.stringify(fields)) }
  catch { /* Diagnostics must not interrupt playback. */ }
}

// Android v1 discards script logs and retains just one signed three-digit
// number per failure. Keep the original issue in the UI and JS details.
// Marked candidates use the negative ranges. No synthetic bridge calls.
export function exportedIssue(api: Client, issue: Issue, s: Shape) {
  if (!build || String(api.coda.device.platform) !== 'android') return issue
  if (issue === Issue.AdsAndCipher || issue === Issue.Ads) {
    if (s.audioOnlyAllowed && s.adHold) return -(issue === Issue.AdsAndCipher ? 670 : 680) - Number(s.adHold)
    const mask = (s.muxed || s.mp4 ? 1 : 0) + (s.audioOnlyAllowed ? 2 : 0) +
      (s.instream ? 4 : 0) + (s.breaks ? 8 : 0)
    return -(issue === Issue.AdsAndCipher ? 600 : 616) - mask
  }
  // Distinguish a downstream failure after taking the separate-content
  // route from a failure on an ad-free response, even in a text export.
  if (issue === Issue.Cipher || issue === Issue.AudioUnconfirmed) {
    return -(issue === Issue.Cipher ? 632 : 640) - (s.mp4 || s.muxed ? 1 : 0) -
      (s.audioOnlyAllowed ? 2 : 0) - (s.signatureConfigured ? 4 : 0) - (s.separateAd ? 16 : 0)
  }
  if (issue >= Issue.MediaPermission && issue <= Issue.VideoTrack) {
    const base = (s.normalizedN ? 400 : 700) + (s.separateAd ? 100 : 0)
    return -base - (issue - Issue.MediaPermission) * 10 - Number(s.selected || 0) - (s.fallback ? 4 : 0)
  }
  return issue
}

export function labelPath(s: Shape) {
  if (!build) return ''
  const n = (v: boolean | number) => Math.min(99, Number(v || 0))
  const tracks = s.streamingData ? ' A' + n(s.aac) + 'O' + n(s.opus) + 'M' + n(s.mp4) + 'V' + n(s.muxed) : ''
  const outcome = s.needsAdPlayer ? ' G' + n(s.instream) + '/' + n(s.breaks) + ' H' + n(s.adHold) :
    s.selected ? ' T' + s.selected + 'R' + n(s.reads) + (s.fallback ? 'F' : '') +
      (s.seekRange ? ' K' : '') + ' Q' + n(s.tier) + (s.downgrade ? '↓' : '') : ''
  return build + (s.web ? ' W' : '') + tracks + (s.separateAd ? ' S' : '') + (s.normalizedN ? ' N' : '') + (s.redirects ? ' D' + n(s.redirects) : '') + outcome + (s.mediaHttp ? ' HTTP ' + s.mediaHttp : '') + ' · '
}
