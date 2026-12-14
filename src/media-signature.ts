// The observed build and its wire format are a pair. Neither a newer
// Music frontend nor the shape of a payload identifies this decoder.
export const supportedPlayer = { id: '6a2b8527', signatureTimestamp: 20796 } as const

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

// The service already signed the media. Its base64url value carries a
// five-byte key identifier followed by a DER sequence of two integers.
// Check framing and canonical encoding. The CDN authenticates the signature.
function framed(value: string) {
  if (!/^[\w-]{96,103}={0,2}$/.test(value) || value.length % 4) return false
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
  if (pending || bytes[5] !== 0x30 || bytes[6] !== bytes.length - 7) return false
  let at = 7
  for (let n = 0; n < 2; n++) {
    const length = bytes[at + 1]
    if (bytes[at] !== 2 || length < 30 || length > 33 || at + 2 + length > bytes.length) return false
    at += 2
    // Positive, minimally encoded integers with at most 32 significant bytes.
    if (bytes[at] >= 128 || (bytes[at] === 0 ? bytes[at + 1] < 128 : length > 32)) return false
    at += length
  }
  return at === bytes.length
}

// A fixed permutation of the service's own bytes for the supported player.
// Unknown inputs stay restricted. This neither generates a signature nor
// modifies any other part of the service-issued URL.
export function mediaSignature(wire: string, signatureTimestamp?: number): string | undefined {
  if (signatureTimestamp !== supportedPlayer.signatureTimestamp) return
  if (![101, 105, 109].includes(wire.length) || !/^[\w=-]+$/.test(wire)) return
  const chars = wire.split('')
  function swap(a: number, b: number) {
    const saved = chars[a]
    chars[a] = chars[b]
    chars[b] = saved
  }
  swap(0, 22)
  chars.reverse()
  swap(0, 34)
  swap(2, 13)
  const value = chars.slice(2, -3).join('')
  if (framed(value)) return value
}
