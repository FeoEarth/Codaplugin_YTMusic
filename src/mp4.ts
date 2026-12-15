type Box = { type: string, start: number, end: number }
type Layout = 'audio' | 'muxed' | 'more' | 'invalid'
const limit = 128 * 1024
const protectedBoxes = new Set(['pssh', 'sinf', 'schi', 'schm', 'tenc', 'senc', 'saiz', 'saio',
  'enca', 'encv', 'drms', 'drmi', 'ipro', 'uuid'])

function one(boxes: Box[], type: string) {
  const found = boxes.filter(box => box.type === type)
  if (found.length === 1) return found[0]
}

// An mp4a entry can also describe non-AAC audio. Follow the length-delimited
// ES, DecoderConfig and DecoderSpecificInfo descriptors, never scan for tags.
function aac(bytes: Uint8Array, esds: Box) {
  let at = esds.start + 4, end = esds.end
  function descriptor(tag: number, minimum: number) {
    if (at >= end || bytes[at++] !== tag) return false
    let size = 0
    for (let n = 0; n < 4 && at < end; n++) {
      const part = bytes[at++]
      size = size * 128 + (part & 127)
      if (part < 128) {
        if (size < minimum || size > end - at) return false
        end = at + size
        return true
      }
    }
    return false
  }
  if (!descriptor(3, 3) || bytes[at + 2] & 0xe0) return false // No dependent or external stream.
  at += 3
  if (!descriptor(4, 13) || bytes[at] !== 0x40 || bytes[at + 1] >> 2 !== 5) return false
  at += 13
  return descriptor(5, 2) && [2, 5, 29].includes(bytes[at] >> 3)
}

// Check only the initialization metadata. A valid prefix cannot establish
// that the rest of the file is readable or that a native decoder will play it.
export function inspectMP4(bytes: Uint8Array): Layout {
  const length = bytes.length
  if (length < 8 || length > limit) return 'invalid'
  const view = new DataView(bytes.buffer, bytes.byteOffset, length)
  const word = (at: number) => view.getUint32(at)
  const name = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3])
  let budget = 512
  function header(at: number, end: number): Box | undefined {
    if (at + 8 > end || --budget < 0) return
    const type = name(at + 4)
    let size = word(at), start = at + 8
    if (size === 1) {
      if (at + 16 > end || word(at + 8)) return
      size = word(at + 12)
      start += 8
    }
    if (at + size < start || protectedBoxes.has(type)) return
    if ((type === 'sgpd' || type === 'sbgp') && (start + 8 > Math.min(at + size, end) || name(start + 4) === 'seig')) return
    return { type, start, end: at + size }
  }
  function children(parent?: Box, skip = 0) {
    const boxes: Box[] = []
    if (!parent) return boxes
    for (let at = parent.start + skip; at < parent.end;) {
      const box = header(at, parent.end)
      if (!box || box.end > parent.end) return []
      boxes.push(box)
      at = box.end
    }
    return boxes
  }
  function singleEntry(box?: Box) {
    if (!box || box.end - box.start < 8 || word(box.start) !== 0 || word(box.start + 4) !== 1) return
    const entries = children(box, 8)
    if (entries.length === 1) return entries[0]
  }
  function track(box: Box) {
    const trackBoxes = children(box)
    const media = children(one(trackBoxes, 'mdia'))
    const handler = one(media, 'hdlr')
    if (!one(trackBoxes, 'tkhd') || !one(media, 'mdhd') || !handler ||
        handler.end - handler.start < 24 || word(handler.start)) return
    const type = name(handler.start + 8)
    const info = children(one(media, 'minf'))
    const ref = singleEntry(one(children(one(info, 'dinf')), 'dref'))
    if (!ref || ref.type !== 'url ' || ref.end - ref.start !== 4 || word(ref.start) !== 1) return
    const entry = singleEntry(one(children(one(info, 'stbl')), 'stsd'))
    if (!entry || entry.end - entry.start < 28 || view.getUint16(entry.start + 6) !== 1) return
    if (type === 'soun' && entry.type === 'mp4a' && !view.getUint16(entry.start + 8)) {
      const esds = one(children(entry, 28), 'esds')
      if (esds && aac(bytes, esds)) return type
    }
    if (type === 'vide' && /^(avc[13]|av01|vp09|hvc1|hev1|mp4v)$/.test(entry.type) &&
        children(entry, 78).length) return type
  }

  let layout: 'audio' | 'muxed' | undefined
  const pending = (): Layout => layout ?? (length < limit ? 'more' : 'invalid')
  for (let at = 0; at < length;) {
    if (at + 8 > length || word(at) === 1 && at + 16 > length) return pending()
    const box = header(at, length)
    if (!box || (at === 0) !== (box.type === 'ftyp') || layout && box.type === 'moov') return 'invalid'
    if (!['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'sidx', 'moof', 'mfra', 'prft'].includes(box.type)) return 'invalid'
    if (box.end > length) return layout || box.end <= limit ? pending() : 'invalid'
    if (box.type === 'ftyp') {
      if (box.end - box.start < 8 || (box.end - box.start) % 4 ||
          !/^(isom|iso[2-9]|mp4[12]|M4A |M4V |dash|avc1)$/.test(name(box.start))) return 'invalid'
    } else if (box.type === 'moov') {
      const boxes = children(box)
      const types = boxes.filter(child => child.type === 'trak').map(track)
      if (!one(boxes, 'mvhd') || types.includes(undefined) || types.filter(t => t === 'soun').length !== 1 ||
          types.length > 2) return 'invalid'
      layout = types.includes('vide') ? 'muxed' : 'audio'
    } else if (box.type === 'moof') {
      const fragments = children(box).filter(child => child.type === 'traf')
      if (!layout || !fragments.length || fragments.some(fragment => !children(fragment).length)) return 'invalid'
    }
    at = box.end
  }
  return pending()
}
