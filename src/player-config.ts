import { supportedPlayer } from './media-signature'
import { type Raw, rows } from './tree'

type PlayerConfig = { clientVersion: string, signatureTimestamp?: number }
type ResponseConfig = PlayerConfig & { receivedAt: number, web: boolean }

// WEB_REMIX bootstrap published in InnerTubeX's YouTubeClient.
// The account switcher is a separate client and supplies no Music hints.
const musicVersion = '1.20260707.12.00'
// WEB does not inherit Music's player, visitor or signature state.
export const webPlayer: PlayerConfig = { clientVersion: '2.20260708.00.00' }
const maxAge = 60 * 60_000

function version(value: unknown) {
  if (typeof value === 'string' && /^1\.20\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\.\d{2}\.\d{2}$/.test(value)) return value
}

function timestamp(value: unknown) {
  if ((typeof value === 'string' || typeof value === 'number') && /^[1-9]\d{4,7}$/.test(String(value))) return Number(value)
}

// Read a build identifier only. Never follow, retain or execute a script.
function build(value: unknown) {
  if (typeof value === 'string' && value.length <= 512) {
    return /^(?:https:\/\/(?:www|music)\.youtube\.com)?\/s\/player\/([a-f0-9]{8})\/(?:[\w-][\w.-]*\/)*base\.js$/.exec(value)?.[1]
  }
}

// Undefined means absent. A malformed or contradictory declaration is
// different: it must never silently inherit the current decoder.
function agreed<T>(values: unknown[], parse: (value: unknown) => T | undefined) {
  let found: T | undefined
  for (const raw of values) {
    if (raw === undefined) continue
    const value = parse(raw)
    if (value === undefined || found !== undefined && value !== found) return null
    found = value
  }
  return found
}

function configuration(data: Raw, request: PlayerConfig, player: boolean): PlayerConfig | undefined {
  const context = data.responseContext
  const cfg = context?.webResponseContextExtensionData?.ytConfigData
  const client = cfg?.INNERTUBE_CONTEXT?.client
  if ([cfg?.INNERTUBE_CONTEXT_CLIENT_NAME, cfg?.clientName, client?.clientName]
    .some(name => name !== undefined && !['WEB_REMIX', 67, '67'].includes(name))) return
  const declared = agreed([cfg?.INNERTUBE_CLIENT_VERSION, cfg?.INNERTUBE_CONTEXT_CLIENT_VERSION,
    cfg?.innertubeClientVersion, cfg?.clientVersion, client?.clientVersion], version)
  // CSI normally echoes the request. Only take cver from the same group
  // as a Music client name. No tracking identifiers enter the cache.
  const versions: unknown[] = []
  for (const group of rows(context?.serviceTrackingParams)) {
    if (group.service !== 'CSI') continue
    const params = rows(group.params)
    const names = params.filter(p => p.key === 'c')
    if (!names.some(p => p.value === 'WEB_REMIX')) continue
    if (names.length !== 1) return
    for (const field of params) if (field.key === 'cver') versions.push(field.value)
  }
  const reported = agreed(versions, version)
  if (declared === null || reported === null ||
      declared && reported && reported !== request.clientVersion && reported !== declared) return
  const clientVersion = declared ?? reported ?? request.clientVersion
  const config = player ? data.playerConfig : undefined
  const sts = agreed([cfg?.STS, cfg?.signatureTimestamp, cfg?.sts, config?.signatureTimestamp, config?.sts,
    player ? data.playbackContext?.contentPlaybackContext?.signatureTimestamp : undefined], timestamp)
  const script = agreed([cfg?.PLAYER_JS_URL, cfg?.playerJsUrl, config?.playerJsUrl, player ? data.assets?.js : undefined], build)
  const id = agreed([script, cfg?.playerId, config?.playerId],
    value => typeof value === 'string' && /^[a-f0-9]{8}$/.test(value) ? value : undefined)
  if (sts === null || id === null) return
  if (id !== undefined) {
    // Do not apply a familiar timestamp to a different player build or
    // infer a timestamp for a player whose layout has never been verified.
    if (id === supportedPlayer.id) {
      if (sts !== undefined && sts !== supportedPlayer.signatureTimestamp) return
      return { clientVersion, signatureTimestamp: supportedPlayer.signatureTimestamp }
    }
    if (sts === supportedPlayer.signatureTimestamp) return
    return { clientVersion, signatureTimestamp: sts }
  }
  // A frontend change by itself cannot select a signature layout.
  const previous = clientVersion === request.clientVersion ? request.signatureTimestamp : undefined
  return { clientVersion, signatureTimestamp: sts ?? previous }
}

// Each Client owns one expiring set of hints. A cached player response
// keeps the version actually sent, even as unrelated reads update hints.
export class PlayerConfigs {
  private active: PlayerConfig = { clientVersion: musicVersion, signatureTimestamp: supportedPlayer.signatureTimestamp }
  private learnedAt?: number
  private responses = new WeakMap<Raw, ResponseConfig>()

  current() {
    if (this.learnedAt !== undefined) {
      const age = Date.now() - this.learnedAt
      if (age < 0 || age >= maxAge) {
        this.active = { clientVersion: musicVersion }
        this.learnedAt = undefined
      }
    }
    return this.active
  }

  observe(data: Raw, request: PlayerConfig, player: boolean, publish: boolean, receivedAt: number) {
    const next = configuration(data, request, player)
    const matches = next && next.clientVersion === request.clientVersion && next.signatureTimestamp === request.signatureTimestamp
    if (player) this.responses.set(data, {
      receivedAt, web: request === webPlayer, clientVersion: request.clientVersion, signatureTimestamp: matches ? request.signatureTimestamp : undefined
    })
    // A late result can describe its own request, but cannot roll a newer
    // configuration back or repopulate an invalidated cache.
    if (!publish || !next || matches || this.current() !== request) return
    this.active = next
    this.learnedAt = receivedAt
  }

  forResponse(data: Raw): ResponseConfig {
    return this.responses.get(data) ?? { clientVersion: '', receivedAt: 0, web: false }
  }
}
