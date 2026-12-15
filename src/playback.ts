import type { Capabilities, QualityOption } from '../sdk/coda'
import { tiers } from './audio'
import { durationMatches } from './indexed-audio'
import { canFallback, mediaDelivery } from './media'
import { fileSignature } from './media-url'
import { candidates, conflict, needsVideoFile, renewedAlternatives, replacement, resources, type Resource } from './resource'
import { Issue } from './delivery'
import type { Client } from './client'
import { type Shape, build, exportedIssue, formatOf, labelPath, route } from './playback-trace'
import { audioGrant } from './player-context'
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
  [Issue.Live]: ['no-stream', 'player-live'],
  [Issue.License]: ['no-stream', 'player-drm'], [Issue.Cipher]: ['no-stream', 'player-cipher'],
  [Issue.ServerAbr]: ['no-stream', 'player-manifest'],
  [Issue.Manifest]: ['no-stream', 'player-manifest'], [Issue.MissingUrl]: ['no-stream'],
  [Issue.Codec]: ['no-stream', 'player-codec'], [Issue.UnsafeUrl]: ['no-stream', 'player-address'],
  [Issue.Expiry]: ['no-stream', 'player-expiry'], [Issue.AlternateTrack]: ['no-stream', 'player-track'],
  [Issue.Headers]: ['no-stream', 'player-headers'],
  [Issue.GuestPermission]: ['permission-denied', 'player-guest-permission'],
  [Issue.WebPermission]: ['permission-denied', 'player-web-permission'],
  [Issue.MusicPermission]: ['permission-denied', 'player-music-permission'],
  [Issue.InvalidEnvelope]: ['no-stream', 'player-envelope'],
  [Issue.MediaPermission]: ['permission-denied', 'media-permission'],
  [Issue.MediaDenied]: ['no-stream', 'media-denied'],
  [Issue.MediaTransport]: ['network', 'media-transport'],
  [Issue.MediaStatus]: ['no-stream', 'media-status'],
  [Issue.MediaRedirect]: ['no-stream', 'media-redirect'],
  [Issue.MediaBytes]: ['no-stream', 'media-bytes'],
  [Issue.AudioUnconfirmed]: ['no-stream', 'player-unconfirmed'],
  [Issue.VideoTrack]: ['no-stream', 'player-video-track'], [Issue.Inspect]: ['no-stream', 'player-inspect']
}

function explanation(api: Client, code: Issue, shape: Shape = {}) {
  const [kind, message] = errors[code]
  return '[' + code + '] ' + labelPath(shape) + api.text(message || kind)
}

function reject(api: Client, issue: Issue, structure: Shape = {}): never {
  const code = exportedIssue(api, issue, structure)
  route(api, 'rejected', structure, 'none', issue)
  const details = { code, issue, structure, ...(build && { build }) }
  throw api.coda.sources.error(errors[issue][0], explanation(api, issue, structure), details)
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
  if (audioGrant(status) === false) {
    return reject(api, Issue.AudioOnly, { audioOnlyPlayabilityRenderer: !!audioOnly?.audioOnlyPlayabilityRenderer })
  }
}

export type Verification = (api: Client, id: string) => Promise<boolean>

async function readPlayer(api: Client, id: string, confirm?: () => Promise<boolean>, deadline?: number, web = false) {
  if (!id || videoId(id) !== id) api.fail('not-found')
  let data: Raw
  try {
    data = await api.player(id, false, deadline, web)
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
        if (target === 'web') return reject(api, Issue.WebPermission)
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

export function playback(api: Client, verify?: Verification): Capabilities {
  let noticeAfter = 0, promptAfter = 0
  const describe = resources(api)
  const android = String(api.coda.device.platform) === 'android'
  const ios = api.coda.device.platform === 'ios'
  // Expected duration comes from the caller, not the cached player. A
  // mismatched catalog record must not poison another request for this ID.
  const mismatch = (expected?: number, actual?: number) =>
    android && expected != null && expected > 0 && actual != null && !durationMatches(expected, actual)
  async function load(id: string, confirm?: () => Promise<boolean>, deadline?: number, web = false) {
    const data = await readPlayer(api, id, confirm, deadline, web)
    api.check()
    const resource = describe(id, data)
    if (resource.playable.length && data.videoDetails?.videoId !== id) return reject(api, Issue.Video)
    if (api.user?.startsWith('ytm-') && resource.account && api.user !== resource.account) return reject(api, Issue.Login)
    return resource
  }
  const media = mediaDelivery(api)
  async function videoFiles(resource: Resource, reason: Issue, deadline = Infinity) {
    route(api, 'retry', resource.shape, 'none', reason)
    const video = await load(resource.id, undefined, Math.min(deadline, Date.now() + 3000), true)
    const issue = conflict(resource, video)
    if (issue) return reject(api, issue, video.shape)
    return video
  }
  async function available(id: string, confirm?: () => Promise<boolean>) {
    const resource = await load(id, confirm)
    if (!api.canUseWeb || resource.web) return resource
    if (needsVideoFile(resource)) return videoFiles(resource, resource.reason)
    // A confirmed file failure should not hide a previously recovered tier
    // from the host's subsequent quality query.
    let failure: Issue | undefined
    for (const file of resource.choices) {
      const result = media.previous(resource, file)
      if (!result || !('issue' in result) || !needsVideoFile(resource, result)) return resource
      failure = result.issue
    }
    if (!failure) return resource
    const web = await videoFiles(resource, failure)
    const failed = new Set(resource.choices.map(t => t.source.url))
    return web.choices.some(t => failed.has(t.source.url)) ? resource : web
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
        try { api.coda.ui.toast(explanation(api, Issue.Verification)) } catch { /* optional UI */ }
      }
      throw e
    }
  }
  const reports = new Map<string, { url: string, until: number, cpn?: string, web: boolean }>()
  async function renew(resource: Resource, deadline: number, path: Shape, issue: Issue, format?: string) {
    path.renewed = true
    route(api, 'renew', path, formatOf(format), issue)
    api.retirePlayer(resource.data)
    const fresh = await load(resource.id, undefined, deadline, resource.web)
    Object.assign(path, fresh.shape)
    return fresh
  }
  // A host may discard a recording based on qualityOptions alone. Renew a
  // wholly stale iOS response before either entry point chooses a tier.
  async function prepare(resource: Resource, budget = 4500) {
    const deadline = Date.now() + budget
    const path: Shape = { ...resource.shape }
    if (ios && !resource.playable.length && resource.reason === Issue.Expiry && resource.shape.matched &&
        resource.shape.aac && resource.primary && resource.best.some(t => t.itag && t.blocked === Issue.Expiry)) {
      const fresh = await renew(resource, deadline, path, Issue.Expiry)
      const changed = conflict(resource, fresh)
      if (changed) {
        api.retirePlayer(fresh.data)
        return unavailable(changed, path)
      }
      resource = fresh
    }
    return { resource, path, deadline }
  }
  function unavailable(code: Issue, shape: Shape): never {
    if (String(api.coda.device.platform) === 'android' && Date.now() >= noticeAfter) {
      noticeAfter = Date.now() + 30_000
      try { api.coda.ui.toast(explanation(api, code, shape)) } catch { /* optional UI */ }
    }
    return reject(api, code, shape)
  }
  return {
    'playback.audio@1': {
      namesOwnTiers: true,
      ...(verify && { timeoutMs: 60_000 }),
      async qualityOptions(song): Promise<QualityOption[]> {
        const id = song.id || ''
        const { resource, path: shape, deadline } = await prepare(await available(id))
        const { best, playable, reason } = resource
        api.check()
        route(api, 'options', shape)
        if (!best.length) return reject(api, reason, shape)
        // A host may filter restricted qualities before requesting playback.
        // Confirm a single pending MP4 if there is no independent audio.
        const pending = playable[playable.length - 1]
        let probeIssue: Issue | undefined
        if (pending?.inspect && !mismatch(song.durationMs, pending.source.durationMs) && !media.previous(resource, pending)) {
          const path = { ...shape }
          const result = await media.select(resource, pending, deadline, path)
          api.check()
          if ('issue' in result) {
            probeIssue = result.issue
            route(api, 'rejected', { ...path, mediaHttp: result.http }, 'mp4', result.issue)
          } else route(api, 'prepared', path, formatOf(result.source.format))
        }
        const offered = [...best]
        for (const item of resource.choices) {
          if (!item.inspect || offered.some(t => t.quality === item.quality)) continue
          const proof = media.previous(resource, item)
          if (proof && !('issue' in proof)) offered.push(item)
        }
        const options = offered.map(({ quality, title, blocked }) => {
          const group = resource.choices.filter(t => t.quality === quality)
          const choice = group.find(t => {
            const result = media.previous(resource, t)
            return result ? !('issue' in result) : !t.inspect
          }) ?? group[0]
          const checked = choice && media.previous(resource, choice)
          const duration = checked && !('issue' in checked) ? checked.source.durationMs : choice?.source.durationMs
          if (mismatch(song.durationMs, duration)) return { quality, title, blocked: Issue.Video }
          if (!checked) return { quality, title: choice?.title || title, blocked: choice?.inspect ? (choice === pending && probeIssue || Issue.Inspect) : blocked }
          return 'issue' in checked ? { quality, title, blocked: checked.issue }
            : { quality, title: checked.source.title || title, blocked: undefined }
        })
        return options.map(({ quality, title, blocked }) => blocked
          ? { quality, title, restriction: explanation(api, blocked, shape) } : { quality, title })
      },
      async getAudioSource(song, requested) {
        const id = song.id || ''
        // Optional Android hint after a real player HTTP failure. Retire
        // both player routes for this recording, never the account cache.
        const hostRefresh = android && (song as { refreshAudio?: boolean }).refreshAudio === true
        const prior = hostRefresh && id ? api.retirePlayer(id) : undefined
        route(api, 'source', { hostRefresh })
        reports.delete(id)
        let { resource, path, deadline } = await prepare(await resolve(id), ios ? 4500 : 6500)
        api.check()
        path.hostRefresh = hostRefresh
        path.requested = tiers.indexOf(requested) + 1
        if (prior && resource.playable.length) {
          const issue = conflict(describe(id, prior), resource)
          if (issue) return unavailable(issue, path)
        }
        let pool = candidates(resource, requested)
        if (typeof pool === 'number') {
          route(api, 'selection', path, 'none', pool)
          return unavailable(pool, path)
        }
        pool = pool.filter(t => !mismatch(song.durationMs, t.source.durationMs))
        if (!pool.length) return unavailable(Issue.Video, path)
        const usable = pool.filter(t => {
          const prior = media.previous(resource, t)
          return !prior || !('issue' in prior) || prior.issue !== Issue.MediaDenied
        })
        if (usable.length) pool = usable
        path.eligible = pool.length
        route(api, 'selection', path, formatOf(pool[0].source.format))
        let choice = pool.shift()!
        const initial = choice.quality
        const attempted = new Set([choice.source.url])
        const alternatives = () => {
          const remaining = candidates(resource, choice.quality, true)
          return typeof remaining === 'number' ? [] : remaining.filter(t => !attempted.has(t.source.url) &&
            t.drc === choice.drc && t.voiceBoost === choice.voiceBoost && !mismatch(song.durationMs, t.source.durationMs))
        }
        let result = await media.select(resource, choice, deadline, path)
        api.check()
        // A new player response supersedes the old pool. Revalidate the
        // session and exact rendition before using any of its other files.
        for (let n = 1; 'issue' in result && n < 3 && deadline - Date.now() > 350; n++) {
          const { issue, http } = result
          // A first-read Android refusal is final. If the first read worked
          // but a later range failed, request fresh grants from the same player.
          const partial = android && path.continuation
          const refused = (ios || partial) && !path.renewed && !path.cache && issue === Issue.MediaDenied && http === 403
            ? fileSignature(choice.source.url) : undefined
          if (!refused && !canFallback(result)) break
          path.lastIssue = issue
          path.lastHttp = http
          if (!path.renewed && (refused || http === 410 || issue === Issue.Expiry) && choice.itag && deadline - Date.now() > 750) {
            const fresh = await renew(resource, deadline, path, issue, choice.source.format)
            let same = replacement(resource, choice, fresh)
            const renewed = partial && refused ? renewedAlternatives(resource, choice, fresh)
              .filter(t => !mismatch(song.durationMs, t.source.durationMs)) : []
            if (refused && fresh.playable.length) {
              const signature = typeof same === 'number' ? undefined : fileSignature(same.source.url)
              const removed = same === Issue.AlternateTrack && renewed.length && !fresh.choices.some(t => t.itag === choice.itag)
              if (removed || same === Issue.Expiry || typeof same !== 'number' && (!signature || signature === refused)) {
                media.copyDenial(resource, fresh, renewed)
                if (!renewed.length) break
                same = renewed.shift()!
                path.fallback = true
                path.downgrade = same.quality !== initial
                route(api, 'retry', path, formatOf(same.source.format), issue)
              }
            }
            if (typeof same === 'number') {
              if (fresh.playable.length) api.retirePlayer(fresh.data)
              return unavailable(same, path)
            }
            resource = fresh
            choice = same
            attempted.add(choice.source.url)
            pool = refused ? renewed : alternatives()
          } else {
            if (refused) break
            if (!pool.length && !path.renewed && api.canUseWeb && needsVideoFile(resource, result) && deadline - Date.now() > 750) {
              resource = await videoFiles(resource, issue, deadline)
              Object.assign(path, resource.shape)
              if (!resource.playable.length) return unavailable(resource.reason, path)
              pool = alternatives()
            }
            const next = pool.shift()
            if (!next) break
            path.fallback = true
            path.downgrade = next.quality !== initial
            choice = next
            attempted.add(next.source.url)
            route(api, 'retry', path, formatOf(next.source.format), issue)
          }
          result = await media.select(resource, choice, deadline, path)
          api.check()
        }
        if ('issue' in result) return unavailable(result.issue, { ...path, mediaHttp: result.http })
        if (mismatch(song.durationMs, result.source.durationMs)) return unavailable(Issue.Video, path)
        const { tracking } = resource
        if (api.user && tracking) {
          reports.set(id, { url: tracking, cpn: result.cpn, web: resource.web, until: Date.now() + 10 * 60 * 1000 })
          if (reports.size > 16) reports.delete(reports.keys().next().value!)
        }
        // v1 hosts ignore this optional Android transport preference.
        // Only advertise bounded reads after seeing an exact, finite 206.
        const bounded = android && path.mediaHttp === 206 && !!result.source.size
        path.boundedRanges = bounded
        route(api, 'prepared', path, formatOf(result.source.format))
        return bounded ? { ...result.source, boundedRanges: true } : result.source
      }
    },
    'reports@1': {
      async reportPlayback(event) {
        if (!api.user || event.type !== 'start') return
        const report = reports.get(event.song.id)
        reports.delete(event.song.id)
        if (report && report.until > Date.now()) await api.report(report.url, report.cpn, report.web)
      }
    }
  }
}
