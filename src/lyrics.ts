import type { Capabilities, Lyrics } from '../sdk/coda'
import type { Client } from './client'
import { errorCode, first, label, rows } from './tree'
import { tabId, watch } from './watch'

function stamp(ms: number) {
  const two = (n: number) => String(n).padStart(2, '0')
  return '[' + two(Math.floor(ms / 60000)) + ':' + two(Math.floor(ms / 1000) % 60) +
    '.' + String(ms % 1000).padStart(3, '0') + ']'
}

export function lyrics(api: Client): NonNullable<Capabilities['lyrics@1']> {
  return {
    async getLyrics(song): Promise<Lyrics> {
      const browseId = tabId(await watch(api, song), 'LYRICS')
      if (!browseId) return {}
      // Obtain the normal response first. Respect unavailable or restricted lyrics.
      const web = await api.browse(browseId)
      const shelf = first(web.contents, 'musicDescriptionShelfRenderer')
      const plain = label(shelf?.description)
      let model = first(web.contents, 'timedLyricsModel')
      if (!plain && !model) {
        if (shelf || first(web, 'messageRenderer', 'musicMessageRenderer')) return {}
        return api.fail('invalid-response')
      }
      if (!model) {
        try {
          const mobile = await api.read('browse', { browseId }, { timed: true })
          model = first(mobile.contents, 'timedLyricsModel')
        } catch (e) {
          if (errorCode(e) === 'cancelled') throw e
          api.coda.log.debug('YouTube Music: plain lyrics only')
        }
      }
      const lines = rows(model?.lyricsData?.timedLyricsData)
      const cues = lines.map(row => ({ ms: Number(row.cueRange?.startTimeMilliseconds),
        line: typeof row.lyricLine === 'string' ? row.lyricLine.trim().replace(/[\r\n]+/g, ' ') : '' }))
      if (cues.length && cues.every((x, i) => Number.isSafeInteger(x.ms) && x.ms >= 0 &&
          (!i || x.ms >= cues[i - 1].ms))) {
        return { lrc: cues.map(x => stamp(x.ms) + x.line).join('\n') }
      }
      const text = plain || cues.map(x => x.line).join('\n').trim()
      return text ? { lrc: text } : {}
    }
  }
}
