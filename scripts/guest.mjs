// Public read-only test transport. No account headers, captures or redirects.
import { execFile } from 'node:child_process'

const allowed = new Set(['browse', 'next', 'search', 'music/get_queue', 'music/get_search_suggestions', 'player'])
export async function guest(call) {
  if (new URL(call.url).origin !== 'https://youtubei.googleapis.com' || !allowed.has(call.path) ||
      call.cookies || call.method !== 'POST' || Object.keys(call.headers).some(k => /cookie|authorization/i.test(k))) {
    throw new Error('Disallowed integration request')
  }
  const args = ['-q', '-sS', '--proto', '=https', '--max-time', '7', '-w', '\n%{http_code}', '-H', 'Content-Type: application/json']
  if (call.userAgent) {
    if (call.path !== 'player' || call.userAgent !== 'Coda Android') throw Error('Unexpected agent')
    args.push('--user-agent', call.userAgent)
  }
  const headers = Object.entries(call.headers).map(([k, v]) => {
    if (/[\r\n]/.test(k + v)) throw Error('Invalid header')
    return k + ': ' + v
  })
  const output = await new Promise((resolve, reject) => {
    const proc = execFile('curl', [...args, '--config', '-', call.url], { maxBuffer: 12e6 },
      (err, text) => err ? reject(new Error('Network failure')) : resolve(text))
    proc.stdin.on('error', () => {})
    const config = headers.map(value => 'header = ' + JSON.stringify(value))
    config.push('data-binary = ' + JSON.stringify(JSON.stringify(call.json)))
    proc.stdin.end(config.join('\n') + '\n')
  })
  const at = output.lastIndexOf('\n')
  const status = Number(output.slice(at + 1))
  let data
  try { data = JSON.parse(output.slice(0, at)) } catch { data = null }
  return { data, status }
}
