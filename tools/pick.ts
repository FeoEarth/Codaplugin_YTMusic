import type { Coda } from '../sdk/coda'
import { bridgeFailure, fail } from '../src/session'
import type { Raw } from '../src/tree'

export async function pick(coda: Coda, check: () => void, prompt: string): Promise<Raw> {
  coda.ui.toast(coda.i18n.text(prompt))
  const types = String(coda.device.platform) === 'android' ? ['application/json', 'text/plain'] : ['json']
  let handle: string | null
  try { handle = await coda.files.pick({ types }) }
  catch (e) { return bridgeFailure(coda, e, 'session-file') }
  check()
  if (!handle) return fail(coda, 'cancelled')
  const limit = 32768
  let data: Raw
  try {
    const bytes = await coda.files.read(handle, 0, limit + 1)
    if (!bytes.length || bytes.length > limit) return fail(coda, 'session-file')
    data = JSON.parse(coda.codec.utf8.decode(bytes).replace(/^\uFEFF/, ''))
  } catch (e) { return bridgeFailure(coda, e, 'session-file') }
  check()
  if (!data || typeof data !== 'object') return fail(coda, 'session-file')
  return data
}
