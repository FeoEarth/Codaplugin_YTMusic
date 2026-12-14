import type { Capabilities, QualityOption } from '../sdk/coda'
import { audio, Issue, tiers } from './audio'
import type { Client } from './client'
import { videoId } from './items'
import { type Raw, errorCode, label, str } from './tree'

// Numeric business codes survive Android's filtered diagnostic export.
// Keep service text, track metadata, account information and URLs out of errors.
const errors: Record<Issue, [string, string?]> = {
  [Issue.Response]: ['invalid-response'], [Issue.Status]: ['invalid-response'],
  [Issue.Video]: ['invalid-response'], [Issue.StreamingData]: ['invalid-response'],
  [Issue.Formats]: ['invalid-response'], [Issue.Mime]: ['invalid-response'],
  [Issue.VideoOnly]: ['no-stream', 'player-audio'], [Issue.Bitrate]: ['invalid-response'],
  [Issue.Login]: ['auth-required', 'player-login'], [Issue.Membership]: ['membership-required'],
  [Issue.Region]: ['region-blocked'], [Issue.Verification]: ['verification-required', 'player-verify'],
  [Issue.Removed]: ['not-found'], [Issue.Unplayable]: ['no-stream', 'player-denied'],
  [Issue.Denied]: ['refused', 'player-denied'], [Issue.AudioOnly]: ['no-stream', 'player-audio'],
  [Issue.Live]: ['no-stream', 'player-live'], [Issue.Ads]: ['no-stream', 'player-ads'],
  [Issue.License]: ['no-stream', 'player-drm'], [Issue.Cipher]: ['no-stream', 'player-cipher'],
  [Issue.AdsAndCipher]: ['no-stream', 'player-ads-cipher'], [Issue.ServerAbr]: ['no-stream', 'player-manifest'],
  [Issue.Manifest]: ['no-stream', 'player-manifest'], [Issue.MissingUrl]: ['no-stream'],
  [Issue.Codec]: ['no-stream', 'player-codec'], [Issue.UnsafeUrl]: ['no-stream', 'player-address'],
  [Issue.Expiry]: ['no-stream', 'player-expiry'], [Issue.AlternateTrack]: ['no-stream', 'player-track'],
  [Issue.Headers]: ['no-stream', 'player-headers'],
  [Issue.GuestPermission]: ['permission-denied', 'player-guest-permission'],
  [Issue.MusicPermission]: ['permission-denied', 'player-music-permission']
}

function explanation(api: Client, code: Issue) {
  const [kind, message] = errors[code]
  return '[' + code + '] ' + api.text(message || kind)
}

function reject(api: Client, code: Issue, structure: Record<string, number | boolean> = {}): never {
  api.coda.log.warn('YTM player', code, JSON.stringify(structure))
  throw api.coda.sources.error(errors[code][0], explanation(api, code), { code, structure })
}

function authorize(api: Client, data: Raw, id: string) {
  const status = data.playabilityStatus
  if (!str(status?.status)) return reject(api, Issue.Status)
  if (data.videoDetails?.videoId && data.videoDetails.videoId !== id) return reject(api, Issue.Video)
  if (status.status !== 'OK') {
    const message = status.errorScreen?.playerErrorMessageRenderer
    const reason = [status.status, str(status.reason), label(message?.reason), label(message?.subreason)].join(' ')
    if (/country|region|territor|地区|地區|国家|國家/i.test(reason)) return reject(api, Issue.Region)
    if (/premium|member|subscription|会员|會員|訂閱|订阅/i.test(reason)) return reject(api, Issue.Membership)
    if (/AGE_CHECK_REQUIRED|CONTENT_CHECK_REQUIRED|verify your age|年龄|年齡/i.test(reason)) return reject(api, Issue.Verification)
    if (/LOGIN_REQUIRED|sign in|登录|登入/i.test(reason)) return reject(api, Issue.Login)
    if (/not found|removed|已移除|已删除/i.test(reason)) return reject(api, Issue.Removed)
    return reject(api, Issue.Unplayable)
  }
  const audioOnly = status.audioOnlyPlayability
  if (audioOnly != null && audioOnly.audioOnlyPlayabilityRenderer?.audioOnlyAvailability !== 'FEATURE_AVAILABILITY_ALLOWED') {
    return reject(api, Issue.AudioOnly, { audioOnlyPlayabilityRenderer: !!audioOnly.audioOnlyPlayabilityRenderer })
  }
}

async function available(api: Client, id: string) {
  if (!videoId(id)) api.fail('not-found')
  let data: Raw
  try {
    data = await api.read('player', {
      videoId: id,
      playbackContext: { contentPlaybackContext: { signatureTimestamp: Math.floor(Date.now() / 86400000) - 1 } }
    }, { deadline: Date.now() + 12_000 })
  } catch (e) {
    switch (errorCode(e)) {
      case 'invalid-response': return reject(api, Issue.Response)
      case 'auth-required': return reject(api, Issue.Login)
      case 'region-blocked': return reject(api, Issue.Region)
      case 'forbidden': return reject(api, Issue.Denied)
      case 'permission-denied': {
        const target = (e as Raw)?.details?.target
        if (target === 'guest') return reject(api, Issue.GuestPermission)
        if (target === 'music') return reject(api, Issue.MusicPermission)
        throw e
      }
      case 'not-found': return reject(api, Issue.Removed)
      default: throw e
    }
  }
  authorize(api, data, id)
  return { ...audio(data, String(api.coda.device.platform) === 'android'),
    tracking: str(data.playbackTracking?.videostatsPlaybackUrl?.baseUrl) }
}

export function playback(api: Client): Capabilities {
  const reports = new Map<string, { url: string, until: number }>()
  return {
    'playback.audio@1': {
      namesOwnTiers: true,
      async qualityOptions(song): Promise<QualityOption[]> {
        const { best, reason, shape } = await available(api, song.id || '')
        if (!best.length) return reject(api, reason, shape)
        // SDK v1 supports real but unavailable tiers through restriction.
        return best.map(({ quality, title, blocked }) => blocked
          ? { quality, title, restriction: explanation(api, blocked) } : { quality, title })
      },
      async getAudioSource(song, requested) {
        const id = song.id || ''
        reports.delete(id)
        const { playable, reason, shape, tracking } = await available(api, id)
        if (!playable.length) return reject(api, reason, shape)
        const index = tiers.indexOf(requested)
        const eligible = playable.filter(s => index < 0 || tiers.indexOf(s.quality) <= index)
        const chosen = eligible[eligible.length - 1] || playable[0]
        if (api.user && tracking) {
          reports.set(id, { url: tracking, until: Date.now() + 10 * 60 * 1000 })
          if (reports.size > 16) reports.delete(reports.keys().next().value!)
        }
        return chosen
      }
    },
    'reports@1': {
      async reportPlayback(event) {
        if (!api.user || event.type !== 'start') return
        const report = reports.get(event.song.id)
        reports.delete(event.song.id)
        if (report && report.until > Date.now()) await api.report(report.url)
      }
    }
  }
}
