# 原生音频与宿主边界

下文说明 1.2.9 候选版。正式版 1.2.8 保留候选 J 的交付逻辑。[Android 修复 `1ff9c6cae303`](https://github.com/FeoEarth/Coda_Android/commit/1ff9c6cae303c5b9db353fa0f1bef3dedad1bea9)已单独提交到宿主主分支，解决扫描后无法回读已取得的文件头和索引的问题。该修复不改变插件协议，也不会随插件安装。本次未发布 APK。[验证记录](VERIFICATION.md) · [修复对照](docs/ANDROID_READER.md)

## 现有播放器能收到什么

| 资源 | Android QuickJS | iOS、iPadOS、macOS JavaScriptCore |
| --- | --- | --- |
| 独立 AAC，MP4 音频容器 | 校验授权和音轨，符合下列条件时检查非零区间并保留宿主文件头首读，其余预读后交付 `m4a` | iOS 和 iPadOS 预读已知长度的文件，macOS 继续直接交付。宿主接收 `m4a` |
| 独立 Opus，WebM 容器 | 可返回 `opus`。还需要系统提取器识别音轨、检测时长，设备具备解码器 | 未启用。原版的 Opus 文件路径按 Ogg 识别，不能据此推断 WebM 可用 |
| MP4 音轨回退 | 先验证同一视频、音轨、明确纯音频许可、已签名且绑定的文件。检查真实音轨表，仅单条 AAC 返回 `m4a` | 同左 |
| 实际包含视频的 MP4 | 停止交付，`941`。未声明禁用视频轨的能力 | 同左 |
| HLS、DASH 清单、SABR、OTF 和固定片段 | 不返回清单或流式会话入口 | 同左 |
| 必须附带自定义请求头、播放广告或取得许可证 | 不交付给单文件播放器 | 同左 |

Windows 没有本次可核对的宿主源码或二进制。插件不据平台名称开放额外传输。Windows 侧如采用 Media Foundation，需要单独核对源解析器、音轨选择、可定位字节流和后台会话，不能把 AAC 解码能力当作 HLS、SABR 或复合容器的完整支持。

[原版 SDK](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK/coda.d.ts#L159-L171) 只向宿主传单个 URL、实际音质、标题、格式、码率、长度、时长及指定的加密方案。[开发指南](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK/GUIDE.md#L583-L593) 明确限制自定义播放请求头。插件保持 `playback.audio@1` 原有方法和参数。音轨标识、账号摘要、授权状态、播放器配置和到期时间留在本次会话的内存中。播放请求不会自动跳转到浏览器。

## 一次取流

1. `Client` 合并同一视频的 Music 查询和预取。只有已确认 ID 的用户视频、官方 MV 在缺少合适的整文件资源，或用尽候选后遇到 404、416、字节或容器不符时，才可补查一次同 ID 的 YouTube WEB 资源。WEB 使用单独的请求上下文，不继承 Music 的访客标识、播放器参数或签名配置。登录态只使用已有父域授权的 Cookie，并复核登录状态及账号。不会从已登录降为游客或改搜替代曲目。
2. `playerContext`、`ad-slots` 和 `audio` 检查真实拒绝、广告、受保护内容、直播及传输要求。只接受与请求完全一致的视频 ID。区分录音、官方 MV、用户视频和未知类型。[分离独立广告素材](PLAYBACK.md#分开处理广告素材和原曲)时，另需纯音频明确许可和文件签名覆盖校验。媒体服务器仍可拒绝该请求。
3. `formats` 和 `audio-tags` 同时查看格式及地址上的语言、`acont`、DRC 和人声增强（`vb`）标记。以原声优先，拒绝替代配音及彼此冲突的标签。同一视频的音轨与完整时长相差超过两秒时，该音轨不参与可播放排序。音质只能来自实际选择的音轨。复合文件的 `bitrate`、`averageBitrate` 和总字节数均不能证明音频码率。
4. `resource` 保存当前响应的解析结果。对符合条件的媒体，`delivery` 在交付前处理独立的 `n` 字段，所有受签名保护的字段保持原样。媒体期限取响应接收时刻加 `expiresInSeconds` 与绝对 `expire` 中较早的一项，预留 60 秒。走插件预读时，Android `media` 使用宿主相同的 User-Agent 和独立的匿名 Range 请求。检查内容类型、容器、范围起点、长度及总大小。206 必须覆盖申请区间或提前到达已知文件末尾。该检查没有解码音频。
5. 同档优先使用独立音频，其次可降档或检查 MP4。只选相同语言、音轨、动态范围和人声增强状态，返回实际档位。最多尝试三项，重定向合计不超过三跳。取流的媒体检查在 iOS 和 iPadOS 共用 4.5 秒预算，其他平台为 6.5 秒。临时网络故障、部分 5xx、404、416、容器或区间不符可以尝试另一文件。iOS 和 iPadOS 成功检查缓存 5 秒，其他平台 10 秒，临时故障缓存 1.5 秒，并发跟随者最多等 400 毫秒。
6. 预读收到 HTTP 410 或等待期间过期，可在交付前移除这份响应、向原接口重新查询一次，重新验证身份和所有播放条件。要求原视频、内容类型、itag、语言、音轨、DRC、人声增强、编码、档位、时长和大小一致，避免把换曲或换语言当成续址。401、429、权限拒绝和认证挑战不会触发续址。403 的处理随平台和读取阶段而异，详见下文。上报只响应宿主的真实 `start` 事件。
7. 宿主拿到资源后负责播放器、队列和缓存。插件没有正在播放的字节流、系统音频焦点或暂停、切网、拖动回调。已有的预取与跨平台匹配仍由宿主调度，插件不猜测下一首，不会在播放失败后静默替换视频 ID。

## 1.2.9 配套 Android 测试构建

Android 交付前检查大于 1 MiB 的文件时，在首次预读后向同一最终地址再请求 `bytes=888832-1150975`，文件较短时截到末尾。该范围对应测试 APK 复用 100 KiB 文件头后，首个跨过 1 MiB 的 256 KiB 区间。它会增加一次往返和最多 256 KiB 流量，宿主无法复用插件读到的数据。实际停播字节未出现在真机日志中，播放时间与偏移随码率和容器变化。

只有首段可读、后段返回 403 且文件有绑定身份的签名时，才允许向同一播放器重新确认一次。优先复核同一文件的新签名。原编码未获新签名或已消失时，可检查新响应明确允许的另一种独立编码。要求同一账号上下文、视频、原音轨、语言、音效、相符的时长和不高于原档的音质。不会重放遭拒的签名。首次请求被拒、重新授权失败或再次遇到 403 时停止。

测试 APK `8be8755ac981` 的失败刷新提示依赖 15 秒缓存，超过窗口可能收不到提示。插件在下一次取流时仍会重新查询并验读。只有同一会话、原视频、原音轨、版本和完整授权地址未变时，才沿用插件生成的播放编号，最多 120 秒、8 项，退出或切换账号时清空。签名或地址变化仍可能被宿主的资源一致性检查拒绝。插件无法在播放中接管请求。

原版 SDK 和方法签名保持不变。下列两个布尔字段只用于 Android 测试分支 `fix/plugin-media-range-recovery`。已发布的 Android 宿主会忽略附加字段。仅更新插件无法改变播放器的网络请求。

- `getAudioSource` 在匿名预读确认 206、区间准确、总长已知时返回 `boundedRanges: true`。宿主只对主动选择此方式的 HTTPS 明文音频启用，排除下载、加密音频和试听。严格核验可在原有预算内一起读取前 100 KiB，播放器可复用一次。Media3 继续管理缓冲和拖动，后续每段最多 256 KiB，逐段检查授权、响应区间、总长和已有的强 ETag。短读、错位或错误地返回整段时停止拼接。
- Media3 报 `2004` 后，宿主使对应的缓存和核验结果失效，可恢复状态最多重新解析一次。同一播放操作重新生成请求 ID 不会重新计数。对于选择分段的音源，宿主可以在歌曲参数中传入 `refreshAudio: true`，插件只移除这条视频的旧查询，重新确认授权和音轨。精确绑定的资源仍须满足宿主的身份核验，地址变化后可能无法续播。
- 文本导出中的 `media.range.confirmed` 表示宿主收到匹配的分段响应头，`plugin.media.http` 中的数值是播放器失败的 HTTP 状态，0 表示无法获得。`scripts/inspect-export.mjs` 只关联与取流调用同一条链路的记录。跨链路重试需另行计数，避免把其他音源的事件归给本插件。

## iOS 和 iPadOS 交付前检查

已知长度的独立 AAC 先匿名读取文件头 4 KiB，再从同一地址读取 4 KiB，第二段从对齐的中间位置或 256 KiB 处开始，取两者中较小的偏移。小于 8 KiB 的文件只查文件头。要求 HTTP 206、范围和总长吻合，有强 ETag 时检查一致性。每次请求限时 2 秒。通用 MP4 仍需验证实际音轨表。原版网络桥会缓冲响应，长度未知的独立 AAC 沿用宿主直读。正常查独立音质不预读，播放器查询最多复用 8 秒。

若音质查询或取流时所有 AAC 地址已过期，可向原接口更新一次。预读收到 403 时，仅首次拒绝且文件具备绑定身份的签名才可重查同一账号和视频。只有相同音轨、档位、大小和时长的文件取得新签名才重试。签名未变或再遭拒绝即停止。区间错位、416 或超时允许尝试同音轨的其他可用文件。日志中的 `seekRange` 只表示检查过非零偏移，`renewed` 表示发起过续址。

Apple 原版 `1e8deb626ff2` 的 [RemoteAudioSource](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/Sources/Coda/Core/Player/Streaming/Playback/Audio%20Source/RemoteAudioSource.swift#L564-L601) 可以先探测 `bytes=0-1`，随后从头请求或拖动时使用开放式区间。[StreamAttempts](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/Sources/Coda/Core/Player/StreamAttempts.swift) 有 12 秒无数据超时及独立的换源策略。宿主自行创建请求，User-Agent 和读取范围可能与插件不同。插件无法把预读数据交给播放器，无法指定播放中的分段大小，也收不到播放器的 403。尚无 Apple 真机测试结论。

## J 如何决定由谁首读

J 和 1.2.8 对可确认的独立 AAC 省去插件 GET。1.2.9 对这组文件先检查非零偏移的 4096 字节，保留文件头给 Android 首读。按文件大小选取对齐位置，偏移最多 256 KiB。核对 `Content-Range`、字节数、总长度、到期时间及重定向身份。若 CDN 改报通用 MP4，会追加音轨表核验。小文件没有合适偏移时直接检查文件头。探测不会验证解码或保证宿主的后续请求成功。

1. `formats.ts` 和 `indexed-audio.ts` 根据 YouTube.js 的 `Format` 结构读取 `adaptiveFormats`。要求独立 AAC-LC、itag 139/140/141、44.1 或 48 kHz、单或双声道、码率已报告且没有动态范围压缩或人声增强。初始化区从 0 开始，索引紧随其后。初始化区落在前 4 KiB，索引区结束于前 128 KiB 内，后面仍须有媒体数据。
2. `delivery.ts` 和 `audio.ts` 核对同一次播放响应的身份、授权和 `WEB_REMIX` 文件。签名字段列表覆盖 `id/itag/mime/expire/clen/dur/lmt`，长度和文件版本与音轨一致，毫秒时长相差至多 1 ms，且与视频时长相差至多 1 秒。未签入的 `n` 须有已知变换结果。响应内相同的输入只运算一次。服务端最终验证签名，插件不会签发媒体凭证。

同一首歌可能来自不同搜索或跨平台匹配记录。插件按每次请求的歌曲时长执行 Android `PlaybackDuration.matches` 对照，已知冲突时返回 `902`，不修改时长或污染其他调用。账号、已知拒绝和过期检查先于复用。文件与响应冲突时停止交付。其余已许可音轨如索引不完整的 AAC、Opus 和待识别的 MP4 继续走文件头预读或容器检查。

[PluginMedia](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/plugins/PluginMedia.kt) 负责原生请求的权限检查和重定向。宿主可按自身设置使用声明或进行独立检查。核验时 `OfficialAudioProbe` 读取前缀，由 `BoundedAudioRangeReader` 按需补读，`MediaExtractor` 尝试提取音轨和时长。在原版宿主中，插件既不控制核验开关，也看不到交付后的状态、重定向或失败通知。该路径在宿主拒绝后无法自行换格式或续址。不能从旧日志推断拒绝发生在第二次 GET、补读、容器识别还是时长检查。

### 本地复现

在已完成构建的插件仓库中，设置 `CODA_ANDROID_ROOT` 指向可信的只读 Android 源码，准备 JDK、Kotlin 编译器、FFmpeg 和 ffprobe。运行 `node scripts/check-android-reader.mjs`。可选 `YTM_PACKAGE` 指定候选安装包。测试在插件构建目录临时编译宿主的范围读取器和时长判断，在回环网络上比较 I 与当前包。第二组拒绝重复首读是人为注入的失败条件。该测试不包含 Android 框架或实际媒体服务。另见[播放器解析对照](docs/PLAYER_REFERENCE.md)。

## CDN 重定向与宿主核验

候选 H 让宿主对所有请求使用 `redirect: 'error'`。在可核对的 [Android PluginHttp](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/plugins/PluginHttp.kt#L119-L138) 中，带 `Location` 的 302 会在「重定向授权」阶段失败。网络权限已经开放也会走到这里。

插件预读仅在匿名媒体 GET 使用 `manual`。插件读取 301、302、303、307、308 的目标，只接受 `*.googlevideo.com` 的 HTTPS `/videoplayback` 文件。初始地址和每个目标都须有签名，签名字段列表必须包含相同的文件 ID、itag、MIME 和有效期。核对时长、字节数、音轨标签、DRC 等描述。拒绝重复身份字段、跨域、过期、切片、清单、SABR、循环和宿主已经自动跟随的响应。每次 GET 通过宿主重新授权，只带原来的 Range，不携带登录头或 Cookie。最多跟随三次，共享原时间预算。服务给出的目标地址保持原样，不重新变换 `n` 或追加参数。最终通过字节检查的那个地址用于后续补读、缓存及宿主交付。补读也发生重定向时仍要求相同总长和相同起始字节。

[Android 插件取流](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/plugins/PluginAudio.kt#L196-L215) 可能在桥接完成后独立执行 [OfficialAudioProbe](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/OfficialAudio.kt#L464-L575)。这个路径需要独立读取、可确定的媒体总长、可解析的音轨和实际时长。206 若没有明确总长，插件声明的 `size` 无法补足这一读取条件。候选 I 会尝试同档同轨的其他文件。原声、默认音轨和 DRC 优先级不变，同档优先大小及时长均已知的独立 AAC，保留 Opus。实际码率和音质标题随文件更新。此调整用于改善设备兼容性，真机日志没有给出那次 `lx.verify.fail` 的具体原因或编码。

## MP4 的实际交付

`resource.ts` 不再用固定关闭开关排除整个 MP4 集合。`formats.ts` 把带有单个 AAC 声明的通用 MP4 和同时声明音视频编码的普通 MP4 列为待检查。独立音频存在时，候选 MP4 不占用额外音质档位。无独立音频可交付时，音质查询可以在 4.5 秒内检查一项。只有确认后才解除该档的限制。

`media.ts` 先检查文件前 4096 字节。初始化区跨越首段时可再请求文件开头最多 128 KiB，核对原前缀及文件总长。`mp4.ts` 有限遍历 `moov/trak/mdia/hdlr`、数据引用和 `stsd/mp4a/esds`，检查 AAC 类型，拒绝保护标记、外部引用、歧义轨道及不完整元数据。检查范围外或尾部才有索引的备用文件可能无法确认。发现真实视频轨即停止，不能用改扩展名、总码率或 M4A 标记代替原生禁用视频轨。检查器没有转码、分离或托管媒体。

## 参考实现与差距

- [Metrolist 14.1.0](https://github.com/MetrolistGroup/Metrolist/tree/411fe605776ef01889297f6ee71e9d78ec2620c0) 的 `PlaybackResource` 分开记录播放上下文、有效期、轨道和传输。`ExoPlaybackPlayer` 接入 Media3，`HttpRangeInputStream` 在每次读和定位时控制字节范围。`SabrInputStream` 还需要持有会话、分段状态、时间位置与本地缓冲。原生传输的生命周期长于一次 JS 调用。
- [InnerTubeX 0.14.0](https://github.com/MetrolistGroup/innertubex/tree/8d6cfd71e7342a3b6741a382d9fc6edf92a1fdde) 的 `InnerTubeExtractor` 区分消费者能否执行受限范围请求、能否承载分段协议。`FormatSelectors` 区分原声和本地化配音。参考 [YouTube.js](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/parser/classes/misc/Format.ts) 的音轨标签结构及 [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/66f1f42f88c01399e4e80b415210c89b40ecd2a3/yt_dlp/extractor/youtube/_video.py#L3549-L3623) 对格式身份和不完整音频的处理。
- [QuackJS](https://github.com/MetrolistGroup/quackjs/tree/d867d98f9f2562009399cdfecd67e626a086f878) 将播放器解析和每次运算分离。本插件不引入解释器、远程脚本执行或中转服务。配置能更新，已验证的 `s` 和 `n` 布局仍仅覆盖 `6a2b8527 / 20796`，未知布局保持受限。插件跳过独立广告，不改写受签名保护的 `n`，不伪造媒体证明。普通签名、设备证明及访问许可是不同条件。仅凭 CDN 403 无法定位其中哪一项缺失。
- Android 的 [PluginAudio](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/plugins/PluginAudio.kt#L140-L241) 和 [MediaRequests](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/MediaRequests.kt#L22-L31) 负责解析描述、核验音轨和重建 GET。只保留固定标识、identity 编码、Range、If-Range。脚本自有 Cookie 和请求头不能转交。`PlaybackResolutionScheduler` 能识别 URL 有效期，`QueuePrefetcher` 决定预加载预算。播放失败重试时可能命中旧描述，正式协议也没有同资源续址回调。
- 原版 Apple 的 `ScriptAudioSource`、`RemoteAudioSource` 和 `AudioFileStream` 路径支持单文件加载与定位。若扩展分段播放，需要专门的原生资源加载和播放通道，对每个子请求执行权限检查。HLS 还需要处理清单刷新、轨道选择和媒体分片。SABR 需要单独实现传输会话。插件未声明这些能力。

## 尚未实现的 Android 扩展

针对 `2004` 的最小改动是让宿主在媒体打开失败后失效对应的 `PluginAudioResults` 描述和核验缓存，向相同歌曲的下一次插件调用传递脱敏 HTTP 状态或续址原因。当前宿主可复用结果 15 秒。插件将 Android 播放查询缓存限制在 10 秒内，只有宿主再次调用时才有机会更新。

**以下仅为范围说明，未实施，也不表示已经得到授权。** 路径相对于 `app/src/main/java/org/feoearth/coda/`。各项可单独评估，均应对所有平台插件通用。现有播放器验证、沙箱、网络域名授权、重定向检查和凭据隔离必须保留。

| 范围 | 可能需要的改动及影响 |
| --- | --- |
| `plugins/CodaRuntime.kt`、`plugins/PluginAudio.kt` | 协商可选传输能力，校验有效期和同轨刷新句柄。保持旧插件的单 URL 行为，不改变现有插件格式 |
| `PlaybackService.kt`、`OfficialAudio.kt`、`PlaybackQuality.kt` | 主播放器和 AutoMix 备用播放器都禁用视频轨。检查复合 MP4 的真实音频轨、解码器和码率，杜绝把总码率算作音频码率 |
| `StreamingAudioCache.kt`、`AudioDownload.kt`、`DownloadRights.kt` | 禁止混合视频文件进入纯音频缓存和下载目录。避免过期、不同账号或格式间复用错误字节 |
| `plugins/PluginMedia.kt`、`MediaRequests.kt`、`PlaybackRecovery.kt`、`PlaybackRouting.kt` | 每跳复核网络许可，只允许经宿主验证的无凭据请求上下文。处理失败描述失效、一次受控原位续址与定位，保持手动锁定音源 |
| 通用 Media3 DataSource 与测试 | 分段传输需独立设计与授权。覆盖 Android 8 起的解码器差异、两个播放实例、缓存权限、其他插件和平台回归。无需内置 YouTube 专属业务 |

即使实现这些扩展，也不能保证解决特定账号的 403、必须经官方播放器完成的广告或验证。任何 Android 变更都需要事先说明并另获明确许可。
