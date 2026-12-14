import { type Client, origin } from './client'
import { videoId } from './items'

// Source and quality probes may be automatic. A restricted tier offers a
// short-lived local command, never a link, callback or media descriptor.
// Only a separate, exact song search can spend it. No remote lookup.
export function officialPlayer(api: Client) {
  const pending = new Map<string, { id: string, until: number }>()
  const prefix = 'ytopen'
  function offer(id: string) {
    if (!videoId(id) || typeof api.coda.ui.openExternal !== 'function') return ''
    const now = Date.now()
    for (const [key, item] of pending) {
      if (item.until <= now) pending.delete(key)
      else if (item.id === id) return key
    }
    try {
      const hex = api.coda.codec.hex.encode(api.coda.crypto.randomBytes(4)).slice(0, 8)
      if (!/^[a-f0-9]{8}$/i.test(hex)) return ''
      const key = prefix + (100000 + parseInt(hex, 16) % 900000)
      if (pending.has(key)) return ''
      pending.set(key, { id, until: now + 300000 })
      if (pending.size > 16) pending.delete(pending.keys().next().value!)
      return key
    } catch { return '' }
  }

  // Complete only one unambiguous, unexpired offer. Typing a prefix
  // never consumes a command or launches a browser.
  function complete(input: string): string[] {
    api.check()
    const now = Date.now()
    const matches = []
    for (const [key, item] of pending) {
      if (item.until > now && key.startsWith(input) && key !== input) matches.push(key)
    }
    return matches.length === 1 ? matches : []
  }

  async function open(key: string) {
    api.check()
    const item = pending.get(key)
    if (!item) return
    pending.delete(key)
    if (item.until <= Date.now()) return
    try {
      await api.coda.ui.openExternal(origin + '/watch?v=' + item.id)
    } catch {
      // Never propagate the browser's URL or error text.
      api.check()
      api.fail('cancelled')
    }
    api.check()
  }
  return { offer, open, complete }
}

export type OfficialPlayer = ReturnType<typeof officialPlayer>
