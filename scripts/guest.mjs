// Public read-only test transport. No account headers, captures or redirects.
import { execFile } from 'node:child_process'

const allowed = new Set(['browse', 'next', 'search', 'music/get_queue', 'music/get_search_suggestions', 'player'])
const headersAllowed = new Set(['Origin', 'X-YouTube-Client-Name', 'X-YouTube-Client-Version', 'X-Goog-Visitor-Id'])
export async function guest(call) {
  const base = 'https://youtubei.googleapis.com/youtubei/v1/' + call.path + '?prettyPrint=false'
  if (!allowed.has(call.path) || !call.url.startsWith(base) ||
      !/^(?:&ctoken=([\w%=+./-]+)&continuation=\1)?$/.test(call.url.slice(base.length)) ||
      call.cookies !== false || call.redirect !== 'error' || call.method !== 'POST' ||
      Object.keys(call.headers).some(k => !headersAllowed.has(k))) {
    throw new Error('Disallowed integration request')
  }
  const args = ['-q', '-s', '--globoff', '--proto', '=https', '--max-time', '7', '-w', '\n%{http_code}', '-H', 'Content-Type: application/json']
  if (call.userAgent) {
    if (call.path !== 'player' || call.userAgent !== 'Coda Android') throw Error('Unexpected agent')
    args.push('--user-agent', call.userAgent)
  }
  const headers = Object.entries(call.headers).map(([k, v]) => {
    if (/[\r\n]/.test(k + v)) throw Error('Invalid header')
    return k + ': ' + v
  })
  const output = await new Promise((resolve, reject) => {
    const proc = execFile('curl', [...args, '--config', '-'], { maxBuffer: 12e6, timeout: 7500 },
      (err, text) => err ? reject(new Error('Network failure')) : resolve(text))
    proc.stdin.on('error', () => {})
    const config = headers.map(value => 'header = ' + JSON.stringify(value))
    config.push('url = ' + JSON.stringify(call.url))
    config.push('data-binary = ' + JSON.stringify(JSON.stringify(call.json)))
    proc.stdin.end(config.join('\n') + '\n')
  })
  const at = output.lastIndexOf('\n')
  const status = Number(output.slice(at + 1))
  let data
  try { data = JSON.parse(output.slice(0, at)) } catch { data = null }
  return { data, status }
}
