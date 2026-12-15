// Native calls are test doubles. The JS host preload and plugin are unmodified.
const android = setup.device.platform === 'android'
const ios = setup.device.platform === 'ios'
const iosReads = []
const androidReads = []
const nativeSize = android ? '1500000' : '1000000'
const importing = testVariant === 'import'
let dispatch, registration
let id = 0
const callbacks = new Map()
const turn = (op, args) => android ? dispatch('test', op, JSON.stringify(args)) :
  globalThis['__coda_' + (op === 'reply' ? 'settle' : op) + '__'](...args)
const pendingCall = (op, args) => new Promise((resolve, reject) => {
  callbacks.set(++id, { resolve, reject })
  turn(op, [id, ...args])
})
let clock = Date.now()
Date.now = () => (clock += 120)
function done(n, ok, value) {
  const cb = callbacks.get(n)
  callbacks.delete(n)
  if (ok) cb.resolve(JSON.parse(value))
  else cb.reject(value)
}
function syncBridge(name, args) {
  switch (name) {
    case 'sources.register': registration = args[1].capabilities; return
    case 'settle': return done(...args)
    case 'hash': return args[0] === 'sha256' ? 'challenge' : 'mock'
    case 'hex.encode': return args[0] === 'test-nonce' ? 'b'.repeat(64) : args[0] === 'challenge' ? 'a'.repeat(64) : 'mock'
    case 'random': return 'test-nonce'
    case 'base64.encode': return args[0] === 'challenge' ? 'x'.repeat(43) : typeof args[0] === 'string' ? args[0] : 'test-nonce'
    case 'text.decode': return android ? encoded() : args[0]
    case 'timer':
      if (args[1] < 1000) Promise.resolve().then(() => turn('timer', [args[0]]))
      return
    case 'ui.toast': lastToast = args[0]; return
    case 'clearTimer': case 'log': return
    default: throw new Error('Unhandled sync ' + name)
  }
}
let denyWeb = false, lastToast = '', challenge = false, prompts = 0
let missingList = false, blockedPlayer = false, finiteVideo = false, opened = 0
let renewals = 0, nativeLoads = 0
let response, partialLogin = false, noHandle = false, selected = false, dropSearch = false, searchSent
const encoded = () => typeof response === 'string' ? response : JSON.stringify(response)
function asyncBridge(name, key, args) {
  let result
  if (importing && name === 'files.pick') result = 'test-handle'
  else if (importing && name === 'files.read') {
    response = fixture.cookies.slice(1)
    result = android ? 'e30=' : encoded()
  } else if (!importing && name === 'ui.webSession') {
    if (challenge) {
      if (!android || args[0].url !== 'https://music.youtube.com/watch?v=abcdefghij0' ||
          !args[0].finish.button || args[0].cookies) throw Error('invalid verification')
      prompts++
      result = { url: 'https://music.youtube.com', cookies: [] }
    } else result = fixture.web(setup.device.platform, args[0])
    if (partialLogin) result.cookies = result.cookies.slice(-1)
  }
  else if (name === 'ui.openExternal') {
    opened++
    result = null
  }
  else if (name === 'net.fetch') {
    const init = args[0]
    const body = init.url.startsWith('https://oauth2.googleapis.com/') ?
      Object.fromEntries(args[1].split('&').map(p => p.split('=').map(decodeURIComponent))) : JSON.parse(args[1] || '{}')
    if (ios && init.url.includes('.googlevideo.com/')) {
      if (init.cookies || init.userAgent || init.redirect !== 'manual' || init.headers.Accept !== '*/*' ||
          init.headers['Accept-Encoding'] !== 'identity' || init.headers['Icy-MetaData'] !== '1' ||
          Object.keys(init.headers).length !== 4) throw Error('iOS media isolation')
    }
    if (ios && init.url.startsWith('https://native.googlevideo.com/')) {
      iosReads.push(init.headers.Range)
      const body = new Uint8Array(4096)
      if (init.headers.Range === 'bytes=0-4095') body.set([0,0,0,24,102,116,121,112,105,115,111,109])
      const headers = { 'content-range': init.headers.Range.replace('=', ' ') + '/1000000' }
      Promise.resolve().then(() => turn('reply', [key, true, { status: 206, headers, body }]))
      return
    }
    if (init.url.startsWith('https://native.googlevideo.com/')) {
      const window = init.headers.Range === 'bytes=888832-1150975'
      if (!android || init.cookies || init.redirect !== 'manual' || !window && init.headers.Range !== 'bytes=262144-266239' ||
          Object.keys(init.headers).length !== 1 || init.userAgent !== 'Coda Android') throw Error('native range')
      androidReads.push(init.headers.Range)
      const headers = { 'content-range': init.headers.Range.replace('=', ' ') + '/' + nativeSize }
      Promise.resolve().then(() => turn('reply', [key, true, { status: 206, headers, body: 'A'.repeat(window ? 349526 : 5462) + '==' }]))
      return
    }
    if (/^https:\/\/(test|edge)\.googlevideo\.com\/videoplayback\?/.test(init.url)) {
      if (init.url.startsWith('https://test.') && (init.url.includes('id=sample1') || init.url.includes('id=test&'))) {
        if (init.cookies || init.redirect !== 'manual' || init.headers.Range !== 'bytes=0-4095' ||
            Object.keys(init.headers).length !== (ios ? 4 : 1)) throw Error('redirect isolation')
        const headers = { location: init.url.replace('https://test.', 'https://edge.') + '&redirect_counter=1' }
        Promise.resolve().then(() => turn('reply', [key, true, { status: 302, headers, body: '' }]))
        return
      }
      if (init.url.includes('id=sample')) {
        if (init.cookies || init.redirect !== 'manual' || init.headers.Range !== 'bytes=0-4095' ||
            Object.keys(init.headers).length !== (ios ? 4 : 1)) throw Error('MP4 isolation')
        const sample = mediaSamples[init.url.includes('id=sample2') ? 1 : 0]
        const headers = { 'content-range': 'bytes 0-' + (sample.bytes.length - 1) + '/' + sample.size }
        const body = android ? sample.base64 : new Uint8Array(sample.bytes)
        Promise.resolve().then(() => turn('reply', [key, true, { status: 206, headers, body }]))
        return
      }
      if (!android || init.cookies || init.redirect !== 'manual' || init.userAgent !== 'Coda Android' ||
          init.headers.Range !== 'bytes=0-4095' || Object.keys(init.headers).length !== 1) throw Error('media isolation')
      if (init.url.endsWith('&sig=renew1')) {
        Promise.resolve().then(() => turn('reply', [key, true, { status: 410, headers: {}, body: '' }]))
        return
      }
      const prefix = { status: 206, headers: { 'content-range': 'bytes 0-4095/50000' },
        body: 'AAAAGGZ0eXBpc29t' + 'A'.repeat(5446) + '==' }
      Promise.resolve().then(() => turn('reply', [key, true, prefix]))
      return
    }
    if (dropSearch && body.query === 'cancel-probe') {
      dropSearch = false
      searchSent()
      return // the native request will never call this invocation back
    }
    if (challenge && !prompts && init.url.includes('/player?')) {
      response = { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' } }
    } else if (finiteVideo && init.url.includes('/player?') && body.videoId === 'e1234567890') {
      nativeLoads++
      const url = 'https://native.googlevideo.com/videoplayback?id=sample&expire=4102444800&mime=audio%2Fmp4' +
        '&itag=140&sparams=id,itag,expire,mime,clen,dur,lmt&clen=' + nativeSize + '&dur=60.000&lmt=1780000000000000&c=WEB_REMIX&n=abcdefghijklmnopqr'
      response = { playabilityStatus: { status: 'OK' }, videoDetails: { videoId: body.videoId, lengthSeconds: '60' },
        streamingData: { adaptiveFormats: [{
          signatureCipher: 'url=' + encodeURIComponent(url) + '&sp=sig&s=' + encodeURIComponent(sampleEnvelope.wire),
          mimeType: 'audio/mp4; codecs="mp4a.40.2"', itag: 140, contentLength: nativeSize, approxDurationMs: '60000',
          initRange: { start: '0', end: '722' }, indexRange: { start: '723', end: '1102' }, lastModified: '1780000000000000',
          audioSampleRate: '44100', audioChannels: 2, audioQuality: 'AUDIO_QUALITY_MEDIUM', bitrate: 128000
        }] } }
    } else if (finiteVideo && init.url.includes('/player?') && /^d123456789[12]$/.test(body.videoId)) {
      const muxed = body.videoId.endsWith('2')
      const itag = muxed ? 18 : 140, mime = muxed ? 'video/mp4' : 'application/mp4'
      const url = 'https://test.googlevideo.com/videoplayback?id=sample' + (muxed ? '2' : '1') +
        '&expire=4102444800&mime=' + encodeURIComponent(mime) + '&itag=' + itag + '&sparams=id,itag,expire,mime&sig=sample'
      response = { playabilityStatus: { status: 'OK', audioOnlyPlayability: { audioOnlyPlayabilityRenderer: {
        audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED'
      } } }, videoDetails: { videoId: body.videoId }, streamingData: { formats: [
        { url, itag, mimeType: mime + '; codecs="' + (muxed ? 'avc1, ' : '') + 'mp4a.40.2"',
          audioQuality: 'AUDIO_QUALITY_MEDIUM', bitrate: 2100000 }
      ] } }
    } else if (finiteVideo && init.url.includes('/player?') && body.videoId === 'c1234567890') {
      const base = 'https://test.googlevideo.com/videoplayback?expire=4102444800&mime=audio%2Fmp4&itag=140&xtags='
      response = {
        playabilityStatus: { status: 'OK' },
        videoDetails: { videoId: body.videoId, musicVideoType: 'MUSIC_VIDEO_TYPE_UGC', lengthSeconds: '180' },
        streamingData: { expiresInSeconds: '3600', adaptiveFormats: [
          { mimeType: 'audio/mp4', itag: 140, bitrate: 160000, audioTrack: { id: 'dub', audioIsDefault: true },
            url: base + 'lang%3Dfr%3Aacont%3Ddubbed&sig=dub' },
          { mimeType: 'audio/mp4', itag: 140, bitrate: 128000, audioTrack: { id: 'original', audioIsDefault: false },
            url: base + 'lang%3Den%3Aacont%3Doriginal&sig=renew' + (++renewals) }
        ] }
      }
    } else if (finiteVideo && init.url.includes('/player?')) {
      const url = 'https://test.googlevideo.com/videoplayback?mime=audio%2Fmp4&expire=' + (Math.floor(Date.now()/1000) + 3600)
      const bound = url + '&itag=140&id=test&sparams=id%2Cexpire%2Citag%2Cmime&c=WEB_REMIX&n=abcdefghijklmnopqr'
      const signatureCipher = body.videoId === 'b1234567890'
        ? 'url=' + encodeURIComponent(bound) + '&s=' + encodeURIComponent(sampleEnvelope.wire) + '&sp=sig'
        : 'url=' + encodeURIComponent(url) + '&sig=ready&sp=sig'
      response = {
        videoDetails: { videoId: body.videoId, lengthSeconds: '180' },
        playabilityStatus: { status: 'OK', liveStreamability: { liveStreamabilityRenderer: { pollDelayMs: 1000 } } },
        streamingData: { adaptiveFormats: [{ mimeType: 'audio/mp4', itag: 140, bitrate: 128000,
          signatureCipher }] }
      }
      if (body.videoId === 'b1234567890') {
        response.playabilityStatus.audioOnlyPlayability = { audioOnlyPlayabilityRenderer: {
          audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED'
        } }
        Object.assign(response, previewSlots)
      }
    } else if (blockedPlayer && init.url.includes('/player?')) {
      response = { playabilityStatus: { status: 'OK' }, adSlots: [{}], streamingData: { adaptiveFormats: [
        { mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128000, signatureCipher: 's=sensitive-signature&url=' + encodeURIComponent('https://test.googlevideo.com/videoplayback?id=test') }
      ] } }
    } else if (noHandle && body.browseId === 'FEmusic_liked_albums') {
      response = { responseContext: { mainAppWebResponseContext: { loggedOut: false } },
        contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { selected: true, content: {
          sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [
            { messageRenderer: { text: { simpleText: 'No albums' } } }
          ] } }] }
        } } }] } } }
    } else if (noHandle && body.browseId === 'FEmusic_library_corpus_artists') {
      response = { contents: { musicShelfRenderer: { contents: [{ musicResponsiveListItemRenderer: {
        flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { simpleText: 'Example' } } }],
        navigationEndpoint: { browseEndpoint: { browseId: 'UCexample', browseEndpointContextSupportedConfigs: {
          browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_USER_CHANNEL' }
        } } }
      } }] } } }
    } else if (noHandle && init.url.includes('/account/account_menu')) {
      response = { actions: [{ openPopupAction: { popup: { multiPageMenuRenderer: { header: {
        activeAccountHeaderRenderer: { accountName: { simpleText: 'Example' } }
      } } } } }] }
    } else if (noHandle && init.url.includes('/account/accounts_list')) {
      if (!init.url.startsWith('https://www.youtube.com/') || body.context.client.clientName !== 'WEB' ||
          init.headers['X-YouTube-Client-Name'] !== '1') throw Error('switcher request')
      if (denyWeb) {
        Promise.resolve().then(() => turn('reply', [key, false, {
          code: 'permission-denied', message: 'sensitive-origin', details: { status: 403 }
        }]))
        return
      }
      response = missingList ? { responseContext: { mainAppWebResponseContext: { loggedOut: false } },
        selectText: { simpleText: 'sensitive-name' } } : { onResponseReceivedActions: [{ updateChannelSwitcherPageAction: { page: { channelSwitcherPageRenderer: { contents: [
        { accountItemRenderer: { accountName: { simpleText: 'Example' }, isSelected: selected, serviceEndpoint: {
          selectActiveIdentityEndpoint: { supportedTokens: [{ datasyncIdToken: { datasyncIdToken: '||demo-identity' } }] }
        } } }
      ] } } } }] }
    } else response = fixture.network(init.url, init, body)
    result = { status: 200, headers: {}, body: android ? 'e30=' : encoded() }
  } else throw new Error('Unhandled async ' + name)
  Promise.resolve().then(() => turn('reply', [key, true, result]))
}
if (android) globalThis.__coda_host__ = {
  call(secret, name, json, key) {
    const args = JSON.parse(json)
    if (key) { asyncBridge(name, key, args[1]); return '{}' }
    return JSON.stringify({ value: syncBridge(name, args) })
  }
}
else globalThis.__coda_native__ = { setup, sync: syncBridge, async: asyncBridge, settle: done }
// HOST PRELOAD
if (android) dispatch = globalThis.__coda_setup__('test', setup)
// HOST PRELOAD
pendingCall('activate', []).then(() => scenario((cap, name, args) =>
  pendingCall('invoke', [setup.pluginID, cap, name, android ? args : JSON.stringify(args)]), registration, setup.device.platform))
  .then(async result => {
    const invoke = (cap, name, args) =>
      pendingCall('invoke', [setup.pluginID, cap, name, android ? args : JSON.stringify(args)])
    if (!importing) {
      partialLogin = true
      let observed
      try { await invoke('auth@1', 'webLogin', []) } catch (error) { observed = error }
      if (observed?.code !== 'missing-cookie' || observed?.details?.code !== 635 ||
          JSON.stringify(observed?.details).includes('test-sid')) throw Error('lost exportable diagnostic')
      partialLogin = false
      noHandle = true
      denyWeb = true
      observed = null
      lastToast = ''
      try { await invoke('auth@1', 'webLogin', []) } catch (error) { observed = error }
      if (observed?.code !== 'permission-denied' || observed.details?.code !== 744 ||
          observed.details?.status !== undefined || JSON.stringify(observed).includes('sensitive-origin') ||
          (android && !lastToast.startsWith('744 · www.youtube.com'))) throw Error('lost permission recovery')
      denyWeb = false
      missingList = true
      observed = null
      try { await invoke('auth@1', 'webLogin', []) } catch (error) { observed = error }
      if (observed?.details?.code !== 875 || observed.details.structure?.selectText !== 1 ||
          observed.details.structure?.rows !== 0 || JSON.stringify(observed).includes('sensitive-name')) {
        throw Error('lost response structure')
      }
      missingList = false
      observed = null
      try { await invoke('auth@1', 'webLogin', []) } catch (error) { observed = error }
      if (observed?.code !== 'invalid-profile' || observed?.details?.code !== 737 ||
          JSON.stringify(observed?.details).includes('demo-identity')) throw Error('lost channel diagnostic')
      selected = true
      const verified = await invoke('auth@1', 'webLogin', [])
      if (!/^ytm-[a-f0-9]{64}$/.test(verified.credentials.userid)) throw Error('selected identity unavailable')
      const profile = await invoke('auth@1', 'getProfile', [verified.credentials])
      if (profile.userId !== verified.credentials.userid) throw Error('profile mismatch')
      await invoke('auth@1', 'restoreSession', [verified.credentials])
      if (await invoke('auth@1', 'validate', [verified.credentials]) !== 'valid') throw Error('session not restored')
      const playlists = await invoke('library@1', 'getUserPlaylists', [])
      if (!playlists.some(list => list.id === 'PLone')) throw Error('private library unavailable')
      if ((await invoke('library@1', 'getUserAlbums', [])).length !== 0) throw Error('empty album library')
      if ((await invoke('library@1', 'getFollowedArtists', []))[0]?.id !== 'UCexample') throw Error('subscription')
      await invoke('auth@1', 'logout', [])
      noHandle = false
    }
    blockedPlayer = true
    const track = { id: 'abcdefghijk' }
    const choices = await invoke('playback.audio@1', 'qualityOptions', [track])
    if (choices.length !== 1 || !choices[0].restriction?.startsWith('[922] ')) throw Error('audio restriction')
    let playbackError
    try { await invoke('playback.audio@1', 'getAudioSource', [track, 'higher']) } catch (e) { playbackError = e }
    if (playbackError?.code !== 'no-stream' || playbackError.details?.issue !== 922 ||
        playbackError.details?.code !== (android && setup.pluginVersion.includes('-rc.') ? -636 : 922) ||
        playbackError.details.structure?.cipher !== 1 || JSON.stringify(playbackError).includes('sensitive-signature')) {
      throw Error('lost playback diagnostic')
    }
    if (/ytopen|https?:/i.test(choices[0].restriction + lastToast)) throw Error('external hint')
    const suggested = await invoke('search@1', 'suggestions', ['ytopen', 5])
    const catalog = await invoke('search@1', 'searchSongs', ['ytopen123456', 2, 0])
    if (suggested[0] !== 'Test' || !catalog?.items?.length || opened) throw Error('search intercepted')
    blockedPlayer = false
    finiteVideo = true
    const native = await invoke('playback.audio@1', 'getAudioSource', [{ id: 'e1234567890', durationMs: 60000 }, 'higher'])
    if (native.format !== 'm4a' || native.durationMs !== 60000 || native.size !== Number(nativeSize) ||
        !native.url.startsWith('https://native.') || !native.url.includes('&n=f6FCi5s67ARMHK&sig=')) throw Error('native AAC')
    if (native.boundedRanges !== (android ? true : undefined)) throw Error('unexpected Android transport')
    await invoke('playback.audio@1', 'getAudioSource', [{ id: 'e1234567890', durationMs: 60000, refreshAudio: true }, 'higher'])
    if (nativeLoads !== (android ? 2 : 1)) throw Error('host refresh scope')
    if (android && androidReads.join(',') !== 'bytes=262144-266239,bytes=888832-1150975,bytes=262144-266239,bytes=888832-1150975')
      throw Error('Android continuation and refresh')
    if (ios && iosReads.join(',') !== 'bytes=0-4095,bytes=262144-266239') throw Error('iOS header, seek or reuse')
    const single = await invoke('playback.audio@1', 'getAudioSource', [{ id: 'd1234567891' }, 'higher'])
    if (!single.url.startsWith('https://edge.') || !single.url.endsWith('&redirect_counter=1') ||
        single.format !== 'm4a' || single.bitrate || single.size !== mediaSamples[0].size) throw Error('MP4 track')
    let mixed
    try { await invoke('playback.audio@1', 'getAudioSource', [{ id: 'd1234567892' }, 'higher']) } catch (e) { mixed = e }
    if (mixed?.details?.issue !== 941 || !mixed.details.structure.videoTrack) throw Error('unsafe muxed handoff')
    const resolved = await invoke('playback.audio@1', 'getAudioSource', [{ id: '12345678901' }, 'higher'])
    if (resolved.format !== 'm4a' || !resolved.url.endsWith('&sig=ready')) throw Error('signed VOD')
    if (android && !importing) {
      challenge = true
      const fresh = await invoke('playback.audio@1', 'getAudioSource', [{ id: 'abcdefghij0' }, 'higher'])
      if (prompts !== 1 || fresh.format !== 'm4a') throw Error('verification handoff')
      challenge = false
    }
    const decoded = await invoke('playback.audio@1', 'getAudioSource', [{ id: 'b1234567890' }, 'higher'])
    if (android && !decoded.url.startsWith('https://edge.') || !decoded.url.includes('&n=f6FCi5s67ARMHK&sig=' + encodeURIComponent(sampleEnvelope.signature) + '&cver=')) {
      throw Error('media envelope and n')
    }
    const renewed = await invoke('playback.audio@1', 'getAudioSource', [{ id: 'c1234567890' }, 'higher'])
    const expected = android ? 2 : 1
    if (renewals !== expected || renewed.bitrate !== 128000 || !renewed.url.endsWith('&sig=renew' + expected) ||
        renewed.trackId || renewed.language || renewed.expires) throw Error('original track identity or renewal')
    finiteVideo = false
    if (android) {
      const sent = new Promise(resolve => { searchSent = resolve })
      const search = () => invoke('search@1', 'searchSongs', ['cancel-probe', 4, 0])
      dropSearch = true
      const victim = id + 1
      search()
      await sent
      turn('cancel', [victim])
      callbacks.delete(victim)
      const next = await search()
      if (next?.items?.length !== 1) throw Error('search after cancellation')
    }
    if (opened) throw Error('unexpected external player')
    turn('deactivate', [])
    print(result + (android ? ', cancel recovery' : '') + (importing ? '' : ', error details + channel structure + permission recovery') + ', playback restrictions, original audio, native AAC, CDN redirect, MP4 track inspection' + (android ? ', same-track renewal' : ''))
  })
  .catch(e => print('FAIL', e.code, e.message, e.stack))
