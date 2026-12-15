// Optional developer test. No AOSP sources, host classes or binaries shipped.
// Inputs are unmodified files from frameworks/av, tag android-16.0.0_r1.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const sections = [
  ['CallbackDataSource', 'e19dc701c75eea70158ea134e965bdb9c5dbca642cb906b1ed0c0073b82c45bd',
    'ssize_t TinyCacheSource::readAt', 'status_t TinyCacheSource::getSize'],
  ['avc_utils', '788a9263415bb5617e8cc23974093bea40687ed75193f3aa841ea8c47e35e13e',
    'bool GetMPEGAudioFrameSize(', '\n}  // namespace android'],
  ['MP3Extractor', '59ea7598bdd2cf48242ffc2cae842ff66f954caaa260ebba2b8b8d29fd6de6f6',
    'static const uint32_t kMask =', 'class MP3Source :'],
  ['MPEG4Extractor', 'd7cd94c9569ff3d42be41e9342178258671a97b439d0a61b2a4f1134e4d1fd35',
    'static bool LegacySniffMPEG4', 'static CMediaExtractor* CreateExtractor(']
]

function section([name, sha, first, next]) {
  const bytes = readFileSync(join(process.env.AOSP_SNIFF_DIR, name + '.cpp'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, 'Unexpected upstream source ' + name)
  const text = bytes.toString('utf8')
  const start = text.indexOf(first), end = text.indexOf(next, start)
  assert.ok(start >= 0 && end > start)
  return text.slice(start, end)
}

export function checkSniffers(dir, classpath, sample) {
  const binary = dir + '/sniff'
  writeFileSync(dir + '/extracted.inc', sections.map(section).join('\n'))
  execFileSync('g++', ['-std=c++17', '-O2', '-I', dir, 'scripts/android-reader/sniff.cpp', '-o', binary], { timeout: 30000 })
  const files = [sample, dir + '/progressive.m4a', dir + '/opus.webm']
  const convert = (...args) => execFileSync('ffmpeg',
    ['-nostdin', '-v', 'error', '-xerror', '-i', sample, ...args], { timeout: 20000 })
  convert('-c:a', 'copy', '-movflags', 'faststart', files[1])
  convert('-c:a', 'libopus', '-b:a', '128k', '-cues_to_front', '1', files[2])
  for (const file of files) {
    const pcm = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', file,
      '-map', '0:a:0', '-ar', '48000', '-ac', '1', '-f', 's16le', 'pipe:1'], { timeout: 20000, maxBuffer: 6500000 })
    assert.ok(Math.abs(pcm.length / 2 - 60 * 48000) < 4096 && pcm.some(x => x !== 0))
  }
  console.log('Three generated files decoded by FFmpeg. Testing only header access after AOSP format probes.')
  const result = spawnSync('java', ['-cp', classpath, 'org.feoearth.coda.SniffCheckKt', binary, ...files],
    { stdio: 'inherit', timeout: 30000 })
  if (result.error) throw result.error
  if (result.status === 2) process.exitCode = 2 // Reproduced a failure to read, never a passing playback check.
  else assert.equal(result.status, 0, 'The reader comparison did not complete')
}
