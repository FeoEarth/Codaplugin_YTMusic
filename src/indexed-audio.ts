// The range, audio parameters and track flags are adapted from YouTube.js
// Format.ts (MIT, Copyright (c) 2021 LuanRT). See THIRD_PARTY.md.
import type { Raw } from './tree'

function integer(value: unknown) {
  if (typeof value === 'string' && /^\d{1,16}$/.test(value)) value = Number(value)
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

// The two byte intervals in streamingData are inclusive. Malformed or
// incomplete intervals never qualify a file for a native first read.
function interval(range?: Raw) {
  const start = integer(range?.start), end = integer(range?.end)
  if (start != null && end != null && start < end) return { start, end }
}

export function indexedAAC(data: Raw) {
  const init = interval(data.initRange), index = interval(data.indexRange)
  const size = integer(data.contentLength), rate = integer(data.audioSampleRate)
  const channels = integer(data.audioChannels)
  // Keep this decision specific to a known standalone AAC-LC rendition.
  // Android's first native verification read is bytes 0..4095.
  return !!(init && index && size && init.start === 0 && index.start === init.end + 1 &&
    index.end < 4096 && index.end + 1 < size &&
    (rate === 44100 || rate === 48000) && (channels === 1 || channels === 2) &&
    !data.width && !data.height && !data.qualityLabel && !data.captionTrack && !data.spatialAudioType &&
    (data.audioQuality || data.audioBitrate) &&
    /^audio\/mp4\s*;\s*codecs\s*=\s*(?:"mp4a\.40\.2"|mp4a\.40\.2)$/i.test(data.mimeType))
}

// Signed duration is in seconds. The player and Coda use milliseconds.
export function fileDuration(value?: string) {
  if (!value || !/^\d{1,10}(?:\.\d{1,6})?$/.test(value)) return
  const ms = Math.round(Number(value) * 1000)
  if (ms > 0) return ms
}

// Android PlaybackDuration checks the requested track against both the
// descriptor and the extracted media. Never edit either duration to fit.
export function durationMatches(expected: number, actual: number) {
  const tolerance = Math.min(Math.max(2000, Math.floor(expected / 33)), Math.max(125, Math.floor(expected / 15)), 5000)
  return expected > 0 && actual > 0 && Math.abs(expected - actual) <= tolerance
}
