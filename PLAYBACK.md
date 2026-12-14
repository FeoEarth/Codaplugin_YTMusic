# YouTube Music 1.2.6 播放与实测

## 如何试听

1. 在 Coda 里选择 YouTube Music 搜索歌曲。输入 `video: 关键词`、`视频：关键词`、`影片：關鍵字` 或 `mv: 关键词` 可以直接搜索音乐视频。也能粘贴 HTTPS 格式的 YouTube Music 或 YouTube `watch` 链接、`youtu.be` 短链。插件仅拿视频 ID 向 Music 查询，分享参数不参与请求。
2. 选择你想听的版本。普通搜索优先保留歌曲结果，服务明确返回无结果页时才补查视频。视频结果来自 YouTube Music 的视频目录，能搜到不保证能在设备或地区播放。插件不会把封面相似的其他版本替换进队列。
3. 在音质列表查看限制说明。若看到 `ytopen` 加六位数字，选中同一平台，把完整指令输入歌曲搜索。系统会打开这首歌的官方播放页。Android 可能要求确认。若出现「跳过」按钮，可按页面提示手动点击，其他广告由官方播放器处理。
4. 这是一次外部打开操作，搜索本身不返回虚构的歌曲。浏览器或官方 App 使用自己的登录状态。Coda 不控制其播放，也不代为上报。若宿主没有展示指令、切换了运行实例或未将搜索交给插件，可直接使用官方客户端或在 Coda 换源。

指令仅在当前会话内保留五分钟，一次有效，最多同时保留 16 条。它只对应提示所属视频，不能接受任意外部网址。搜索建议、自动匹配、预加载和重复取流都不打开浏览器。宿主可能保存搜索历史。切换账号后旧指令失效。

## 游客、免费账号与 Premium

| 身份 | 证据 | 结果 |
| --- | --- | --- |
| 游客 | 同一批 20 条实时 Music 播放响应，在 Android 选档条件下分别交给两个正式包 | 1.2.5 交付 6 条，1.2.6 交付 8 条。2 条原报 `918` 的点播视频恢复地址交付。其余 11 条为 `920`，1 条为 `922` |
| 免费账号 | 用户已在 1.2.4 真机确认登录、资料、会话验证、歌单和喜欢的歌曲。三次播放查询均为 HTTP 200 和 `923` | 本版没有该账号实测。缺少旧响应，不能判断其广告和签名条件是否改变。保留原登录机制及账号隔离 |
| Premium | 本次没有可用的真实会员账号 | 未验证。会员标记不会替代曲目授权，也不保证可交付的媒体格式 |

同批对照没有重复请求两个版本的服务器，也没有保存响应。另一次对两首公开曲目的三语联网查询，均得到 `OK`、纯音频允许标记、2 个广告位、4 条待处理签名音轨及 0 条直接地址。它们在 1.2.6 仍为 `923`。

**实播尚未通过。** 另用最终包分别进行了两轮公开搜索。Android 选档测试请求 12 条，取得 2 个 WebM Opus 地址。Apple 选档测试请求 10 条，取得 3 个 MP4 AAC 地址。这 5 次从发起音质查询到取得音源描述耗时 328–556 毫秒，含云端网络开销。5 次媒体读取均在云代理建立 HTTPS 隧道时收到 `CONNECT 403`，媒体 HTTP 状态未知，未取得音频字节。两轮检查均退出 2。没有实测首帧时间、持续播放、音质切换、媒体上报或外部播放器播放。各轮搜索结果会变化，不能推算全库成功率。

## 处理规则

| 条件 | 1.2.6 的处理 |
| --- | --- |
| 播放状态 | 使用当前身份及 `WEB_REMIX` 的纯音频请求。拒绝登录失效、身份降为游客、地区或年龄限制、视频不符等情况。只有明确的会员拒绝归为 `911` |
| 直播 | 真实直播、即将开始、流式地址及分段格式单独处理。有固定时长的点播也可能带 `liveStreamabilityRenderer` 的轮询和结束画面字段，仅凭这些字段不再报 `918` |
| 广告 | 区分显式停用的旧配置、空预测记录、已填广告布局和服务插播点。实际或未知广告流程仍交给官方播放器。没有因跳过按钮或倒计时存在而执行跳过 |
| 签名 | 保留平台已签地址的查询字节和顺序，识别表单里的已签地址或明文签名。`s` 需要播放器处理时不代签，不改写 `n`。`922` 指签名仍待处理或封装不可用，`923` 同时涉及广告流程。二者均不表示 DRM 或会员要求 |
| 纯音频 | 明确拒绝仍报 `917`。若缺少可选的许可结构，必须同时有 `OK`、相符的视频 ID、独立音轨、带完成签名和有效期的 HTTPS 媒体地址、相符的音频 MIME。证据不足时保留 `934`。完整性由服务器在媒体请求阶段校验 |
| 交付 | 优先采用可用的默认音轨。支持 MP4 AAC，Android 另支持 WebM Opus。显式编码优先，缺失时仅按已知音频容器与 itag 配对。区分动态范围压缩与 DRM。不把混合视频、清单、SABR 入口或需要自定义请求头的地址交给播放器 |
| 音质 | 先看平台档位，缺失时用码率分类。实报码率优先，同轨文件大小与时长可用于估算并标 `≈`。只有档位时不虚构码率。高档受限时优先返回可用低档并标实际音质。没有可用源则保留 `no-stream` 供宿主换源 |
| 缓存 | 音质查询和取流共享已完成的数据。每个会话最多缓存 4 首，常规搜索与首页使用另一组缓存。长期有效的响应最多保留 45 秒，媒体和响应有效期各预留一分钟。跟随请求最多等待首个请求 600 毫秒，取消后独立重试，不复用悬挂的 Promise |

完整业务码见[诊断表](DIAGNOSTICS.md#播放与音质)。扩展网络权限、反复登录或购买 Premium 均不能保证解决 `923`。

## 播放器与宿主对照

- [YouTube.js 的 Music 客户端](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/clients/Music.ts)和[播放器](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/Player.ts)区分播放上下文、格式和签名。插件沿用 [ytmusicapi 的近似版本提示](https://github.com/sigma67/ytmusicapi/blob/28e00ddc0fffb69d65656d18af35845d656b3096/ytmusicapi/mixins/browsing.py)，它不提供签名结果。插件不下载或执行播放器代码。
- [Metrolist 解析器](https://github.com/MetrolistGroup/Metrolist/blob/585c28bf6beb9a6933e3f53ebd94a63e1ff69dd7/shared/src/commonMain/kotlin/com/metrolist/shared/youtube/playback/DefaultStreamResolver.kt)及[媒体资源模型](https://github.com/MetrolistGroup/Metrolist/blob/585c28bf6beb9a6933e3f53ebd94a63e1ff69dd7/shared/src/commonMain/kotlin/com/metrolist/shared/youtube/playback/PlaybackResource.kt)将音质、资源有效期、请求头、分段读取和 SABR 交给原生播放层处理。插件复用了分开判断交付条件和资源寿命的思路。Coda 在收到地址后自行读取、探测和解码，不回传 CDN 失败事件，无法由插件在播放中替换失效地址。
- [原版 SDK](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK/coda.d.ts) 的 `AudioSource` 只提供单一媒体 URL 与有限元数据。[Apple 端](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/Sources/Coda/Core/Plugins/ScriptAudioSource.swift)和 [Android 端](https://github.com/FeoEarth/Coda_Android/blob/e8fb81ad9f93c89dd0ac00305c687f524e47d193/app/src/main/java/org/feoearth/coda/plugins/PluginAudio.kt)都没有 YouTube 广告事件、许可证交换、分段数据源回调或队列内可见网页播放器接口。
- [IFrame Player API](https://developers.google.com/youtube/iframe_api_reference)需要[可见的播放器与控件](https://developers.google.com/youtube/terms/required-minimum-functionality)。[嵌入广告](https://support.google.com/youtube/answer/132596)也包括不可跳过的广告。[可跳过的广告](https://support.google.com/youtube/answer/1205675)由官方播放器展示操作入口。`ui.openExternal` 可以打开官方页面，不能把它的媒体会话交给 Coda。使用非官方接口可能违反服务条款或触发账号限制，请参阅[平台政策](https://developers.google.com/youtube/terms/developer-policies)和[会员权益说明](https://support.google.com/youtubemusic/answer/6313529)。

## 复核方法

开发者运行 `npm ci` 和 `npm run build` 后，可用 curl、FFmpeg 进行只读检查。

```sh
YTM_PLATFORM=android npm run live:playback
YTM_PLATFORM=ios npm run live:playback
YTM_PLATFORM=macos npm run live:playback -- --play
```

脚本只用游客模式，最多检查 12 条，尝试最多 3 个可交付媒体地址。每次请求前 512 KiB，限制响应大小，不跟随重定向。在内存中解码最多 3 秒，至少得到 2 秒非全零单声道 PCM 才判解码成功。`--play` 还要求本机 ffplay 正常结束。输出只含状态、格式、耗时、数量和布尔标记。退出码 1 表示工具或接口异常，2 表示本轮未完成解码或播放。此命令不验证手机扬声器、宿主控制或账号权益。

真机先在游客模式试公开视频，再用已有免费账号核对同一版本、同一音质。若有 Premium 可自愿复核。请分开记录是否实际出声、能否拖动和换档、官方页面是否能打开及宿主换源结果。反馈只需设备、版本、业务码、HTTP 状态和大致耗时。请勿发送账号、指令、链接或完整响应。
