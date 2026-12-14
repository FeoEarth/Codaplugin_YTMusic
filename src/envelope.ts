type Envelope = { url?: string, sig?: string, signature?: string, sp?: string, s?: string }

// Decode exactly one form layer. The nested URL, including n, lsig and
// the order of its fields, belongs to the service and must not be rebuilt.
export function envelope(raw: unknown): Envelope | undefined {
  if (typeof raw !== 'string' || raw.length > 65536) return
  const parts: Envelope = {}
  try {
    for (const field of raw.split('&')) {
      const cut = field.indexOf('=')
      const name = field.slice(0, cut)
      if (cut <= 0 || !['url', 'sig', 'signature', 'sp', 's'].includes(name) || name in parts) return
      parts[name as keyof Envelope] = decodeURIComponent(field.slice(cut + 1).replace(/\+/g, ' '))
    }
  } catch { return }
  if (parts.sp != null && parts.sp !== 'sig' && parts.sp !== 'signature') return
  if (parts.sig != null && parts.signature != null) return
  if (parts.s != null && (!parts.s || parts.sig != null || parts.signature != null)) return
  return parts
}
