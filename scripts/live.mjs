// Public read-only integration checks. Do not print content, cookies, URLs or tokens.
import { sourceFormat } from './playback-proof.mjs'
import { guest } from './guest.mjs'
import { host, reply } from '../test/host.mjs'

// Independently verify that any active slots have complete video/control
// pairs, and check the returned URL against the requested player's own formats.
function paired(player, id) {
  const slots = (player?.adSlots || []).map(s => s?.adSlotRenderer)
  const layout = s => s?.fulfillmentContent?.fulfilledLayout || s?.fulfilledLayout
  const time = v => typeof v === 'string' && /^(0|[1-9]\d{0,15})$/.test(v) ? Number(v) : v
  const clips = slots.map(s => {
    const media = layout(s)?.playerBytesAdLayoutRenderer
    const clip = media?.renderingContent?.instreamVideoAdRenderer ?? media?.instreamVideoAdRenderer
    if (clip) return { ...clip, layoutId: clip.layoutId ?? media.adLayoutMetadata?.layoutId }
  }).filter(Boolean)
  return clips.length * 2 === slots.length && clips.length > 0 && new Set(clips.map(c => c.layoutId)).size === clips.length &&
    clips.every(c => c.externalVideoId && c.externalVideoId !== id && c.layoutId && c.isSkippable !== false &&
      Number.isSafeInteger(time(c.skipOffsetMilliseconds)) && c.skipOffsetMilliseconds >= 0 &&
      slots.filter(s => {
        const ui = layout(s)?.inPlayerAdLayoutRenderer?.renderingContent?.instreamAdPlayerOverlayRenderer
        const skip = ui?.skipOrPreviewRenderer?.skipAdRenderer
        return s?.adSlotMetadata?.triggeringSourceLayoutId === c.layoutId &&
          skip?.skippableRenderer && time(skip.skipOffsetMilliseconds) === time(c.skipOffsetMilliseconds)
      }).length === 1)
}

async function network(call) {
  const { data, status } = await guest(call)
  if (call.path === 'player') {
    if (!['WEB_REMIX', 'WEB'].includes(call.json.context?.client?.clientName) || call.json.isAudioOnly !== true) {
      throw Error('Unexpected playback context')
    }
    const media = data?.streamingData
    const formats = [...(media?.adaptiveFormats || []), ...(media?.formats || [])].filter(f => f?.mimeType?.startsWith('audio/'))
    const audioOnly = data?.playabilityStatus?.audioOnlyPlayability?.audioOnlyPlayabilityRenderer
    console.log('  player', status, 'OK', data?.playabilityStatus?.status === 'OK',
      'audio-only allowed', audioOnly?.audioOnlyAvailability === 'FEATURE_AVAILABILITY_ALLOWED', 'audio', formats.length,
      'direct', formats.filter(x => x.url && !x.signatureCipher && !x.signature_cipher && !x.cipher).length,
      'cipher', formats.filter(x => x.signatureCipher || x.signature_cipher || x.cipher).length, 'ad slots', data?.adSlots?.length || 0,
      'player ads', data?.playerAds?.length || 0, 'ad placements', data?.adPlacements?.length || 0,
      'license', !!(media?.licenseInfos?.length || media?.drmParams), 'SABR', !!media?.serverAbrStreamingUrl)
    const id = call.json.videoId
    players.set(id, data)
    const ads = data?.adSlots?.length || data?.adPlacements?.some(a => a?.adPlacementRenderer?.renderer?.adBreakServiceRenderer)
    if (data?.videoDetails?.videoId !== id || data?.adBreaks?.length || ads && (!audioOnly || !paired(data, id)) ||
        media?.drmParams || media?.licenseInfos?.length ||
        audioOnly && audioOnly.audioOnlyAvailability !== 'FEATURE_AVAILABILITY_ALLOWED' ||
        data?.playabilityStatus?.status !== 'OK') restricted.add(id)
  }
  return reply(data, status)
}

const restricted = new Set(), players = new Map()
const app = host(network, { lang: process.env.YTM_LANG || 'en' })
const p = app.caps
let failures = 0
async function check(name, run, restricted = []) {
  try {
    const n = await run()
    if (!n) throw Object.assign(new Error(), { code: 'empty' })
    console.log('PASS', name, n)
  } catch (e) {
    if (restricted.includes(e.code)) console.log('LIMITED', name, e.code, Number.isInteger(e.details?.code) ? e.details.code : '-')
    else { console.log('FAIL', name, e.code || 'unexpected'); failures++ }
  }
}
const search = p['search@1'], catalog = p['catalog@1'], reco = p['recommendations@1']
const explore = p['explore@1'], browse = p['coda.browse@1'], charts = p['coda.charts@1']
const song = { id: 'kJQP7kiw5Fk' }
const artist = { id: 'UCmeFxYk5BSbJGWN9OgTAIhw' }
const album = { id: 'MPREb_VWAFFpPfk7M' }
const playlist = { id: 'PLKgg8iPh1FxxLY5Hzqm8ZpQTrFyFY4-L4' }
for (const kind of ['Songs', 'Playlists', 'Albums', 'Artists']) {
  await check('search' + kind, async () => (await search['search' + kind]('Mozart', 5, 0)).items.length)
}
await check('platform matching metadata', async () => {
  const { items } = await search.searchSongs('Mozart', 10, 0)
  const tagged = items.filter(s => s.title && s.artists?.length && s.durationMs > 0)
  console.log('  matching candidates', items.length, 'with credits and duration', tagged.length)
  return tagged.length
})
await check('public video search', async () => {
  const { items } = await search.searchSongs('video: Mozart', 5, 0)
  console.log('  video credits', items.filter(x => x.artists?.length).length,
    'durations', items.filter(x => x.durationMs > 0).length)
  return items.every(x => x.title && x.data?.shareUrl === 'https://music.youtube.com/watch?v=' + x.id) && items.length
})
await check('video share link', async () => {
  const page = await search.searchSongs('https://music.youtube.com/watch?v=' + song.id, 1, 0)
  return page.items.length === 1 && page.items[0].id === song.id
})
await check('video continuation', async () => (await search.searchSongs('video: Mozart', 4, 20)).items.length)
await check('song continuation', async () => (await search.searchSongs('Mozart', 4, 20)).items.length)
await check('suggestions', async () => (await search.suggestions('Mozart', 8)).length)
await check('getSongs', async () => (await p['songs@1'].getSongs([song, { id: 'C2nh6j1O3ho' }])).length)
await check('album tracks', async () => (await catalog.getAlbumDetail(album)).songs.length)
await check('artist detail', async () => (await catalog.getArtistDetail(artist)).songs.length)
await check('artist tracks', async () => (await catalog.getArtistTracks(artist, 10, 0)).items.length)
await check('artist albums', async () => (await catalog.getArtistAlbums(artist, 5, 0)).items.length)
await check('similar artists', async () => (await catalog.getSimilarArtists({ id: 'UCk91oFc2hY2CdHirU93baLg' })).length, ['empty'])
await check('playlist', async () => (await catalog.getPlaylistDetail(playlist)).songs.length)
await check('charts', async () => (await charts.getToplists()).length)
await check('chart preview', async () => (await charts.getToplistPreview((await charts.getToplists())[0])).length)
await check('top artists', async () => (await browse.getTopArtists(10)).length)
await check('new albums', async () => (await browse.getNewAlbums(10, 0)).length)
await check('categories', async () => (await explore.getShelves()).length)
await check('category playlists', async () => (await explore.getSectionItems((await explore.getShelves())[0].id, 0, 6)).items.length)
await check('category by name', async () => (await browse.getCategoryPlaylists((await explore.getShelves())[0].title, 'hot', 6, 0)).items.length)
await check('initial Android shelf', async () => (await explore.getSectionItems('推荐歌单', 0, 6)).items.length)
await check('home + concurrent recommendations', async () => {
  const before = app.calls.length
  const [home, songs, lists] = await Promise.all([
    p['coda.home@1'].getHomeFeed(), reco.getRecommendedSongs(), reco.getRecommendedCollections(6)
  ])
  console.log('  additional home requests', app.calls.length - before)
  return songs.length && lists.length && home.playlists.length
})
await check('recommended tracks', async () => (await reco.getRecommendedSongs()).length)
await check('recommended playlists', async () => (await reco.getRecommendedCollections(6)).length)
await check('personal radio', async () => (await reco.getPersonalFm()).length)
await check('radio', async () => (await reco.getIntelligenceList(song, null)).length)
await check('similar tracks', async () => (await catalog.getSimilarSongs(song, 10)).length)
await check('lyrics', async () => {
  const { lrc } = await p['lyrics@1'].getLyrics(song)
  return lrc && (/^\[\d+:/.test(lrc) ? 'timed' : 'plain')
})
for (const [sort, offset] of [['hot', 0], ['hot', 20], ['latest', 0]]) {
  await check('comments ' + sort + ' ' + offset, async () =>
    (await p['coda.comments@1'].getComments(song, sort, offset, 5)).comments.length)
}
const audio = p['playback.audio@1']
const blocked = ['no-stream', 'membership-required', 'region-blocked', 'auth-required', 'verification-required', 'refused']
for (const track of [{ id: 'C2nh6j1O3ho' }, song]) {
  let permitted
  await check('quality metadata', async () => {
    const options = await audio.qualityOptions(track)
    if (options.some(x => !x.title || x.url || x.restriction && !/^\[9\d\d\] /.test(x.restriction))) return false
    permitted = options.filter(x => !x.restriction)
    if (restricted.has(track.id) && permitted.length) return false
    console.log('  tiers', options.length, 'restricted', options.length - permitted.length)
    return options.length
  }, blocked)
  // Inspect only the descriptor. An actual playback test needs a native media engine.
  await check('audio descriptor', async () => {
    const source = await audio.getAudioSource(track, 'higher')
    if (restricted.has(track.id) || !permitted?.some(x => x.quality === source.quality)) return false
    return sourceFormat(players.get(track.id), track.id, source.url) && source.format
  }, blocked)
}
console.log('Requests', app.calls.length, 'failures', failures)
app.dispose()
process.exitCode = failures ? 1 : 0
