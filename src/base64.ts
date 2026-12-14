const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

// Pure TypeScript because format and signature validation also run outside
// the host's invocation context. Accept padded and unpadded base64url.
export function base64url(value: string): number[] | undefined {
  if (!/^[\w-]+={0,2}$/.test(value) || (value.endsWith('=') && value.length % 4)) return
  const bytes: number[] = []
  let pending = 0, bits = 0
  for (const c of value) {
    if (c === '=') break
    pending = (pending << 6) | alphabet.indexOf(c)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push(pending >> bits)
      pending &= (1 << bits) - 1
    }
  }
  if (!pending && bits !== 6) return bytes
}
