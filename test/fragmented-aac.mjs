// Synthetic fixture only. Use the real box boundaries of the generated
// test file for both the FFmpeg seek test and the Kotlin reader replay.
import assert from 'node:assert/strict'

export function fragmentedAAC(bytes, sampleRate, channels) {
  let indexRange
  for (let pos = 0; pos < bytes.length;) {
    const size = bytes.readUInt32BE(pos)
    assert.ok(size >= 8 && pos + size <= bytes.length)
    if (bytes.toString('ascii', pos + 4, pos + 8) === 'sidx') {
      assert.ok(!indexRange && pos > 0 && pos + size <= 4096)
      indexRange = { start: String(pos), end: String(pos + size - 1) }
    }
    pos += size
  }
  assert.ok(indexRange)
  const size = String(bytes.length)
  return { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', audioSampleRate: sampleRate,
    audioChannels: channels, audioQuality: 'AUDIO_QUALITY_MEDIUM', bitrate: 128000, contentLength: size,
    approxDurationMs: '60000', lastModified: '1780000000000000', indexRange, initRange: { start: '0', end: String(indexRange.start - 1) },
    url: 'https://test.googlevideo.com/videoplayback?id=test&itag=140&mime=audio%2Fmp4&expire=4102444800&clen=' +
      size + '&dur=60.000&lmt=1780000000000000&sparams=id,expire,itag,mime,clen,dur,lmt&sig=test&c=WEB_REMIX' }
}
