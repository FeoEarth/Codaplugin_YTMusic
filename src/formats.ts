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
  if ([139, 140, 141].includes(itag)) return 'audio/mp4'
  if ([249, 250, 251].includes(itag)) return 'audio/webm'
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
  const value = codecs[0]?.match(/^codecs\s*=\s*(?:"([^"]+)"|([\w.]+))$/)
  const names = (value?.[1] || value?.[2] || '').split(',').map(x => x.trim())
  if (muxed) {
    // A video container alone does not establish that there is an AAC track.
    if (type === 'video/mp4' && names.length === 2 && names.some(n => video.test(n)) &&
        names.some(n => aac.test(n))) return 'AAC'
    return
  }
  if (f.width || f.height || f.qualityLabel) return
  if (codecs.length) {
    if (names.length !== 1) return
    if ((type === 'audio/mp4' || inspect) && aac.test(names[0])) return 'AAC'
    if (type === 'audio/webm' && names[0] === 'opus') return 'Opus'
    return
  }
  // Only infer a missing codec for known, matching audio container + itag pairs.
  if (type !== knownContainer(metric(f.itag))) return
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
  const adaptive = rows(media?.adaptiveFormats), regular = rows(media?.formats)
  const all = [...adaptive, ...regular]
  const manifest = (f: Raw) => /^(?:audio|application)\/(?:[\w.-]*mpegurl|dash\+xml)(?:;|$)/i.test(str(f.mimeType))
  const manifests = all.filter(manifest).length
  const audio = all.flatMap((f, i) => /^audio\//i.test(str(f.mimeType)) && !manifest(f)
    ? [format(f, i < adaptive.length ? 'adaptive' : 'audio')] : [])
  // A generic MP4 or a video MIME with a single AAC declaration is a
  // hypothesis. Only an actual audio-only initialization can confirm it.
  const mp4 = all.filter(f => /^(?:application|video)\/mp4\b/i.test(str(f.mimeType)))
    .map(f => format(f, 'mp4')).filter(f => f.codec === 'AAC')
  // Muxed files are progressive formats. Never promote video-only DASH entries.
  const muxed = regular.filter(f => /^video\/mp4\b/i.test(str(f.mimeType)))
    .map(f => format(f, 'muxed')).filter(f => f.codec)
  return { audio, mp4, muxed, adaptive, regular, all, manifests }
}

export function metrics({ raw, inspect }: Format) {
  const size = metric(raw.contentLength), durationMs = metric(raw.approxDurationMs)
  // The file size, bitrate and averageBitrate include the video in a progressive
  // file. Only use an explicit audio bitrate in bps or the service's audio tier.
  const audioRate = metric(raw.audioBitrate)
  const fileRate = metric(raw.averageBitrate) ?? metric(raw.bitrate)
  const valid = audioRate && audioRate >= 8000 && audioRate <= 1024000 && (!fileRate || audioRate < fileRate)
  const reported = inspect ? (valid ? audioRate : undefined) : fileRate
  const bitrate = reported ?? (!inspect && size && durationMs ? positive(Math.round(size / durationMs * 8000)) : undefined)
  return { size, durationMs, bitrate, estimated: !!bitrate && !reported, tier: quality(raw, bitrate) }
}
