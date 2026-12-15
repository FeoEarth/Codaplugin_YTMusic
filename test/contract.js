// Shared test scenario for Node, JavaScriptCore and QuickJS. Only fixtures below
// exercise writes and account changes. Nothing in test/ ships in the plugin.
(function () {
  const song = { id: 'abc123DE_-4', title: 'Test', artists: 'A' }
  const other = 'abcdefghijk'
  const playlist = { id: 'PLone', title: 'Set', isOwned: true }
  const artist = { id: 'UCone', name: 'A' }
  const album = { id: 'MPREone', title: 'Record' }
  const txt = text => ({ runs: [{ text }] })
  const link = (text, browseId) => ({ text, navigationEndpoint: { browseEndpoint: { browseId } } })
  const card = (text, id) => ({ musicTwoRowItemRenderer: {
    title: txt(text), navigationEndpoint: { browseEndpoint: { browseId: id } },
    menu: { playlistEditorEndpoint: { playlistId: 'PLone' } }
  } })
  const track = (id = song.id) => ({ playlistPanelVideoRenderer: {
    title: txt('Test'), videoId: id, lengthText: txt('3:10'), playlistSetVideoId: 'SET-' + id,
    longBylineText: { runs: [link('A', artist.id), link('Record', album.id)] }
  } })
  const group = [card('A', artist.id), card('Other', 'UCtwo'), card('Record', album.id), card('Set', 'VLPLone')]
  const header = { title: txt('Header'), buttons: [{ watchPlaylistEndpoint: { playlistId: 'OLAK5one' } }] }
  const list = { contents: { musicEditablePlaylistDetailHeaderRenderer: { musicResponsiveHeaderRenderer: header },
    musicPlaylistShelfRenderer: { contents: [track()] } } }
  const mixed = { contents: { sectionListRenderer: { contents: [
    { musicShelfRenderer: { contents: [track()] } }, { musicCarouselShelfRenderer: { contents: group } }
  ] } } }
  const tab = (kind, browseId) => ({ tabRenderer: { endpoint: { browseEndpoint: {
    browseId, browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_TRACK_' + kind } }
  } } } })
  const feed = { contents: { tabs: [
    { tabRenderer: { content: { playlistPanelRenderer: { contents: [track(), track(other)] } } } },
    tab('LYRICS', 'lyrics'), tab('RELATED', 'related'),
    { tabRenderer: { content: { sectionListRenderer: { targetId: song.id, continuations: [
      { reloadContinuationData: { continuation: 'comments' } }
    ] } } } }
  ] } }
  const commentPage = {
    onResponseReceivedEndpoints: [{ reloadContinuationItemsCommand: { continuationItems: [
      { commentsHeaderRenderer: { countText: txt('1'), sortMenu: { subMenuItems: [{},
        { continuation: { reloadContinuationData: { continuation: 'newest' } } }] } } },
      { commentThreadRenderer: { commentViewModel: { commentViewModel: { commentId: 'Ug1' } } } }
    ] } }],
    frameworkUpdates: { commentEntityPayload: { properties: { commentId: 'Ug1', content: { content: 'OK' },
      publishedTime: '3 minutes ago' }, author: { displayName: 'Reader' }, toolbar: { likeCountNotliked: '2K' } } }
  }
  const creds = { api: 'test-api', sid: 'test-sid', userid: '@one' }
  const cookies = [
    { name: '__Secure-3PAPISID', value: 'ignored', domain: '.google.com' },
    { name: '__Secure-3PAPISID', value: creds.api, domain: '.youtube.com' },
    { name: '__Secure-3PSID', value: creds.sid, domain: '.youtube.com' }
  ]
  let reports = 0, edits = 0, revoked = 0, direct = false
  const scope = 'https://www.googleapis.com/auth/youtube'
  function web(platform, options) {
    direct = true
    assert(!options.userAgent && !options.cookies && !options.finish.urlPrefix, 'unexpected web login options')
    if (platform === 'android') {
      assert(options.url === 'https://music.youtube.com/' && !options.finish.button, 'initial cookie origin')
      assert(options.finish.cookie.includes('__Secure-3PAPISID') && options.finish.cookie.includes('__Secure-3PSID'), 'host allowlist')
      return { url: 'https://music.youtube.com', cookies: cookies.slice(1) }
    }
    assert(options.url === 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fwww.youtube.com%2F', 'service login')
    assert(options.finish.button && !options.finish.cookie, 'wait for the YouTube page')
    return { url: platform === 'ios' ? 'https://m.youtube.com/' : 'https://www.youtube.com/', cookies }
  }
  function assert(ok, message) { if (!ok) throw new Error(message) }
  function network(url, options, body) {
    assert(options.cookies === false && options.redirect === 'error', 'unsafe request')
    const path = url.split('?')[0].split('/youtubei/v1/')[1]
    if (url === 'https://music.youtube.com/') {
      assert(options.method === 'GET' && options.headers.Cookie.endsWith('=test-sid') &&
        !options.headers.Authorization, 'context must only use scoped cookies')
      return '<script>ytcfg.set({"SESSION_INDEX":"2","VISITOR_DATA":"test-visitor"});</script>'
    }
    if (url.startsWith('https://s.youtube.com/api/stats/playback?')) {
      assert(!options.headers.Cookie && !options.headers.Authorization, 'tracking credentials')
      reports++
      return {}
    }
    if (url.startsWith('https://oauth2.googleapis.com/')) {
      assert(!options.headers?.Authorization && !options.headers?.Cookie, 'token endpoint headers')
      if (url.endsWith('/revoke')) { revoked++; return {} }
      assert(url.endsWith('/token') && body.client_secret === 'test-secret', 'token endpoint')
      if (body.grant_type === 'refresh_token') {
        assert(body.refresh_token === 'test-renew', 'refresh body')
        return { access_token: 'test-new', token_type: 'Bearer', expires_in: 3600 }
      }
      throw new Error('unexpected OAuth exchange')
    }
    if (options.headers.Authorization?.startsWith('Bearer ')) {
      assert(url.startsWith('https://music.youtube.com/') && !options.headers.Cookie &&
        options.headers['X-Goog-Request-Time'] && !options.headers['X-Goog-AuthUser'], 'bearer isolation')
    } else if (url.startsWith('https://music.youtube.com/')) {
      assert(options.headers.Cookie.endsWith('=test-sid') && options.headers.Authorization.startsWith('SAPISIDHASH '), 'missing session')
    } else assert(!options.headers.Cookie && !options.headers.Authorization, 'guest credentials')
    if (path === 'account/account_menu' && direct && options.headers.Cookie && options.headers['X-Goog-AuthUser'] === '2') {
      assert(options.headers['X-Goog-Visitor-Id'] === 'test-visitor' && body.context.client.visitorData === 'test-visitor', 'visitor mismatch')
    }
    if (path === 'account/account_menu') return { activeAccountHeaderRenderer: {
      channelHandle: txt(creds.userid), accountName: txt('One')
    }, responseContext: { mainAppWebResponseContext: { isPremium: true } } }
    if (path === 'search') return { contents: { musicShelfRenderer: { contents: [track(), ...group] } } }
    if (path === 'music/get_queue') return { queueDatas: [track()] }
    if (path === 'music/get_search_suggestions') return { contents: [{ searchSuggestionRenderer: { suggestion: txt('Test') } }] }
    if (path === 'next') return body.continuation ? commentPage : feed
    if (path === 'player') assert(body.isAudioOnly === true && body.context.client.clientName === 'WEB_REMIX', 'audio request')
    if (path === 'player') return {
      videoDetails: { videoId: body.videoId },
      playabilityStatus: { status: 'OK', audioOnlyPlayability: { audioOnlyPlayabilityRenderer: {
        audioOnlyAvailability: 'FEATURE_AVAILABILITY_ALLOWED'
      } } },
      streamingData: { adaptiveFormats: [{ url: 'https://test.googlevideo.com/videoplayback?local=only',
        mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128000 }] },
      playbackTracking: { videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback?test=1' } }
    }
    if (path === 'browse') {
      const id = body.browseId
      if (id === 'lyrics') return body.context.client.clientName === 'ANDROID_MUSIC'
        ? { contents: { timedLyricsModel: { lyricsData: { timedLyricsData: [
          { lyricLine: 'Test', cueRange: { startTimeMilliseconds: '2300' } }
        ] } } } }
        : { contents: { musicDescriptionShelfRenderer: { description: txt('Test') } } }
      if (id === 'related') return { contents: [track(other)] }
      if (id === 'FEmusic_moods_and_genres') return { contents: [{ musicNavigationButtonRenderer: {
        buttonText: txt('Chill'), clickCommand: { browseEndpoint: { browseId: 'FEmusic_fixture_category', params: 'one' } }
      } }] }
      if (id === 'VLLM' || id === 'VLPLone' || id === album.id) return list
      if (id === 'FEmusic_history' || id === 'FEmusic_home' || id === artist.id) return mixed
      if (['FEmusic_liked_playlists', 'FEmusic_liked_albums', 'FEmusic_library_corpus_artists',
        'FEmusic_fixture_category', 'FEmusic_charts', 'FEmusic_new_releases_albums'].includes(id)) {
        return { contents: { gridRenderer: { items: group } }, responseContext: { mainAppWebResponseContext: { loggedOut: false } } }
      }
    }
    assert(options.headers.Authorization, 'guest write')
    if (path === 'playlist/create') {
      assert(body.privacyStatus === 'PRIVATE', 'privacy')
      return { playlistId: playlist.id }
    }
    if (path === 'browse/edit_playlist') {
      const action = body.actions[0]
      if (action.action === 'ACTION_REMOVE_VIDEO') assert(action.setVideoId === 'SET-' + song.id, 'setVideoId')
      edits++
    } else if (path === 'like/like' || path === 'like/removelike') {
      assert([song.id, playlist.id, 'OLAK5one'].includes(body.target.videoId || body.target.playlistId), 'rating id')
    } else if (path.startsWith('subscription/')) assert(body.channelIds[0] === artist.id, 'artist id')
    else assert(path === 'playlist/delete', 'unhandled request ' + path)
    return { status: 'STATUS_SUCCEEDED' }
  }
  globalThis.fixture = { network, cookies, web }
  globalThis.scenario = async function (invoke, registered, platform) {
    const seen = new Set()
    async function call(cap, method, ...args) {
      const key = cap + '@1'
      const result = await invoke(key, method, args)
      seen.add(key + '.' + method)
      return result
    }
    const auth = (method, ...args) => call('auth', method, ...args)
    const login = await auth('webLogin')
    assert(login.credentials.api === creds.api && login.credentials.userid === creds.userid, 'auth scope')
    await auth('cancelLogin')
    assert(await auth('refreshSession', creds) == null, 'cookie refresh')
    await auth('revoke', creds)
    assert(login.credentials.kind === 'cookie', 'cookie login')
    if (direct) {
      assert(login.credentials.visitor === 'test-visitor' && login.credentials.authUser === '2', 'session context')
    }
    await auth('restoreSession', login.credentials)
    assert((await auth('getProfile', login.credentials)).nickname === 'One', 'profile')
    assert((await auth('getMembership', creds)).isMember === true, 'membership')
    assert(await auth('validate', creds) === 'valid', 'validate')
    for (const kind of ['Songs', 'Albums', 'Artists', 'Playlists']) {
      assert((await call('search', 'search' + kind, 'Test', 1, 0)).items.length === 1, kind)
    }
    assert((await call('search', 'suggestions', 'te', 5))[0] === 'Test', 'suggestions')
    assert((await call('songs', 'getSongs', [song]))[0].durationMs === 190000, 'duration')
    assert((await call('playback.audio', 'qualityOptions', song))[0].quality === 'higher', 'tiers')
    assert((await call('playback.audio', 'getAudioSource', song, 'hires')).quality === 'higher', 'actual tier')
    await call('reports', 'reportPlayback', { type: 'start', song })
    await call('reports', 'reportPlayback', { type: 'start', song })
    assert(reports === 1, 'duplicate playback')
    assert((await call('lyrics', 'getLyrics', song)).lrc === '[00:02.300]Test', 'timed lyric')
    const cat = (m, ...a) => call('catalog', m, ...a)
    assert((await cat('getPlaylistDetail', playlist)).isOwned, 'owned playlist')
    assert((await cat('getAlbumDetail', album)).songs.length === 1, 'album')
    assert((await cat('getArtistDetail', artist)).songs.length === 1, 'artist')
    assert((await cat('getArtistTracks', artist, 4, 0)).items.length, 'tracks')
    assert((await cat('getArtistAlbums', artist, 4, 0)).items.length, 'albums')
    assert((await cat('getSimilarArtists', artist))[0].id === 'UCtwo', 'similar artists')
    assert((await cat('getSimilarSongs', song, 4))[0].id === other, 'similar songs')
    for (const method of ['getUserPlaylists', 'getUserAlbums', 'getLikedSongs', 'getFollowedArtists', 'getRecentSongs']) {
      assert((await call('library', method, 5)).length > 0, method)
    }
    for (const method of ['getRecommendedCollections', 'getRecommendedSongs', 'getPersonalFm', 'getIntelligenceList']) {
      assert((await call('recommendations', method, method === 'getIntelligenceList' ? song : 3)).length > 0, method)
    }
    assert((await call('coda.home', 'getHomeFeed', true)).trending.length, 'home')
    assert((await call('explore', 'getShelves'))[0].title === 'Chill', 'shelves')
    assert((await call('explore', 'getSectionItems', 'one', 0, 5)).items.length, 'category')
    const chart = (await call('coda.charts', 'getToplists'))[0]
    assert(chart.type === 'chart' && (await call('coda.charts', 'getToplistPreview', chart)).length, 'charts')
    assert((await call('coda.browse', 'getNewAlbums', 3, 0)).length, 'releases')
    assert((await call('coda.browse', 'getTopArtists', 3)).length, 'top artists')
    assert((await call('coda.browse', 'getCategoryPlaylists', 'Chill', 'hot', 3, 0)).items.length, 'browse')
    assert((await call('coda.comments', 'getComments', song, 'latest', 0, 5)).comments[0].likedCount === 2000, 'comments')
    const edit = (m, ...a) => call('mutations', m, ...a)
    assert((await edit('createPlaylist', 'Test', true)).id === playlist.id, 'create')
    assert(await edit('renamePlaylist', playlist, 'New') === 'New', 'rename')
    for (const state of [true, false]) {
      await edit('likeSong', song, state)
      await edit('subscribeAlbum', album, state)
      await edit('followArtist', artist, state)
      await edit('subscribePlaylist', playlist, state)
      await edit('updatePlaylistTracks', playlist, [song], state)
    }
    assert(edits === 3, 'edits')
    await edit('deletePlaylist', playlist)
    await auth('logout')
    let denied = false
    try { await edit('likeSong', song, true) } catch (e) { denied = e.code === 'auth-required' }
    assert(denied, 'logout')
    if (platform === 'macos') {
      // A previously saved 1.1.0 grant can still be renewed after upgrading.
      const oauth = { kind: 'oauth', scope, userid: creds.userid, clientId: '100-test.apps.googleusercontent.com',
        clientSecret: 'test-secret', access: 'test-access', refresh: 'test-renew', expiresAt: String(Date.now()) }
      await auth('restoreSession', oauth)
      const fresh = (await auth('refreshSession', oauth)).credentials
      assert(fresh.access === 'test-new' && fresh.refresh === 'test-renew', 'renewed')
      await auth('restoreSession', fresh)
      assert((await auth('getMembership', fresh)).isMember, 'oauth membership')
      assert((await call('library', 'getUserPlaylists')).length, 'oauth library')
      assert((await call('library', 'getLikedSongs')).length, 'oauth liked')
      assert((await call('recommendations', 'getRecommendedSongs', 3)).length, 'oauth home')
      assert((await cat('getPlaylistDetail', playlist)).isOwned, 'oauth playlist')
      await edit('likeSong', song, true)
      await edit('renamePlaylist', playlist, 'New')
      await auth('revoke', fresh)
      assert(revoked === 1, 'revoke')
      await auth('logout')
    }
    for (const [id, cap] of Object.entries(registered)) {
      for (const member of cap.members) assert(seen.has(id + '.' + member), 'untested ' + id + '.' + member)
    }
    return 'PASS ' + Object.keys(registered).length + ' capabilities, ' + seen.size + ' methods'
  }
})()
