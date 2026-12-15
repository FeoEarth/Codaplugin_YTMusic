import type { Quality } from '../sdk/coda'
import { audioTags } from './audio-tags'
import { indexedAAC } from './indexed-audio'
import { type Raw, positive, rows, str } from './tree'

export function metric(value: unknown) {
  if (typeof value === 'number' || typeof value === 'string' && /^\d{1,16}$/.test(value)) return positive(value)
}

function quality(f: Raw, bitrate?: number): Quality | undefined {
  if (f.audioQuality === 'AUDIO_QUALITY_HIGH') return 'exhigh'
  if (f.audioQuality === 'AUDIO_QUALITY_MEDIUM') return 'higher'
  if (f.audioQuality === 'AUDIO_QUALITY_LOW') return 'standard'
  if (bitrate) return bitrate >= 200000 ? 'exhigh' : bitrate >= 96000 ? 'higher' : 'standard'
}

const aac = /^mp4a\.40\.(?:2|5|29)$/
const video = /^(?:avc[13]|av01|vp0?9|hvc1|hev1)(?:\.[a-z\d]+)*$/

export function knownContainer(itag?: number) {
  if (!itag) return
  if ([139, 140, 141, 599].includes(itag)) return 'audio/mp4'
  if ([249, 250, 251, 600].includes(itag)) return 'audio/webm'
  if ([18, 22, 37, 38].includes(itag)) return 'video/mp4'
}

export function container(mime: string) {
  return ['audio/x-m4a', 'audio/m4a'].includes(mime) ? 'audio/mp4' : mime
}

function codec(f: Raw, muxed: boolean, inspect: boolean) {
  const [mime, ...params] = str(f.mimeType).toLowerCase().split(';').map(x => x.trim())
  const type = container(mime)
  const codecs = params.filter(x => /^codecs\b/.test(x))
  if (codecs.length > 1) return
  const value = codecs[0]?.match(/^codecs\s*=\s*(?:"([^"]+)"|'([^']+)'|([\w., -]+))$/)
  const declared = (value?.[1] || value?.[2] || value?.[3] || '').replace(/\s/g, '')
  const extra = str(f.codecs).toLowerCase().replace(/\s/g, '')
  if (codecs.length && (!declared || extra && extra !== declared)) return
  const names = (declared || extra).split(',')
  if (muxed) {
    // A video container alone does not establish that there is an AAC track.
    if (type === 'video/mp4' && names.length === 2 && names.some(n => video.test(n)) &&
        names.some(n => aac.test(n))) return 'AAC'
    return
  }
  if (f.width || f.height || f.qualityLabel) return
  if (declared || extra) {
    if (names.length !== 1) return
    if ((type === 'audio/mp4' || inspect) && aac.test(names[0])) return 'AAC'
    if (type === 'audio/webm' && names[0] === 'opus') return 'Opus'
    return
  }
  // Only infer a missing codec for known, matching audio container + itag pairs.
  const known = knownContainer(metric(f.itag))
  if (type === 'application/mp4' && known === 'audio/mp4') return 'AAC'
  if (type !== known) return
  if (type === 'audio/mp4') return 'AAC'
  if (type === 'audio/webm') return 'Opus'
}

// If a processing flag is malformed, keep it out of the clean native path.
function enhanced(flag: unknown, tag?: string) {
  return flag != null && flag !== false || tag != null && tag !== '0'
}

function format(raw: Raw, kind: 'adaptive' | 'audio' | 'mp4' | 'muxed') {
  const muxed = kind === 'muxed', inspect = muxed || kind === 'mp4'
  const track = raw.audioTrack, tags = audioTags(raw)
  const original = tags?.get('acont') === 'original'
  const variant = tags?.get('acont') || 'original'
  const defaultTrack = track?.audioIsDefault === true || track?.audioIsDefault === 'true'
  const notDefault = track?.audioIsDefault === false || track?.audioIsDefault === 'false'
  const malformed = track != null && (typeof track !== 'object' || Array.isArray(track) ||
    track.id != null && typeof track.id !== 'string' ||
    track.audioIsDefault != null && !defaultTrack && !notDefault)
  return { raw, muxed, inspect, codec: codec(raw, muxed, inspect), itag: metric(raw.itag), trackId: str(track?.id),
    original, variant, defaultTrack, language: tags?.get('lang'), indexed: kind === 'adaptive' && indexedAAC(raw),
    drc: enhanced(raw.isDrc, tags?.get('drc')), voiceBoost: enhanced(raw.isVb, tags?.get('vb')),
    alternate: !tags || malformed || variant !== 'original' || !original && notDefault }
}

export type Format = ReturnType<typeof format>

// Prefer the original recording, even when a localized dub is the UI default.
// Once selected, keep the same language, content kind and track across tiers.
export function primaryTrack(files: Format[]) {
  const selectable = files.filter(f => !f.alternate)
  return selectable.find(f => f.original && f.defaultTrack) ?? selectable.find(f => f.original) ??
    selectable.find(f => f.defaultTrack) ?? selectable[0]
}

export function sameTrack(f: Format, primary?: Format) {
  return !f.alternate && !!primary && f.trackId === primary.trackId &&
    f.language === primary.language && f.variant === primary.variant
}

export function formats(media?: Raw) {
  const adaptive = rows(media?.adaptiveFormats ?? media?.adaptive_formats), regular = rows(media?.formats)
  const all = [...adaptive, ...regular]
  const audio: Format[] = [], mp4: Format[] = [], muxed: Format[] = []
  let manifests = 0
  for (const [i, raw] of all.entries()) {
    if (raw.isAd === true || raw.isAdFormat === true) continue
    const adaptiveFile = i < adaptive.length
    const mime = str(raw.mimeType ?? raw.mime_type) || knownContainer(metric(raw.itag)) || ''
    const type = container(mime.split(';')[0].trim().toLowerCase())
    const f = mime === raw.mimeType ? raw : { ...raw, mimeType: mime }
    if (/^(?:audio|application)\/(?:[\w.-]*mpegurl|dash\+xml)$/.test(type)) {
      manifests++
    } else if (type.startsWith('audio/')) {
      audio.push(format(f, adaptiveFile ? 'adaptive' : 'audio'))
    } else if (type === 'application/mp4' || type === 'video/mp4') {
      // Only a track-table inspection can promote these to standalone AAC.
      const entry = format(f, 'mp4')
      if (entry.codec) mp4.push(entry)
      else if (!adaptiveFile && type === 'video/mp4') {
        const mixed = format(f, 'muxed')
        if (mixed.codec) muxed.push(mixed)
      }
    }
  }
  return { audio, mp4, muxed, adaptive, regular, all, manifests }
}

export function metrics({ raw, inspect }: Format, file?: { size?: number, durationMs?: number }) {
  const size = metric(raw.contentLength) ?? file?.size
  const durationMs = metric(raw.approxDurationMs) ?? file?.durationMs
  // The file size, bitrate and averageBitrate include the video in a progressive
  // file. Only use an explicit audio bitrate in bps or the service's audio tier.
  const audioRate = metric(raw.audioBitrate)
  const fileRate = metric(raw.averageBitrate) ?? metric(raw.bitrate)
  const valid = audioRate && audioRate >= 8000 && audioRate <= 1024000 && (!fileRate || audioRate < fileRate)
  const reported = inspect ? (valid ? audioRate : undefined) : fileRate ?? (valid ? audioRate : undefined)
  const bitrate = reported ?? (!inspect && size && durationMs ? positive(Math.round(size / durationMs * 8000)) : undefined)
  return { size, durationMs, bitrate, estimated: !!bitrate && !reported, tier: quality(raw, bitrate) }
}
