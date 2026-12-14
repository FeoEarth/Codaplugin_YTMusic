# YouTube Music 1.2.7 候选版播放与实测

## 如何试听

1. 在 Coda 里选择 YouTube Music 搜索歌曲。输入 `video: 关键词`、`视频：关键词`、`影片：關鍵字` 或 `mv: 关键词` 可以直接搜索音乐视频。也能粘贴 HTTPS 格式的 YouTube Music 或 YouTube `watch` 链接、`youtu.be` 短链。插件仅拿视频 ID 向 Music 查询，分享参数不参与请求。
2. 选择你想听的版本。普通搜索优先保留歌曲结果，服务明确返回无结果页时才补查视频。视频结果来自 YouTube Music 的视频目录，能搜到不保证能在设备或地区播放。插件不会把封面相似的其他版本替换进队列。
3. 在音质列表查看限制说明。若看到 `ytopen` 加六位数字，选中同一平台，把完整指令输入歌曲搜索。系统会打开这首歌的官方播放页。Android 可能要求确认。若出现「跳过」按钮，可按页面提示手动点击，其他广告由官方播放器处理。
4. 这是一次外部打开操作，搜索本身不返回虚构的歌曲。浏览器或官方 App 使用自己的登录状态。Coda 不控制其播放，也不代为上报。若宿主没有展示指令、切换了运行实例或未将搜索交给插件，可直接使用官方客户端或在 Coda 换源。

指令仅在当前会话内保留五分钟，一次有效，最多同时保留 16 条。它只对应提示所属视频，不能接受任意外部网址。搜索建议、自动匹配、预加载和重复取流都不打开浏览器。宿主可能保存搜索历史。切换账号后旧指令失效。

## 验证页与播放授权

`913` 表示服务明确要求人机、年龄或内容验证。HTTP 200 也能带这样的拒绝。Android 网页版插件在取流时向宿主请求一次 `ui.openWebSession`，地址固定为当前视频的 YouTube Music 页面。验证后请按「已完成验证，重新检查」。不要在第三方页面输入 Google 凭据。取消后不重试。音质探测、`910`、`922`、`923` 不触发这个窗口。

当前检查的 [Android 宿主](HOST_LIMITS.md#android-网页验证) 把该接口限于登录调用。无法打开时，插件保留原来的验证错误和提示。每个会话五分钟内至多尝试打开一次，用户切换账号后旧窗口的结果作废。Cookie 导入版、OAuth 实验版和 Apple 端没有此取流弹窗。提示中的 `ytopen` 仅打开外部播放器。

验证窗口隔离，插件不会将账号 Cookie 写入页面或接收新账号。按下确认按钮后，插件仅在返回来源正确时用原会话重新查询一次，重新校验视频 ID、账号状态、播放限制和每一档格式。如果网站要求在同一个浏览器会话继续，插件可能依然得到 `913`。需要登录时请使用 Coda 账号页。官方页面能播放也不代表 Coda 收到了音频。

## 游客、免费账号与 Premium

| 身份 | 真实观测 | 仍需验证 |
| --- | --- | --- |
| 游客，云端 | Android 和 Apple 选档分别发出 11 次和 7 次查询。各选出 3 个媒体地址。6 次读取都在 HTTPS 隧道建立前收到 `CONNECT 403` | 未向 CDN 完成 HTTP 请求，无音频字节、PCM 或设备声音 |
| 游客，SG | 校验候选包后读取 12 条公开视频搜索结果。第一条视频带搜索会话请求，HTTP 200，`LOGIN_REQUIRED` 且明确提示需要人机验证。插件触发 `913` 提示后测试停止 | 无媒体地址。测试使用命令行桥接，未见真实 WebView 或扬声器输出 |
| 免费账号 | 1.2.6 真机日志有 9 次取流失败，6 次 `922`、3 次 `923`。4 次关联网络传输为 HTTP 200，其余 5 次未见新传输 | 本版未实测。日志没有签名字段或媒体字节，不能确认哪次可受益于解析修复 |
| Premium | 没有使用真实会员账号 | 账号、媒体读取、解码与出声均待验。会员标记不能代替曲目授权 |

用户的 1.2.6 记录都走到了播放状态检查之后的音频交付阶段，没有证据指向 `913`。游客对照中另有四首歌共 16 条独立音轨带 `s` 和 `lsig`，没有完成的媒体签名。`lsig` 不能代替媒体签名。另有已签名的公开视频，可以进入地址选择阶段。结果随曲目、账号、地区和时间变化。

**实播未通过验收。** 现阶段没有实际出声的证据，也没有确认可处理所有旧 `922`。测试没有把其他平台自动换源、外部播放、HTTP 200、获得 URL 或测试替身的返回值计入成功。详见[检查记录](VERIFICATION.md)。

## 处理规则

| 条件 | 1.2.7 候选版的处理 |
| --- | --- |
| 播放状态 | 使用当前身份及 `WEB_REMIX` 的纯音频请求。同一视频的主入口或播放按钮返回 `playerParams` 时，按平台含义传给 `player.params`，仅保留在该会话内两分钟，最多 96 项。拒绝登录失效、身份降为游客、地区或年龄限制、视频不符等情况。只有明确的会员拒绝归为 `911` |
| 直播 | 真实直播、即将开始、流式地址及分段格式单独处理。有固定时长的点播也可能带 `liveStreamabilityRenderer` 的轮询和结束画面字段，仅凭这些字段不再报 `918` |
| 广告 | 区分显式停用的旧配置、无配置的空预测记录、已填广告布局和服务插播点。实际或未知广告流程仍交给官方播放器。没有因跳过按钮或倒计时存在而执行跳过 |
| 签名 | 保留平台已签地址的查询字节和顺序，识别表单里的已签地址或明文签名。`s` 需要播放器处理时不代签，不改写 `n`。兼容 `signature_cipher` 别名、明文签名与基础地址分列、内外层签名重复且一致的封装。`922` 指待处理的 `s`，`923` 同时需要广告播放器。冲突或不完整的签名封装另记 `935`。这些情况均不能说明需要会员 |
| 纯音频 | 明确拒绝仍报 `917`。若缺少可选的许可结构，必须同时有 `OK`、相符的视频 ID、独立音轨、带完成签名和有效期的 HTTPS 媒体地址、相符的音频 MIME。证据不足时保留 `934`。完整性由服务器在媒体请求阶段校验 |
| 交付 | 优先采用可用的默认音轨。支持 MP4 AAC，Android 另支持 WebM Opus。显式编码优先，缺失时仅按已知音频容器与 itag 配对。区分动态范围压缩与 DRM。不把混合视频、清单、SABR 入口或需要自定义请求头的地址交给播放器 |
| 音质 | 先看平台档位，缺失时用码率分类。实报码率优先，同轨文件大小与时长可用于估算并标 `≈`。只有档位时不虚构码率。高档受限时优先返回可用低档并标实际音质。没有可用源则保留 `no-stream` 供宿主换源 |
| 缓存 | 音质查询和取流共享已完成的数据。每个会话最多缓存 4 首，常规搜索与首页使用另一组缓存。长期有效的响应最多保留 45 秒，媒体和响应有效期各预留一分钟。跟随请求最多等待首个请求 600 毫秒，取消后独立重试，不复用悬挂的 Promise |

完整业务码见[诊断表](DIAGNOSTICS.md#播放与音质)。扩展网络权限、反复登录或购买 Premium 均不能保证解决 `923`。

## 播放器与宿主对照

- [YouTube.js 的 Music 客户端](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/clients/Music.ts)和[播放器](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/Player.ts)区分播放上下文、格式和签名。[WatchEndpoint](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/parser/classes/endpoints/WatchEndpoint.ts) 展示了播放参数的映射。插件沿用 [ytmusicapi 的近似版本提示](https://github.com/sigma67/ytmusicapi/blob/28e00ddc0fffb69d65656d18af35845d656b3096/ytmusicapi/mixins/browsing.py)，它不提供签名结果。插件不下载或执行播放器代码。
- [Metrolist 解析器](https://github.com/MetrolistGroup/Metrolist/blob/585c28bf6beb9a6933e3f53ebd94a63e1ff69dd7/shared/src/commonMain/kotlin/com/metrolist/shared/youtube/playback/DefaultStreamResolver.kt)及[媒体资源模型](https://github.com/MetrolistGroup/Metrolist/blob/585c28bf6beb9a6933e3f53ebd94a63e1ff69dd7/shared/src/commonMain/kotlin/com/metrolist/shared/youtube/playback/PlaybackResource.kt)将音质、资源有效期、请求头、分段读取和 SABR 交给原生播放层处理。插件复用了分开判断交付条件和资源寿命的思路。Coda 在收到地址后自行读取、探测和解码，不回传 CDN 失败事件，无法由插件在播放中替换失效地址。
- [原版 SDK](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK/coda.d.ts) 的 `AudioSource` 只提供单一媒体 URL 与有限元数据。[Apple 端](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/Sources/Coda/Core/Plugins/ScriptAudioSource.swift)和 [Android 端](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/plugins/PluginAudio.kt)都没有 YouTube 广告事件、许可证交换、分段数据源回调或队列内可见网页播放器接口。
- [IFrame Player API](https://developers.google.com/youtube/iframe_api_reference)需要[可见的播放器与控件](https://developers.google.com/youtube/terms/required-minimum-functionality)。[嵌入广告](https://support.google.com/youtube/answer/132596)也包括不可跳过的广告。[可跳过的广告](https://support.google.com/youtube/answer/1205675)由官方播放器展示操作入口。`ui.openExternal` 可以打开官方页面，不能把它的媒体会话交给 Coda。使用非官方接口可能违反服务条款或触发账号限制，请参阅[平台政策](https://developers.google.com/youtube/terms/developer-policies)和[会员权益说明](https://support.google.com/youtubemusic/answer/6313529)。

## 复核方法

开发者运行 `npm ci` 和 `npm run build` 后，可用 curl、FFmpeg 进行只读检查。

```sh
YTM_PLATFORM=android npm run live:playback
YTM_PLATFORM=ios npm run live:playback
YTM_PLATFORM=macos npm run live:playback -- --play
```

脚本只用游客模式，最多检查 12 条，尝试最多 3 个可交付媒体地址。遇到服务登录、验证、地区或权限拒绝时停止。对媒体非空读取、音频解码和 ffplay 完成分别计数。每次请求前 512 KiB，限制响应大小，不跟随重定向。在内存中解码最多 3 秒，至少得到 2 秒非全零单声道 PCM 才判解码成功。`--play` 还要求本机 ffplay 正常结束。输出只含状态、格式、耗时、数量和布尔标记。退出码 1 表示工具或接口异常，2 表示本轮未完成解码或播放。此命令不验证手机扬声器、宿主控制或账号权益。

真机请选择 YouTube Music 实际音源，排除已缓存文件和其他平台换源。先在游客模式试公开视频，再用已有免费账号核对同一版本、同一音质。若有 Premium 可自愿复核。请分开记录是否实际出声、能否拖动和换档、官方页面是否能打开及宿主换源结果。反馈只需设备、版本、业务码、HTTP 状态和大致耗时。请勿发送账号、指令、链接或完整响应。
