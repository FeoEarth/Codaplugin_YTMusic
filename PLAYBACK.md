# YouTube Music 1.2.5 播放核查

## 先看业务码

`923` 表示本次播放响应包含广告流程，且识别到的所有纯音频格式都需要官方播放器处理签名。此时 Coda 没有可接收的直连。重登、扩大网络权限、反复切换音质都不能补齐播放器能力。可在 Coda 中换到其他已授权音源，或使用 YouTube Music 官方播放器。

`911` 表示平台给出了会员限制。`900–907` 用于响应、格式或元数据问题。`917` 表示返回了纯音频权限结构，但未授权该模式。`934` 表示格式与地址满足技术条件，响应却未提供明确的纯音频许可。完整列表见[诊断表](DIAGNOSTICS.md#播放与音质)。

## 游客、免费账号与 Premium

插件的搜索、发现和歌词功能不要求付费。访问个人音乐库需要登录。插件不根据订阅状态决定是否查询音源，也不会根据广告、码率、登录成功或取流失败推断会员资格。

| 使用情况 | 可核实的实际情况 | 在 Coda 内的处理 |
| --- | --- | --- |
| 游客 | 1.2.5 公开联网检查的两首曲目都允许查询音质。每次响应均有 2 个广告位、4 条需签名的音轨、0 条直连 | 两档均返回 `restriction`。取流报 `923`，无实播 |
| 已登录免费账号 | 用户在 1.2.4 真机确认登录、资料、会话、歌单和喜欢的歌曲可用。三次取流均收到 HTTP 200 和 `923` | 沿用该账号的 Music 会话，不重复登录。1.2.5 仍会拒绝同样的广告与签名条件。尚无该版免费账号实播结果 |
| 已登录 Premium | 官方产品提供音乐免广告、后台播放和纯音频等权益，具体以内容和地区为准。本次没有 Premium 真机样本 | 仍检查每次播放响应。订阅本身不提供第三方音频地址，不能保证可播。会员字段缺失时保持未知 |

官方说明见 [YouTube Music 免费版及 Premium 对照](https://support.google.com/youtubemusic/answer/6313529)与 [Premium 权益范围](https://support.google.com/youtubemusic/answer/9266556)。官方应用的权益不会自动扩展至第三方播放器。请勿为了排查 `923` 而购买会员。

## 官方广告播放能否接入

[YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference) 能在页面中呈现官方播放器，并通过 JavaScript 接收播放事件。[YouTube 帮助](https://support.google.com/youtube/answer/132596)说明嵌入视频可以展示可跳过或不可跳过的插播广告。并非所有视频都允许嵌入，也不能保证嵌入时沿用应用内的 Music 登录会话。

- [最低功能要求](https://developers.google.com/youtube/terms/required-minimum-functionality)涉及可见的播放器区域、至少 200 × 200 像素的视口、可用的控件及客户端标识。浏览器或宿主须按要求提供来源信息。
- [开发者政策](https://developers.google.com/youtube/terms/developer-policies)限制干预广告、分离视频的音频组件和隐藏播放器等行为。插件不会屏蔽广告、将视频拆成音轨、创建隐藏播放器，或伪造验证和播放上报。
- [Coda SDK v1](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK/GUIDE.md) 的 `AudioSource` 只能交付媒体地址和有限的格式信息。宿主没有提供可嵌入网页播放器的视图、控件和事件桥接、广告生命周期、YouTube 许可证或分段协议会话。媒体地址也不能附带自定义请求头。内置的两种解密方案不适用。
- `openWebSession` 是隔离登录窗口。`openExternal` 可以启动外部浏览器，无法返回 Coda 可以控制的媒体会话。取流也可能由预加载或自动匹配触发，SDK 没有提供专用的用户点击回调。插件不会在后台弹网页、交付网页链接冒充音源或让用户重新授权。

因此当前 SDK 不能在 Coda 播放队列内承载这套官方广告播放器。本项目只实现插件侧处理，不改动宿主。

## 请求与交付检查

1. 游客走 `youtubei.googleapis.com`，登录账号走 `music.youtube.com`。均使用 `WEB_REMIX`，显式传递 `isAudioOnly: true`。登录请求保留当前会话和账号序号，拒绝后不更换客户端身份、账号或域名。每首歌的音质与取流共用短时结果，无额外会员查询。
2. [YouTube.js Music](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/clients/Music.ts) 使用播放器上下文，[Actions](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/Actions.ts) 标明纯音频请求。插件沿用 [ytmusicapi](https://github.com/sigma67/ytmusicapi/blob/28e00ddc0fffb69d65656d18af35845d656b3096/ytmusicapi/mixins/browsing.py) 的近似日期版本提示。它可能与官方播放器当前版本不同，不能用于处理音轨签名。未运行远程播放器脚本，也不设置已完成年龄或内容验证的标志。
3. 匿名对照中，保留原有版本提示时，原请求和显式请求纯音频都得到了 `OK`、纯音频允许标记和受限格式。仅请求纯音频而省略版本提示时，两首均为 `UNPLAYABLE`。样本只反映本次请求，不能推广为所有地区或账号的规则。
4. [Metrolist 的解析器](https://github.com/MetrolistGroup/Metrolist/blob/cd348ce89b1ad333aeaa3f9e383764163f6f2000/shared/src/commonMain/kotlin/com/metrolist/shared/youtube/playback/DefaultStreamResolver.kt)与[媒体资源模型](https://github.com/MetrolistGroup/Metrolist/blob/cd348ce89b1ad333aeaa3f9e383764163f6f2000/shared/src/commonMain/kotlin/com/metrolist/shared/youtube/playback/PlaybackResource.kt)可协调原生播放器、过期续取、请求头、分段读取和 SABR。Coda 插件只能核实交付条件。不会把 SABR、清单、签名参数或 DRM 资源当作可播直连。
5. 插件检查播放状态、曲目标识、纯音频许可、广告、DRM、签名、默认音轨、请求头、HTTPS 地址和有效期。只考虑平台单独提供且允许使用的音频资源，不处理混合视频。允许标记是一项必要技术检查，无法单独证明许可或可播放性。AAC 使用 MP4 封装，WebM Opus 限 Android。动态范围压缩与数字版权保护分开处理。
6. 优先采用平台音质档位和实报码率，估算值标注 `≈`。同一档仅有受限音轨时显示受限原因。低档可用时返回实际低档，不会把受限档位标为可播。响应缓存最多 12 秒，短时地址按有效期缩短。没有取得可播放资源时不生成上报记录。

## 跨平台换源

[Apple 原版](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/Sources/Coda/Core/Plugins/ScriptAudioSource.swift)与 [Android 宿主](https://github.com/FeoEarth/Coda_Android/blob/d4de5ea336b63f95f4afe8543819e98cb277f088/app/src/main/java/org/feoearth/coda/plugins/PluginAudio.kt)使用平台插件的歌曲搜索和取流接口。插件补充辨识歌手、专辑、时长和播放按钮里的歌曲 ID。匹配和候选顺序由宿主决定，跨平台实际播放依赖可用的其他音源和用户授权。

保留 `no-stream` 让宿主识别已匹配但无法交付的曲目。没有声明纯音源插件专用的 `foreignSongs`，不会将其他平台的 ID 直接用作 YouTube ID。Android 可能把错误正文替换为统一说明，请看音质项的限制提示及导出记录中的业务码。
