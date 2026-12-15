// Player 6a2b8527, STS 20796. The input length determines both the
// starting character (read backwards, wrapping once) and the output order.
// These finite layouts are checked against the independent QuackJS reader.
// No player code, session identifiers, tokens or script engine are needed.
const layouts: Record<number, [number, number[]]> = {
  17: [12, [2, 3, 0, 16, 15, 12, 11, 10, 9, 8, 5, 4, 1]],
  18: [11, [5, 4, 3, 2, 0, 16, 15, 14, 12, 11, 10, 8, 7, 6]],
  19: [10, [1, 0, 18, 17, 16, 14, 13, 12, 11, 10, 9, 4, 5, 6, 2]],
  20: [7, [14, 13, 12, 11, 10, 9, 8, 15, 6, 3, 0, 19, 18, 17, 16, 7]]
}
const digitsFirst = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_'
const lettersFirst = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

// Each pass subtracts a rolling offset in its own 64-character alphabet.
function decode(text: string, alphabet: string, offsets: number[]) {
  let result = ''
  for (let i = 0; i < text.length; i++) {
    const j = i % offsets.length
    const rank = (alphabet.indexOf(text[i]) + 64 - offsets[j]) % 64
    offsets[j] = rank
    result += alphabet[rank]
  }
  return result
}

// Only called after checking the owner, player version, signature coverage
// and uniqueness of the query keys. Never reserialize a signed query.
export function normalizeMediaN(url: string, cache?: Map<string, string>) {
  const start = url.indexOf('?') + 1
  const query = url.slice(start)
  const match = /(?:^|&)n=([\w-]{17,20})(?=&|$)/.exec(query)
  if (!match) return url
  const input = match[1]
  const end = start + match.index + match[0].length
  const cached = cache?.get(input)
  if (cached) return url.slice(0, end - input.length) + cached + url.slice(end)
  const [first, order] = layouts[input.length]
  const rotated = input.slice(first + 1) + input.slice(0, first + 1)
  const a = decode(rotated.split('').reverse().join(''), digitsFirst, [31, 22, 32, 63])
  const b = decode(a, lettersFirst, [48, 46, 13, 30, 49, 3])
  const value = order.map(i => b[i]).join('')
  cache?.set(input, value)
  return url.slice(0, end - input.length) + value + url.slice(end)
}
