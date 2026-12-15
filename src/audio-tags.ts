import { base64url } from './base64'
import { envelope } from './envelope'
import type { Raw } from './tree'

// FormatXTags is a short protobuf list of string pairs. Read only the four
// fields used for audio selection. Never surface tag data in diagnostics.
function parse(raw: unknown) {
  const tags = new Map<string, string>()
  if (raw == null || raw === '') return tags
  if (typeof raw !== 'string' || raw.length > 1024) return
  let value: string
  try { value = decodeURIComponent(raw) } catch { return }
  if (/^[a-zA-Z][\w-]*=[^=]/.test(value)) {
    // Direct delivery can carry plain pairs instead of the protobuf.
    for (const field of value.split(/[:&]/)) {
      const cut = field.indexOf('=')
      if (cut <= 0) return
      const name = field.slice(0, cut)
      if (!['acont', 'lang', 'drc', 'vb'].includes(name)) continue
      if (tags.has(name) || cut === field.length - 1) return
      tags.set(name, field.slice(cut + 1))
    }
    return tags
  }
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
    if (key === 'acont' || key === 'lang' || key === 'drc' || key === 'vb') {
      if (!text || tags.has(key)) return
      tags.set(key, text)
    }
  }
  return tags
}

// The signed URL can be the sole source of language or dub information.
// Inspect the original bytes. Never reconstruct or re-encode the URL.
export function audioTags(f: Raw) {
  const tags = parse(f.xtags)
  if (!tags) return
  const url = f.url || envelope(f.signatureCipher || f.signature_cipher || f.cipher)?.url
  if (typeof url !== 'string' || url.length > 16384) return tags
  try {
    for (const pair of url.slice(url.indexOf('?') + 1).split('&')) {
      const cut = pair.indexOf('=')
      if (cut <= 0 || decodeURIComponent(pair.slice(0, cut)) !== 'xtags') continue
      const fields = parse(pair.slice(cut + 1))
      if (!fields) return
      for (const [name, value] of fields) {
        if (tags.has(name) && tags.get(name) !== value) return
        tags.set(name, value)
      }
    }
  } catch { return } // URL validation separately rejects malformed fields.
  return tags
}
