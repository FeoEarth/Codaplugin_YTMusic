# Third-party notices

This independent plugin is distributed under AGPL-3.0-or-later. The SDK declaration in `sdk/coda.d.ts` is an unmodified copy from [Wow-CaiCai/Coda](https://github.com/Wow-CaiCai/Coda/tree/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK) by the Coda contributors, AGPL-3.0-or-later. SHA-256 is `e3d6f99096381d57af2e6767c75d23265165ccacba126be380bd1e178caf087e`. See LICENSE. The SDK credits Folium 2 source modules in [folia-major](https://github.com/chthollyphile/folia-major).

The plugin was written in TypeScript after studying the following projects. No host, third-party player, media samples or third-party runtime library is bundled.

- [YouTube.js](https://github.com/LuanRT/YouTube.js/tree/0868d70cb47d48029cdffa6bc3e2b314c8601676), MIT. Music tabs and navigation, comments, WEB account switcher, Music audio-only request context, per-video WatchEndpoint player parameters, FormatXTags and player response formats and authentication strategies. The standalone TypeScript adapter uses the inclusive range and audio metadata model from `Format.ts` and a per-response transformation cache inspired by `Player.ts`. See the MIT notice below.
- [ytmusicapi](https://github.com/sigma67/ytmusicapi/tree/28e00ddc0fffb69d65656d18af35845d656b3096), MIT. Request parameters, pagination, playlist edits, lyric fields, account menu, authorization headers, library tabs, subscriptions and Music player response fields.
- [Metrolist](https://github.com/MetrolistGroup/Metrolist/tree/aba5397d16c38490d9b292a365abc58398d7ac26), GPL-3.0. Account selection and parsing, session management, separate Music and WEB account requests, cookie selection and playback failure handling.
- [Metrolist 14.1.0](https://github.com/MetrolistGroup/Metrolist/tree/411fe605776ef01889297f6ee71e9d78ec2620c0), GPL-3.0. PlaybackResource, DefaultStreamResolver, HttpRangeInputStream, SabrInputStream and ExoPlaybackPlayer were reviewed for per-track identity, separate video properties, authorization context, cache expiry and random access.
- [InnerTubeX 0.14.0](https://github.com/MetrolistGroup/innertubex/tree/8d6cfd71e7342a3b6741a382d9fc6edf92a1fdde), GPL-3.0. Reference for the Music client bootstrap, audio track tags, content protection indicators, progressive format selection and lifetime bounds.
- [yt-dlp/ejs 0.9.0](https://github.com/yt-dlp/ejs/tree/0.9.0), Unlicense. Optional offline differential test only. The upstream wheel includes Meriyah (ISC) and astring (MIT). Neither the wheel nor the public player script is redistributed or executed by the plugin.
- [yt-dlp](https://github.com/yt-dlp/yt-dlp/tree/66f1f42f88c01399e4e80b415210c89b40ecd2a3), Unlicense for the reviewed main project code. Reference for format identity, handling partial recordings and validating HTTP byte ranges. No extraction program, third-party component or binary included.
- [Metrolist playback and library reference](https://github.com/MetrolistGroup/Metrolist/tree/585c28bf6beb9a6933e3f53ebd94a63e1ff69dd7/shared/src/commonMain/kotlin/com/metrolist/shared), GPL-3.0. Stream selection, resource expiry, SABR delivery, live streams and source failure categories. Library pagination was checked at [cd348ce](https://github.com/MetrolistGroup/Metrolist/tree/cd348ce89b1ad333aeaa3f9e383764163f6f2000/shared/src/commonMain/kotlin/com/metrolist/shared).
- [InnerTubeX](https://github.com/MetrolistGroup/innertubex/tree/96a4731632ef132eee52c8bdfd028c2dd62e194a), GPL-3.0. Read-only reference for Metrolist’s request context, account menu and selected channel response formats, request origins, client headers, signature envelope field names and media protection fields.
- [FeoEarth/Coda_Android](https://github.com/FeoEarth/Coda_Android/tree/db4752722bea0efdba065fa7b535809ec73a8c84), AGPL-3.0-or-later. Read-only compatibility reference for the JavaScript bridge, session permissions, manual confirmation and playback deadlines. The plugin aligns duration tolerance with `PlaybackDuration`. A developer test compiles the upstream range reader and duration predicate from a local read-only checkout. Host sources, classes and build materials are not distributed.
- [QuackJS 0.1.4](https://github.com/MetrolistGroup/quackjs/tree/d867d98f9f2562009399cdfecd67e626a086f878), GPL-3.0. Read-only reference for the player version and media parameters. A local development harness checked synthetic inputs and the resulting s and n values against its bounded reader. No interpreter or player code is bundled.
- [cobalt API](https://github.com/imputnet/cobalt/tree/a636575b09de1fc55d9b8cd98cac88f5f2f16b42/api), AGPL-3.0. Read-only reference for audio track selection and the distinction between direct and server-processed delivery.
- [Piped Backend](https://github.com/TeamPiped/Piped-Backend/tree/6d0ad0698947ad3b4da72ec89d277c2f9a8ec187), AGPL-3.0. Read-only reference for audio track identity and proxy handling.
- [Invidious](https://github.com/iv-org/invidious/tree/1ee5530ccedf75aa52080643df472249d0807105), AGPL-3.0. Read-only reference for partial content, resource lengths and browser-based playback. The plugin does not contact these three services or include their code.
- YouTube public web player build `6a2b8527`, timestamp `20796`. The plugin implements a local decoder for this version of the media signature envelope and finite n parameter layouts. No player script is downloaded or executed by the plugin.

YouTube, YouTube Music and Google are trademarks of Google LLC. The hand-drawn ring and play glyph identifies the service. This plugin is unaffiliated with Google or the Coda authors. Rights in service content remain with the respective owners.

The optional development checks call locally installed FFmpeg, ffplay and curl. None is linked, bundled or required by the distributed plugin.

The optional desktop callback receiver is original Go source using only the Go standard library. No Go binary or third-party OAuth client credentials are distributed.

TypeScript, esbuild and fflate are development tools. Their versions and integrity hashes are recorded in package-lock.json.

## YouTube.js

MIT License

Copyright (c) 2021 LuanRT

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## ytmusicapi

MIT License

Copyright (c) 2026 sigma67

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
