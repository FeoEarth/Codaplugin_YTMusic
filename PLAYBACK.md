# YouTube Music 1.2.8 播放与实测

Android 用户在使用包含[Android 修复 `1ff9c6cae303`](https://github.com/FeoEarth/Coda_Android/commit/1ff9c6cae303c5b9db353fa0f1bef3dedad1bea9)的宿主测试构建后确认可以播放。1.2.8 保留 1.2.7 的播放逻辑，沿用 `playback.audio@1`。旧宿主仍可能在取得 206 后核验失败。详见[回读对照](docs/ANDROID_READER.md)和[原生交付链路](NATIVE_PLAYBACK.md)。

## 如何试听

Android 从较早版本升级且尚未授权时，在「权限管理 → 高级网络设置 → 网络权限」单独打开 `*.googlevideo.com` 并保存。保留原有播放和登录设置。无需开启「所有公网域名」，无需退出登录。

1. 在 Coda 里选择 YouTube Music 搜索歌曲。输入 `video: 关键词`、`视频：关键词`、`影片：關鍵字` 或 `mv: 关键词` 可以直接搜索音乐视频。也能粘贴 HTTPS 格式的 YouTube Music 或 YouTube `watch` 链接、`youtu.be` 短链。插件仅拿视频 ID 向 Music 查询，分享参数不参与请求。
2. 选择你想听的版本。普通搜索优先保留歌曲结果，服务明确返回无结果页时才补查视频。视频结果来自 YouTube Music 的视频目录，能搜到不保证能在设备或地区播放。插件不会把封面相似的其他版本替换进队列。
3. 实播验收时，记录播放状态、实际音质、未缓存位置拖动和切歌结果。看到错误请保留业务码。请勿提交账号、链接、Cookie 或原始请求。

### 核对正式版

正式版显示 `1.2.8`，Android 安装摘要以 `581bd334c7fe` 开头。[完整校验值](VERIFICATION.md)分别列出压缩包、安装内容和入口文件的摘要。第三方 `1.2.8-fix` 的版本号与本版相同。若宿主没有提示更新，可从本地文件覆盖安装正式包。

## 验证页与播放授权

`913` 表示服务明确要求人机、年龄或内容验证。HTTP 200 也能带这样的拒绝。Android 网页版插件在取流时向宿主请求一次 `ui.openWebSession`，地址固定为当前视频的 YouTube Music 页面。验证后请按「已完成验证，重新检查」。不要在第三方页面输入 Google 凭据。取消后不重试。音质探测、`910`、`922`、`923` 不触发这个窗口。

当前检查的 [Android 宿主](HOST_LIMITS.md#android-网页验证) 把该接口限于登录调用。无法打开时，插件保留原来的验证错误和提示。每个会话五分钟内至多尝试打开一次，用户切换账号后旧窗口的结果作废。Cookie 导入版、OAuth 实验版和 Apple 端没有此取流弹窗。

验证窗口隔离，插件不会将账号 Cookie 写入页面或接收新账号。按下确认按钮后，插件仅在返回来源正确时用原会话重新查询一次，重新校验视频 ID、账号状态、播放限制和每一档格式。如果网站要求在同一个浏览器会话继续，插件可能依然得到 `913`。需要登录时请使用 Coda 账号页。官方页面能播放也不代表 Coda 收到了音频。

## 游客、免费账号与 Premium

| 身份 | 真实观测 | 仍需验证 |
| --- | --- | --- |
| 游客，云端 | 1.2.8 的三语游客检查返回 6 份 M4A 音源描述。另一次整曲检查在代理连接阶段收到 `CONNECT 403` | 无法读取音频或验证出声与拖动 |
| 游客，历史对照 | 候选 E 在 Android 路径检查 6 条，在 Apple 路径检查 3 条。每条路径均在首次 CDN 请求时遇到 `CONNECT 403` | 隧道建立失败，没有收到 CDN HTTP 响应、整曲字节、解码结果或设备声音 |
| 游客，SG | 候选 J 已校验包哈希。一次指定公开 ID 的播放查询要求验证，报 `913` 后停止 | 没有读取媒体，也没有观察真机 WebView |
| 免费账号 | 用户此前说明使用普通免费账号，换用修复读取器的 Android 测试构建后反馈可以播放。此前有三次广告限制和一次宿主交付后失败 | 未独立核对成功场次的账号权益、曲目范围、实际档位、整曲、后台、切歌与双向定位 |
| Premium | 没有使用真实会员账号 | 账号、媒体读取、解码与出声均待验。会员标记不能代替曲目授权 |

用户的 1.2.6 与候选 A 取流记录都走到了播放状态检查之后的音频交付阶段，没有证据指向 `913`。游客对照中另有四首歌共 16 条独立音轨带 `s` 和 `lsig`，没有完成的媒体签名。`lsig` 不能代替媒体签名。另有已签名的公开视频，可以进入地址选择阶段。结果随曲目、账号、地区和时间变化。

**验收范围**　这次真机反馈只覆盖用户报告的 Android 组合，未推断其他账号或曲目均能播放。Apple 真机、游客和 Premium 仍待验证。仅返回 URL、HTTP 200/206 或自动换源均不算原音轨出声。[检查记录](VERIFICATION.md)

## 分开处理广告素材和原曲

候选 F 收到已填充的插播广告就停止。`-615` 说明有插播素材、广告服务插播点、MP4 候选和纯音频许可，没有记录是否提供跳过控件。

候选 G 将独立广告视频的 `layoutId` 与控件对应的 `triggeringSourceLayoutId` 一一匹配。广告和歌曲的视频 ID 必须不同，`skipAdRenderer` 必须包含 `skippableRenderer`，两边的 `skipOffsetMilliseconds` 必须相同。支持同一响应带未填充素材的广告服务查询。缺少控件、仅有预览或倒计时、明确不可跳过、出现额外广告段或无法配对时仍停止。

只有播放状态为 `OK`、视频 ID 一致、明确允许纯音频，并且原视频 `streamingData` 的文件签名覆盖媒体身份、格式和期限，才会尝试交付该文件。插件直接略过分开的广告素材，不加载广告网址、不计时，也不发送展示、跳过或完成事件。倒计时仅用于核对配对关系，不能证明网页已允许立即跳过。SDK 缺少官方播放器的广告状态及控件接口。这种本地处理可能违反平台服务条款，服务仍可能拒绝媒体请求。

候选 H 也识别规范的十进制毫秒字符串和渲染器旁的统计字段。多余的渲染器、冲突标识、缺少跳过控件和不同的时间仍会停止交付。新版会在 Android 的业务码里区分这些原因。

## 处理规则

| 条件 | 1.2.8 的处理 |
| --- | --- |
| 播放状态 | 使用当前身份及 `WEB_REMIX` 的纯音频请求。同一视频的主入口或播放按钮返回 `playerParams` 时，按平台含义传给 `player.params`，仅保留在该会话内两分钟，最多 96 项。拒绝登录失效、身份降为游客、地区或年龄限制、视频不符等情况。只有明确的会员拒绝归为 `911` |
| 直播 | 真实直播、即将开始、流式地址及分段格式单独处理。有固定时长的点播也可能带 `liveStreamabilityRenderer` 的轮询和结束画面字段，仅凭这些字段不再报 `918` |
| 广告 | 忽略已停用的旧配置和无配置的空预测记录。独立广告素材按上方规则配对。其余广告流程停止交付 |
| 签名 | 保留平台已签地址的查询字节和顺序，识别表单里的已签地址或明文签名。对下述支持的常规 `s` 封装做本地还原，另对匹配的媒体地址处理 `n`。兼容 `signature_cipher` 别名、明文签名与基础地址分列、内外层签名重复且一致的封装。`922` 指未能还原的 `s`，`923` 在广告流程判断时就停止，无法据此判断签名能否还原。冲突或不完整的签名封装另记 `935`。这些情况均不能说明需要会员 |
| 纯音频 | 明确拒绝仍报 `917`。若缺少可选的许可结构，必须同时有 `OK`、相符的视频 ID、独立音轨、带完成签名和有效期的 HTTPS 媒体地址、相符的音频 MIME。证据不足时保留 `934`。完整性由服务器在媒体请求阶段校验 |
| 交付 | 优先原声，结合格式及地址上的语言与音轨信息判断默认音轨。支持 MP4 AAC，Android 另支持 WebM Opus。显式编码优先，缺失时仅按已知音频容器与 itag 配对。区分动态范围压缩与 DRM。不把混合视频、清单、SABR 入口或需要自定义请求头的地址交给播放器 |
| 音质 | 先看平台档位，缺失时用码率分类。实报码率优先，同轨文件大小与时长可用于估算并标 `≈`。只有档位时不虚构码率。高档受限时优先返回可用低档并标实际音质。没有可用源则保留 `no-stream` 供宿主换源 |
| 缓存 | 音质查询和取流共享已完成的数据。每个会话最多缓存 4 首，常规搜索与首页使用另一组缓存。长期有效的响应最多保留 45 秒，媒体和响应有效期各预留一分钟。跟随请求最多等待首个请求 600 毫秒，取消后独立重试，不复用悬挂的 Promise |

完整业务码见[诊断表](DIAGNOSTICS.md#播放与音质)。扩展网络权限、反复登录或购买 Premium 均不能保证解决 `923`。

## 常规媒体签名

候选 E 使用公开的 Music 前端版本作为冷启动值，从正常请求的同源响应中读取明确的版本、公开构建标识和签名时间戳。把发出请求用的配置绑定到对应响应。前端版本与播放器签名布局分别判断。更新或矛盾的布局不能使用旧规则。已有完整签名的资源可以独立检查。缓存更新不需要额外下载播放器脚本。

### 候选 H 的媒体地址处理

[YouTube.js](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/Player.ts#L129-L205) 和 [InnerTubeX](https://github.com/MetrolistGroup/innertubex/blob/96a4731632ef132eee52c8bdfd028c2dd62e194a/src/commonMain/kotlin/com/metrolist/innertubex/cipher/YouTubeCipherService.kt#L135-L215) 对签名 `s` 和媒体参数 `n` 分别处理。G 只处理前者。H 在签名还原及播放条件检查后，对原文件执行一次本地 `n` 变换，直接地址与表单封装走相同流程。预读、缓存和宿主返回使用同一地址。

仅对已匹配 `6a2b8527 / 20796` 规则的 `WEB_REMIX` 文件生效。文件须有有效期和完整签名，签名范围须包含 `id`、`itag`、`mime`、`expire`。`n` 必须单独出现且未被 `sparams` 或 `lsparams` 覆盖。当前仅处理 17 至 20 个 Base64URL 字符的输入。保持其他查询字段和编码逐字节不变。已受签名保护或不匹配的参数原样保留，重复参数拒绝交付。分段入口在变换前后均排除。

真机 G 曾在分离广告后对 AAC 首段收到 HTTP 403。旧日志没有保存任何地址字段，无法回溯该请求的 `n` 或判断具体拒绝原因。H 不会因 403 自动切换客户端、伪造证明、重放请求或执行远端脚本。

候选 A 使用当前天数估计 `signatureTimestamp`。候选 B 将请求与解析规则固定到同一公开播放器版本 `6a2b8527`，时间戳 `20796`。该版本由 SG 读取的公开播放器元数据确认。时间戳选择签名布局，不是登录信息或播放权限。插件只做固定的本地字节重排，不执行脚本、不生成签名、不处理人机验证令牌。

只有服务返回 `OK`、视频 ID 一致、广告检查通过且没有许可证、直播或额外请求头要求的音轨，才会进入封装还原。还需要 HTTPS 媒体地址的 `id`、`itag`、`mime` 和 `expire` 都在 `sparams` 中，格式与音轨一致。还原后检查 Base64URL 编码和 DER 整数结构。签名真伪最终由媒体服务器确认。未知布局、版本变化或缺少证据会保留限制。单独的 `lsig` 无法满足此条件。

一次真实游客响应对照确认有一条公开视频从候选 A 的 `922` 变为候选 B 的 Opus 地址。此次检查停在媒体连接阶段，不能据此推断播放成功率。候选 B 仍将 `923` 的广告交互留在官方播放器。

## Android 原生读取

当原声 AAC 的索引、签名关联字段和音轨信息能互相印证时，Android 由宿主发起首个媒体请求，省去一次插件预读。成功的插件调用可能只有一次 `player` 请求。请继续看宿主核验和第一帧音频输出。[选择条件与限制](NATIVE_PLAYBACK.md#j-如何决定由谁首读) · [核验失败时的诊断](DIAGNOSTICS.md#宿主核验失败)

J 也修复了两个签名整数各占 30 字节时对合法 95 字符数据加一个填充字符的误拒。用 [yt-dlp EJS 的独立测试](docs/PLAYER_REFERENCE.md)核对已知播放器版本。这个边界修复只影响交付前的选择，无法解释已经取得 206 的请求。

## 候选 I 的媒体重定向

候选 H 日志中的 8 次登录态媒体读取都收到 302 并停在「重定向授权」。H 对媒体请求也禁止重定向。I 只对选定媒体的匿名 GET 手动核验最多三次跳转，保留原始文件和音轨身份，由宿主逐次检查网络权限。通过预读后交付最终节点。无需新增域名、重新登录或开启全网权限。具体规则见[原生媒体交付](NATIVE_PLAYBACK.md#cdn-重定向与宿主核验)。

同一份日志还出现一次游客请求读到 HTTP 206，随后 Android 独立核验失败。请分别记录登录态和游客的实际出声、拖动及切歌情况。再次失败时，保留同一条链路的 `getAudioSource`、CDN 状态、`lx.verify` 与 `plugin.audio` 结果。日志不要附带媒体地址。

## 从播放查询到媒体读取

候选 E 将已完成的媒体检查绑定到响应和选档。并发调用最多等待 400 毫秒，避免被取消的调用永久占用后续请求。HTTP 410 或读取期间即将到期时，只在预算内重查一次同一视频，核对原始音轨及交付身份并重新读取首段。HTTP 401、403、限流、授权拒绝均不会触发这个流程。没有播放中的插件续址回调。

在 6 条真实游客响应中抽查每条首个独立音轨，均为 `WEB_REMIX` 已签名地址，均未附 `cver` 和 `cpn`。样本包括需要广告的内容，结构统计不代表有播放权。候选 C 参照 [YouTube.js 的版本字段](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/Player.ts#L206-L227)与[媒体读取](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/utils/FormatUtils.ts#L38)，只对通过检查、签名绑定音轨的 Music 地址补齐缺少且未受签名保护的字段。沿用查询时的客户端版本，并为该次交付生成随机播放编号。已有播放编号、签名覆盖范围和原始查询顺序保持原样。宿主实际发送开始事件时才按原规则上报，使用本次交付的编号。

Android 在插件预读路径对选中的文件读取 4 KiB 首段，不携带 Cookie 或授权头。收到 200 或 206 但文件不符时，可检查另一条独立表示及备用 MP4。备用 MP4 必须有明确纯音频授权和有效签名，双端都检查音轨，最多补读至 128 KiB。只有该路径会在无独立音轨时由音质查询发起预检。Apple 常规独立 AAC 仍由宿主直接读取。401、403、网络失败和宿主拒绝均不会触发换格式。详见[实际交付](NATIVE_PLAYBACK.md#mp4-的实际交付)。

[Metrolist 使用的 InnerTubeX 客户端表](https://github.com/MetrolistGroup/innertubex/blob/96a4731632ef132eee52c8bdfd028c2dd62e194a/src/commonMain/kotlin/com/metrolist/innertubex/extraction/strategy/PlaybackClientCatalog.kt#L274-L286)将 `WEB_REMIX` 的播放查询与 Google Video 媒体请求分开。其[媒体证明规则](https://github.com/MetrolistGroup/innertubex/blob/96a4731632ef132eee52c8bdfd028c2dd62e194a/src/commonMain/kotlin/com/metrolist/innertubex/extraction/strategy/PlaybackClientCatalog.kt#L41-L48)要求与视频绑定的来源证明，会员有时适用不同规则。这是第三方实现的判断。现有 SDK 没有为插件签发该证明或移交官方播放器会话的接口。插件不生成或借用证明。新增的网络权限、播放编号、登录状态和已完成的媒体签名都不能代替服务端授权。单凭 403 无法判断具体缺少哪项条件，也无法确定有无会员或人机验证要求。

## 解析网站的交付方式

本次只读公开代码和协议文档。没有向第三方解析服务提交用户的搜索、播放链接、Cookie 或账号。下表描述所查源码，线上站点的具体部署可能不同。

| 项目 | 从查询到可播放字节 | 对本插件的影响 |
| --- | --- | --- |
| [cobalt API](https://github.com/imputnet/cobalt/blob/a636575b09de1fc55d9b8cd98cac88f5f2f16b42/docs/api.md#L97-L124) | 区分原站地址、服务器隧道和客户端处理。隧道可能由服务器重新封装或[调用 FFmpeg 转码](https://github.com/imputnet/cobalt/blob/a636575b09de1fc55d9b8cd98cac88f5f2f16b42/api/src/stream/ffmpeg.js#L52-L90) | 参考[原始音轨选择](https://github.com/imputnet/cobalt/blob/a636575b09de1fc55d9b8cd98cac88f5f2f16b42/api/src/processing/services/youtube.js#L465-L484)。只收到原站直链时，手机仍需单独通过 CDN 检查 |
| [Piped Backend](https://github.com/TeamPiped/Piped-Backend/blob/6d0ad0698947ad3b4da72ec89d277c2f9a8ec187/src/main/java/me/kavin/piped/utils/CollectionUtils.java#L51-L67) | 保存格式、码率、长度与音轨身份，将媒体地址[改写到代理](https://github.com/TeamPiped/Piped-Backend/blob/6d0ad0698947ad3b4da72ec89d277c2f9a8ec187/src/main/java/me/kavin/piped/utils/URLUtils.java#L51-L56) | 同档位优先使用服务标明的默认音轨。备用容器仅限同一音轨 ID，缺少 ID 时要求两边都没有 ID。音轨标识只在内存中比较 |
| [Invidious](https://github.com/iv-org/invidious/blob/1ee5530ccedf75aa52080643df472249d0807105/src/invidious/routes/video_playback.cr#L132-L199) | 代理按 Range 取分段并核对媒体总长度。另有 [Shaka 与浏览器媒体接口](https://github.com/iv-org/invidious/blob/1ee5530ccedf75aa52080643df472249d0807105/assets/js/sabr_player.js#L454-L525)处理 SABR | 对 206 校验范围和资源大小，必要时从 `Content-Range` 补齐总长度。QuickJS 和 JavaScriptCore 插件入口没有浏览器媒体元素或 MediaSource |

代理方案要求服务持续传输音频，处理带宽、授权、失效和拖动。增加解析站域名只会放开网络访问。官方网页独立完成会话与广告决策，`ui.openExternal` 不提供网页音频回传。现有插件没有接入第三方解析、代签或媒体转发。域名、登录、广告、媒体签名和 CDN 授权需分别验证。

## 播放器与宿主对照

- [YouTube.js 的 Music 客户端](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/clients/Music.ts)和[播放器](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/Player.ts)区分播放上下文、格式和签名。[WatchEndpoint](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/parser/classes/endpoints/WatchEndpoint.ts) 展示了播放参数的映射。[ytmusicapi 的版本提示](https://github.com/sigma67/ytmusicapi/blob/28e00ddc0fffb69d65656d18af35845d656b3096/ytmusicapi/mixins/browsing.py) 允许传入实际时间戳。插件不下载或执行播放器代码。参考 [InnerTubeX](https://github.com/MetrolistGroup/innertubex/tree/96a4731632ef132eee52c8bdfd028c2dd62e194a) 和 [QuackJS](https://github.com/MetrolistGroup/quackjs/tree/055a1cef047c97db3687ce433b51453380fab1f4) 的分层方式，未引入解释器。
- [Metrolist 解析器](https://github.com/MetrolistGroup/Metrolist/blob/585c28bf6beb9a6933e3f53ebd94a63e1ff69dd7/shared/src/commonMain/kotlin/com/metrolist/shared/youtube/playback/DefaultStreamResolver.kt)及[媒体资源模型](https://github.com/MetrolistGroup/Metrolist/blob/585c28bf6beb9a6933e3f53ebd94a63e1ff69dd7/shared/src/commonMain/kotlin/com/metrolist/shared/youtube/playback/PlaybackResource.kt)将音质、资源有效期、请求头、分段读取和 SABR 交给原生播放层处理。插件复用了分开判断交付条件和资源寿命的思路。Coda 在收到地址后自行读取、探测和解码，不回传 CDN 失败事件，无法由插件在播放中替换失效地址。
- [原版 SDK](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK/coda.d.ts) 的 `AudioSource` 只提供单一媒体 URL 与有限元数据。[Apple 端](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/Sources/Coda/Core/Plugins/ScriptAudioSource.swift)和 [Android 端](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/plugins/PluginAudio.kt)都没有 YouTube 广告事件、许可证交换、分段数据源回调或队列内可见网页播放器接口。
- [IFrame Player API](https://developers.google.com/youtube/iframe_api_reference)需要[可见的播放器与控件](https://developers.google.com/youtube/terms/required-minimum-functionality)。[嵌入广告](https://support.google.com/youtube/answer/132596)也包括不可跳过的广告。[可跳过的广告](https://support.google.com/youtube/answer/1205675)由官方播放器展示操作入口。`ui.openExternal` 可以打开官方页面，不能把它的媒体会话交给 Coda。使用非官方接口可能违反服务条款或触发账号限制，请参阅[平台政策](https://developers.google.com/youtube/terms/developer-policies)和[会员权益说明](https://support.google.com/youtubemusic/answer/6313529)。

## 复核方法

运行 `npm ci` 和 `npm run build` 后，用 curl 和 FFmpeg 执行只读测试。可通过 `YTM_VIDEO_ID` 指定一个长度为 11 的公开视频 ID，省略时从匿名搜索开始。

```sh
YTM_PLATFORM=android npm run live:playback -- --full
YTM_PLATFORM=ios npm run live:playback -- --full
YTM_PLATFORM=macos npm run live:playback -- --full --play
```

测试绑定请求 ID、响应 ID 与媒体地址。预读遇到重定向时，测试逐跳核对真实响应给出的目标与插件的下一次请求，要求最后一次通过检查的地址与交付地址完全一致。对于宿主首读的选档，工具从原始交付地址开始，按 Android 的请求头单独检查 0 到 4095 字节。各次定位及完整读取都独立核对重定向、返回区间和总长。未指定 ID 时最多检查 12 条搜索结果。选中资源或遇到明确拒绝后停止换项。只在开发机的回环地址向 FFmpeg 暴露一次性读取路径，签名地址不进入命令行或日志。测试不携带登录态。

`--full` 对时长 12 至 900 秒且不超过 64 MiB 的资源，先在两个独立解码进程中分别定位到 70% 和 30%，要求在相应位置实际发起新的 Range 请求、收到准确的 206 和总长度、读出非静音样本。随后读取完整对象，核对各段字节哈希，解码完整音轨，核对 48 kHz PCM 帧数和两个窗口的位置。时长、文件长度或音轨不一致都不通过。服务器忽略范围、定位窗口恰好静音、缺少可用索引或强可变码率也可能导致检查无法确认。

不带 `--full` 的短样本检查、`--play` 的本机 ffplay 输出和合成媒体测试都不计入 Coda 真机验收。真实设备检查项见[验收记录](VERIFICATION.md)。
