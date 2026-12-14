import type { Capabilities, QualityOption } from '../sdk/coda'
import { mediaDelivery } from './media'
import { replacement, resources, selectTier } from './resource'
import { Issue } from './delivery'
import type { Client } from './client'
import type { OfficialPlayer } from './official'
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
  [Issue.MusicPermission]: ['permission-denied', 'player-music-permission'],
  [Issue.InvalidEnvelope]: ['no-stream', 'player-envelope'],
  [Issue.MediaPermission]: ['permission-denied', 'media-permission'],
  [Issue.MediaDenied]: ['no-stream', 'media-denied'],
  [Issue.MediaTransport]: ['network', 'media-transport'],
  [Issue.MediaStatus]: ['no-stream', 'media-status'],
  [Issue.MediaBytes]: ['no-stream', 'media-bytes'],
  [Issue.AudioUnconfirmed]: ['no-stream', 'player-unconfirmed']
}

function explanation(api: Client, code: Issue, command?: string) {
  const [kind, message] = errors[code]
  const hint = command ? api.text('player-open') + ' ' + command + ' · ' : ''
  return '[' + code + '] ' + hint + api.text(message || kind)
}

function reject(api: Client, code: Issue, structure: Record<string, number | boolean> = {}): never {
  api.coda.log.warn('YTM player', code, JSON.stringify(structure))
  throw api.coda.sources.error(errors[code][0], explanation(api, code), { code, structure })
}

// Classify only an actual refusal. A Premium upsell, an account badge,
// format bitrate or an ad slot cannot establish a membership requirement.
function refusal(status: Raw) {
  const message = status.errorScreen?.playerErrorMessageRenderer
  const primary = str(status.reason) || label(message?.reason)
  const secondary = label(message?.subreason)
  const reason = [str(status.reason), label(message?.reason), secondary].filter(Boolean).join(' ')
  if (status.status === 'AGE_CHECK_REQUIRED' || status.status === 'CONTENT_CHECK_REQUIRED' ||
      /verify your age|confirm your age|confirm (?:you['’]re|you are) not a bot|verify (?:that )?you(?:['’]re| are) (?:human|not a robot)|年龄|年齡|机器人|機器人|人机验证|人機驗證/i.test(reason)) return Issue.Verification
  if (status.status === 'LOGIN_REQUIRED') return Issue.Login
  if (/country|region|territor|地区|地區|国家|國家/i.test(reason)) return Issue.Region
  if (/not found|removed|已移除|已删除|已刪除/i.test(reason)) return Issue.Removed
  const noMembership = /\bno (?:premium|subscription|membership) (?:is )?required|(?:不需要|无需|無需).{0,12}(?:会员|會員|premium)/i.test(reason)
  const membership = /^(?:youtube (?:music )?)?premium[.!]?$/i.test(primary || secondary) ||
    /\bonly (?:available|playable) with (?:a )?(?:youtube (?:music )?)?premium\b/i.test(reason) ||
    /\b(?:members?[- ]only|only (?:available )?(?:to|for) (?:\w+ ){0,4}(?:members|subscribers)|(?:premium|subscription|membership) (?:is )?required|requires? (?:a |an )?(?:youtube (?:music )?)?(?:premium|membership|subscription))\b/i.test(reason) ||
    /(?:仅限|僅限|需要|仅供|僅供|只有|必须|必須).{0,18}(?:会员|會員|Premium|订阅者|訂閱者)|(?:会员|會員|Premium)(?:专享|專享|限定|专属|專屬)/i.test(reason)
  if (membership && !noMembership) return Issue.Membership
  if (/sign in|登录|登入/i.test(reason)) return Issue.Login
  return Issue.Unplayable
}

function authorize(api: Client, data: Raw, id: string) {
  const status = data.playabilityStatus
  if (!str(status?.status)) return reject(api, Issue.Status)
  if (data.videoDetails?.videoId && data.videoDetails.videoId !== id) return reject(api, Issue.Video)
  if (status.status !== 'OK') return reject(api, refusal(status))
  const audioOnly = status.audioOnlyPlayability
  if (audioOnly != null && audioOnly.audioOnlyPlayabilityRenderer?.audioOnlyAvailability !== 'FEATURE_AVAILABILITY_ALLOWED') {
    return reject(api, Issue.AudioOnly, { audioOnlyPlayabilityRenderer: !!audioOnly.audioOnlyPlayabilityRenderer })
  }
}

export type Verification = (api: Client, id: string) => Promise<boolean>

async function readPlayer(api: Client, id: string, confirm?: () => Promise<boolean>, deadline?: number) {
  if (!id || videoId(id) !== id) api.fail('not-found')
  let data: Raw
  try {
    data = await api.player(id, false, deadline)
    api.check()
    const status = data.playabilityStatus
    if (confirm && str(status?.status) && status.status !== 'OK' && refusal(status) === Issue.Verification &&
        (!data.videoDetails?.videoId || data.videoDetails.videoId === id) && await confirm()) {
      api.check()
      data = await api.player(id, true)
    }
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
  api.check()
  authorize(api, data, id)
  return data
}

export function playback(api: Client, official: OfficialPlayer, verify?: Verification): Capabilities {
  let noticeAfter = 0, promptAfter = 0
  const describe = resources(api)
  async function available(id: string, confirm?: () => Promise<boolean>, deadline?: number) {
    const data = await readPlayer(api, id, confirm, deadline)
    api.check()
    const resource = describe(id, data)
    if (resource.playable.length && data.videoDetails?.videoId !== id) return reject(api, Issue.Video)
    if (api.user?.startsWith('ytm-') && resource.account && api.user !== resource.account) return reject(api, Issue.Login)
    return resource
  }
  async function resolve(id: string) {
    let prompted = false
    try {
      return await available(id, async () => {
        // Do not share an in-flight UI promise across native invocations.
        // Even a cancelled invocation that never settles has a bounded lock.
        if (!verify || Date.now() < promptAfter) return false
        prompted = true
        promptAfter = Date.now() + 300_000
        return verify(api, id)
      })
    } catch (e) {
      api.check()
      if ((e as Raw)?.details?.code === Issue.Verification &&
          (prompted || Date.now() >= promptAfter) && Date.now() >= noticeAfter) {
        noticeAfter = Date.now() + 300_000
        const key = official.offer(id)
        const hint = key ? ' ' + api.text('player-open') + ' ' + key : ''
        try { api.coda.ui.toast('[913] ' + api.text('player-verify') + hint) } catch { /* optional UI */ }
      }
      throw e
    }
  }
  const media = mediaDelivery(api)
  const reports = new Map<string, { url: string, until: number, cpn?: string }>()
  const external = [Issue.Ads, Issue.AdsAndCipher, Issue.Cipher, Issue.License, Issue.ServerAbr, Issue.Manifest,
    Issue.Live, Issue.InvalidEnvelope, Issue.AudioUnconfirmed, Issue.MediaDenied, Issue.MediaBytes]
  function unavailable(id: string, code: Issue, shape: Record<string, number | boolean>): never {
    // Android may never open the quality picker. Offer an explicit handoff
    // without launching a page because of a background source probe.
    if (String(api.coda.device.platform) === 'android' && Date.now() >= noticeAfter &&
        (external.includes(code) || code === Issue.MediaPermission)) {
      const command = code === Issue.MediaPermission ? '' : official.offer(id)
      if (command || code === Issue.MediaPermission) {
        noticeAfter = Date.now() + 30_000
        try { api.coda.ui.toast(explanation(api, code, command)) } catch { /* optional UI */ }
      }
    }
    return reject(api, code, shape)
  }
  return {
    'playback.audio@1': {
      namesOwnTiers: true,
      ...(verify && { timeoutMs: 60_000 }),
      async qualityOptions(song): Promise<QualityOption[]> {
        const id = song.id || ''
        const resource = await available(id)
        const { best, playable, reason, shape } = resource
        api.check()
        if (!best.length) return reject(api, reason, shape)
        const options = best.map(({ quality, title, blocked }) => {
          const choice = playable.find(t => t.quality === quality)
          const checked = choice && media.previous(resource, choice)
          if (!checked) return { quality, title, blocked }
          return 'issue' in checked ? { quality, title, blocked: checked.issue }
            : { quality, title: checked.source.title || title, blocked }
        })
        const command = options.every(t => t.blocked) && options.some(t => t.blocked && external.includes(t.blocked)) && official.offer(id)
        return options.map(({ quality, title, blocked }) => blocked
          ? { quality, title, restriction: explanation(api, blocked, command || undefined) } : { quality, title })
      },
      async getAudioSource(song, requested) {
        const id = song.id || ''
        reports.delete(id)
        let resource = await resolve(id)
        api.check()
        const choice = selectTier(resource, requested)
        if (typeof choice === 'number') return unavailable(id, choice, resource.shape)
        // Spend at most one media budget on the initial read, a possible
        // container fallback OR one same-track renewal. No client polling.
        const deadline = Date.now() + 6500
        let result = await media.select(resource, choice, deadline)
        api.check()
        if ('issue' in result && !result.alternate && (result.http === 410 || result.issue === Issue.Expiry) &&
            choice.itag && deadline - Date.now() > 750) {
          api.retirePlayer(resource.data)
          // Only discard this exact old response. Other consumers can join
          // the normal read for its successor, with independent cancellation.
          const fresh = await available(id, undefined, deadline)
          const same = replacement(resource, choice, fresh)
          if (typeof same === 'number') return unavailable(id, same, fresh.shape)
          resource = fresh
          result = await media.select(fresh, same, deadline, false)
          api.check()
        }
        if ('issue' in result) return unavailable(id, result.issue, { ...resource.shape, mediaHttp: result.http })
        const { tracking } = resource
        if (api.user && tracking) {
          reports.set(id, { url: tracking, cpn: result.cpn, until: Date.now() + 10 * 60 * 1000 })
          if (reports.size > 16) reports.delete(reports.keys().next().value!)
        }
        return result.source
      }
    },
    'reports@1': {
      async reportPlayback(event) {
        if (!api.user || event.type !== 'start') return
        const report = reports.get(event.song.id)
        reports.delete(event.song.id)
        if (report && report.until > Date.now()) await api.report(report.url, report.cpn)
      }
    }
  }
}
