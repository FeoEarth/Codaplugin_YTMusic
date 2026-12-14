import type { AudioSource, Capabilities, Quality, QualityOption } from '../sdk/coda'
import type { Client } from './client'
import { videoId } from './items'
import { type Raw, label, positive, rows, str } from './tree'

const tiers: Quality[] = ['standard', 'higher', 'exhigh']
type Stream = AudioSource & { quality: Quality, title: string, bitrate: number }

function playable(api: Client, data: Raw) {
  const status = data.playabilityStatus
  if (!status?.status) api.fail('invalid-response')
  if (status.status === 'OK') return
  const reason = [status.status, str(status.reason),
    label(status.errorScreen?.playerErrorMessageRenderer?.subreason)].join(' ')
  if (/country|region|territor|地区|地區|国家|國家/i.test(reason)) api.fail('region-blocked')
  if (/premium|member|subscription|会员|會員|訂閱|订阅/i.test(reason)) api.fail('membership-required')
  if (/LOGIN_REQUIRED|AGE_CHECK_REQUIRED|sign in|登录|登入/i.test(reason)) api.fail('auth-required')
  if (/not found|removed|已移除|已删除/i.test(reason)) api.fail('not-found')
  api.fail('no-stream')
}

function quality(f: Raw, bitrate: number) {
  if (f.audioQuality === 'AUDIO_QUALITY_HIGH') return 'exhigh'
  if (f.audioQuality === 'AUDIO_QUALITY_MEDIUM') return 'higher'
  if (f.audioQuality === 'AUDIO_QUALITY_LOW') return 'standard'
  return bitrate >= 200000 ? 'exhigh' : bitrate >= 96000 ? 'higher' : 'standard'
}

function stream(api: Client, f: Raw): Stream | undefined {
  const url = str(f.url)
  const bitrate = positive(f.averageBitrate || f.bitrate)
  if (!bitrate || f.signatureCipher || f.cipher || f.drmFamilies?.length || f.drmTrackType ||
      f.licenseInfos || f.audioTrack?.audioIsDefault === false || f.isDrc ||
      !/^https:\/\/[a-z0-9.-]+\.googlevideo\.com\/videoplayback\?[^\s#\\]+$/i.test(url)) return
  const expires = /[?&]expire=(\d+)/.exec(url)
  if (expires && Number(expires[1]) * 1000 <= Date.now() + 60000) return
  const mime = str(f.mimeType)
  const aac = /^audio\/mp4\b/i.test(mime) && /mp4a/i.test(mime)
  const opus = /^audio\/webm\b/i.test(mime) && /opus/i.test(mime)
  if (!aac && !(opus && String(api.coda.device.platform) === 'android')) return
  return { url, bitrate, quality: quality(f, bitrate), format: aac ? 'm4a' : 'opus',
    title: (aac ? 'AAC ' : 'Opus ') + Math.round(bitrate / 1000) + ' kbps',
    size: positive(f.contentLength), durationMs: positive(f.approxDurationMs) }
}

async function available(api: Client, id: string) {
  if (!videoId(id)) api.fail('not-found')
  const d = await api.read('player', {
    videoId: id,
    playbackContext: { contentPlaybackContext: { signatureTimestamp: Math.floor(Date.now() / 86400000) - 1 } }
  })
  playable(api, d)
  if (d.videoDetails?.videoId && d.videoDetails.videoId !== id) api.fail('invalid-response')
  const media = d.streamingData
  // The SDK cannot present ad breaks, handle license exchanges or run the web player.
  if (!media || media.licenseInfos?.length || d.adSlots?.length || d.playerAds?.length ||
      d.adPlacements?.length || d.videoDetails?.isLive) api.fail('no-stream')
  const all = rows(media.adaptiveFormats).map(f => stream(api, f))
    .filter((x): x is Stream => !!x).sort((a, b) => b.bitrate - a.bitrate)
  const best = tiers.map(q => all.find(x => x.quality === q)).filter((x): x is Stream => !!x)
  if (!best.length) api.fail('no-stream')
  return { best, tracking: str(d.playbackTracking?.videostatsPlaybackUrl?.baseUrl) }
}

export function playback(api: Client): Capabilities {
  const reports = new Map<string, { url: string, until: number }>()
  return {
    'playback.audio@1': {
      namesOwnTiers: true,
      async qualityOptions(song): Promise<QualityOption[]> {
        const { best } = await available(api, song.id || '')
        return best.map(({ quality, title }) => ({ quality, title }))
      },
      async getAudioSource(song, requested) {
        const id = song.id || ''
        const { best, tracking } = await available(api, id)
        const index = tiers.indexOf(requested)
        const eligible = best.filter(s => index < 0 || tiers.indexOf(s.quality) <= index)
        const chosen = eligible[eligible.length - 1] || best[0]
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
