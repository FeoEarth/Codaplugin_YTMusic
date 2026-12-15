import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

// Generated in memory, never a service response or playback evidence.
export function fixture(...tracks) {
  const result = spawnSync('ffmpeg', ['-nostdin', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=750:duration=0.25',
    '-f', 'lavfi', '-i', 'testsrc2=s=64x48:r=2:d=0.25',
    ...tracks.flatMap(track => ['-map', track === 'audio' ? '0:a' : '1:v']),
    '-c:a', 'aac', '-c:v', 'mpeg4', '-threads', '1',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'], { timeout: 10000 })
  assert.equal(result.status, 0, 'FFmpeg fixture generation failed')
  return result.stdout
}
