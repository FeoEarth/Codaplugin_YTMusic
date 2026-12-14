import { base64url } from './base64'

// FormatXTags is a short protobuf list of string pairs. Read only the three
// fields used for audio selection. Never surface tag data in diagnostics.
export function audioTags(raw: unknown) {
  const tags = new Map<string, string>()
  if (raw == null || raw === '') return tags
  if (typeof raw !== 'string' || raw.length > 1024) return
  let value: string
  try { value = decodeURIComponent(raw) } catch { return }
  const bytes = base64url(value.replace(/\+/g, '-').replace(/\//g, '_'))
  if (!bytes) return

  // A length up to the input bound takes at most two varint bytes.
  let at = 0
  const fieldEnd = (limit: number) => {
    if (at >= limit) return
    let length = bytes[at++]
    if (length >= 128) {
      if (at >= limit || bytes[at] >= 128) return
      length = (length & 127) + 128 * bytes[at++]
    }
    if (length <= limit - at) return at + length
  }
  while (at < bytes.length) {
    if (bytes[at++] !== 10) return
    const end = fieldEnd(bytes.length)
    if (end == null) return
    let key: string | undefined, text: string | undefined
    while (at < end) {
      const field = bytes[at++], next = fieldEnd(end)
      if (next == null) return
      const part = String.fromCharCode(...bytes.slice(at, next))
      if (field === 10 && key == null) key = part
      else if (field === 18 && text == null) text = part
      else return
      at = next
    }
    if (key === 'acont' || key === 'lang' || key === 'drc') {
      if (!text || tags.has(key)) return
      tags.set(key, text)
    }
  }
  return tags
}
