# 登录宿主协议限制

原生播放能力、各端支持情况与 Android 变更前的建议评估范围见[原生音频与宿主边界](NATIVE_PLAYBACK.md)。仓库中没有宿主补丁或安装包。

本报告针对 YouTube Music 1.2.8。[Android 修复 `1ff9c6cae303`](https://github.com/FeoEarth/Coda_Android/commit/1ff9c6cae303c5b9db353fa0f1bef3dedad1bea9)只涉及宿主音频读取器与回归测试，登录接口没有变化。1.2.2 的业务码 `736` 表明 `webLogin` 已经通过本地 Cookie 配对检查，读取了活动账号头，随后在频道列表中没有认出账号条目。此码不能确定具体缺失的字段，也不能证明 WebView 已完成全部加载。

## Android 兼容宿主

核对了 [Android `db47527`](https://github.com/FeoEarth/Coda_Android/tree/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/plugins) 的会话检查、调用期限及预加载脚本。另将 `PluginAudio.kt`、`LxRequestScheduler.kt`、`PluginWebClient.kt`、`PluginWebPolicy.kt` 与本地只读版本 `d4de5ea` 逐字节对照，内容一致。

### Android 媒体读取和网络授权

[媒体读取](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/MediaRequests.kt)只允许 GET，重建请求并使用 `Coda Android` 标识。它不会接收插件的账号凭据、自定义标头或请求体。SDK 的 `AudioSource` 不提供可见页面、许可证、媒体完整性证明、分段读取回调或播放器错误回调。

1.2.7 允许[特定独立 AAC 由 Android 首读](NATIVE_PLAYBACK.md#j-如何决定由谁首读)。宿主保留原有的媒体权限、重定向、缓存和时长核验逻辑。SDK 没有传递已读前缀、向插件报告 `lx.verify.fail` 原因或请求同轨备用格式的接口。

从候选 C 起，Android 插件预读使用 `net.fetch`，单独需要插件的 `*.googlevideo.com` 网络授权。已有「动态公网音频」播放设置和新增的插件授权各有用途。无需开启「所有公网域名」。预读指定 `Range: bytes=0-4095`，禁用共享 Cookie、自动重定向和自动重试。从候选 I 起，插件逐跳核验指向原音轨的媒体重定向，最多跟随 3 次，仍由宿主对每一跳授权。宿主控制传输层请求头，例如 `Accept-Encoding`。如果服务器忽略 Range，SDK 无法在收到响应头时终止读取。[Android PluginHttp](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/plugins/PluginHttp.kt) 有 8 MiB 响应上限。插件限定每次预读请求最长 3.5 秒，不能保证网络消耗恰好等于 4 KiB。完整播放另由宿主请求。

### 域名声明与升级授权

- `PluginBatch.kt` 和 `NetworkTargets.kt` 中的 `retained` 保留旧授权与新清单的交集。1.2.2 升级到 1.2.3 后，`www.youtube.com` 可以已声明但未被授权。1.2.4 没有新增域名，重复升级也不会自动打开开关。
- `PluginManifest`、`PluginRecord` 分别检查声明和授权。精确的 `youtube.com` 不匹配 `www.youtube.com`。`PluginNetworkPolicy` 还会检查具体 HTTPS 地址的公网访问策略，地址上的拒绝优先。宿主可以在 HTTP 请求前拦截访问，已声明的域名被关闭时不一定出现新的授权弹窗。
- `LoginFeedback.kt` 将权限错误转换为统一说明并保留业务码和权限入口。`PluginPermissionEditor.kt` 提供单域名开关，`PluginDetails.kt` 在页面顶部保存。SDK 没有读取当前域名授权或主动申请单个域名的接口。插件沿用宿主的 `permission-denied`，在首次登录失败时尝试用 `ui.toast` 提示具体域名。后台验证遇到权限拒绝返回 `unknown`，不将会话判为失效。[单独授权步骤](LOGIN.md#android-登录报-744)
- 1.2.3 的两次真机失败均在两次音乐站点 HTTP 200 之后，出现「网络地址授权」拦截及 `744`。导出记录未保留被拦截的域名。根据请求顺序、清单变化和宿主的授权逻辑，最可能缺少 `www.youtube.com` 的授权。1.2.4 按实际请求目的地区分 `744` 与 `748`，无需从先前的 HTTP 状态推断。

### 隔离网页登录

- **完成条件与返回名单共用同一参数。** `LoginDestination` 与 `PluginWebClient` 把 `finish.cookie` 用作返回名单。页面可见以及后续轮询时，只要初始站点有任一符合条件的非空记录，宿主即可关闭窗口。名单内其余记录可能还未写入。手动完成只返回空列表，且无法与 Cookie 条件组合成「全部就绪后再确认」。URL 前缀完成同样拿不到该会话的 Cookie。
- **最终导航信息有限。** 回调只给初始站点的源地址，无法据此判断当前页已返回音乐站点或读取最终 URL 内的账号序号。`openWebSession` 不提供页面脚本执行、延迟收取或补读该隔离会话的能力。窗口关闭后等待几秒也不会改变已交回的快照。
- **诊断经过筛选。** `PluginSessions` 不转存插件自由文本日志。`CodaCalls` 将结构化错误传给宿主，`LoginFeedback.businessCode` 读取 `details.code`，`PluginLogFields.summary` 将三位数字写入插件摘要，`DiagnosticLog` 的文本导出包含该摘要。详见[业务码与导出](DIAGNOSTICS.md)。日志里的 HTTP 200 可能来自最近一次请求，不能单独证明授权、身份或歌单库检查通过。

插件仍从音乐站点开始，限定九个账号相关名称，避开游客页就能产生的偏好、访客及同意记录。缺少完整配对时在发起网络验证前停止，报告 `missing-cookie`。缺少可用的页面账号序号时只检查当前默认序号。首次登录失败会尝试显示简短的阶段提示，并通过结构化错误返回业务码。宿主在插件执行前阻止访问、提前取消或超时时，可能没有插件业务码。

### gstatic.com 与提前关窗

`PluginWebClient` 对主页面错误和子资源错误分别处理。子资源失败会记录 `ResourceError` 或相应的 HTTP 状态。主页面出错才会进入相应的加载失败处理。`PluginWebActivity` 还会把网页控制台中的脚本报错归类。某个脚本加载失败可能影响登录页，但仅靠域名或控制台错误无法确认影响范围。

登录使用原生隔离窗口。插件网络域名名单控制插件请求和可交付的登录记录，无法修复网页内部的静态资源加载。此次没有增加 gstatic 域名授权、注入脚本或修改 WebView 安全策略。两次 `744` 之前虽有网页资源错误，窗口返回后仍进入了账号菜单和频道查询阶段。没有证据表明子资源失败导致了此次权限拦截。

使用支持 Cookie 元数据的 WebView 时，宿主可传回父域信息。旧版 Android WebView 回退到只有名称和值的列表，宿主会按初始站点还原作用域。此时插件只在音乐站点使用该组凭据。插件在明确获知父域的情况下才使用 `www.youtube.com` 核对频道。

## Apple 原版宿主

对照 [SDK v1](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK/GUIDE.md) 和 [PluginInterface.swift](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/Sources/Coda/Features/Pages/Plugins/PluginInterface.swift)。自动完成按任一名称匹配，可能先在 Google 站点命中。URL 前缀也可能在目标页载入前命中。用户点「完成」时，宿主返回当前页面地址和 Cookie。1.2.8 将 Google 登录的返回目标设为 `https://www.youtube.com/`，用户在 YouTube 页面即可完成操作。插件只接受[列出的 HTTPS 站点](LOGIN.md#验证与隐私)，会忽略不适用于音乐站点的登录记录。

两端都没有向插件开放这次登录窗口的 `ytcfg` 上下文。插件只能在窗口返回后向 `music.youtube.com` 读取一次可用配置，再独立验证账号和歌单库。授权未完成、平台拒绝嵌入式网页、返回记录不全或频道身份不明确时，插件不会绕过限制或伪造成功。

## 搜索取消与探索入口

- Android 的 QuickJS 预加载脚本取消一次调用时会移除其网络回调和计时器，相关 JS Promise 可能永远不结算。1.2.2 只共享完成的数据。后续调用的计时和网络请求归自己所有。取消后即使没有任何回调，后续同词搜索也可以重新读取。原生请求由宿主管理，插件没有 `AbortSignal`。
- Android 的 `AggregateExploreStore` 可以在动态分类尚未返回时请求「推荐歌单」或「全部」。1.2.2 让这些默认入口复用推荐列表。真实分类则先核对平台目录，无法唯一识别的名称或旧标识会在本地报错，避免把任意文本当作分类参数。

## 播放与诊断

1.2.4 免费账号真机三次返回 `923`，旧版按广告和签名字段的存在判断。缺少当时的响应，无法确认是否命中新版能处理的分支。即使 HTTP 200 且服务返回纯音频允许标记，也可能缺少可交付给 Coda 的资源。详见[官方嵌入播放器、账号条件与 SDK 对照](PLAYBACK.md)。

SDK v1 的 `AudioSource` 交付单一媒体地址。没有 YouTube 官方播放器、广告播放流程、额外请求头或 YouTube DRM 许可证交换接口。`QualityOption.restriction` 可说明已识别档位的限制。Android 的 `PluginAudio.kt` 会读出这一属性。插件对齐 `PluginMedia.kt` 的 16,384 字符媒体地址上限。实际可播放性还取决于宿主媒体访问策略与设备解码器。`932` 和 `933` 仅覆盖插件查询播放信息时的权限拦截。交付地址后的媒体加载由宿主管理，SDK 没有向插件回传具体网络和解码故障。

`SourceError.details` 可以携带脱敏结构计数，Android 文本导出只保留固定摘要字段。插件把最有用的结构特征编码到三位业务码，详见[对照表](DIAGNOSTICS.md)。SDK 没有向插件开放写入诊断文件的接口。成功返回音质列表时，受限档位在 `restriction` 中标明原因，宿主可能只记录一次成功调用。

### Android 网页验证

`PluginSessions.kt` 在 `db47527` 仍只向特定 `auth@1` 登录方法开放 `ui.webSession`。插件使用原 SDK 的 `ui.openWebSession`。当前宿主拒绝时保留 `913` 与提示，不会冒充登录调用。后续宿主若放行相同协议，正式包可以在取流过程中请求打开固定 Music 来源的对应视频页面。没有版本号猜测或新增权限。

`LoginDestination.kt` 仅在未设置 Cookie 和回调前缀时接受确认按钮。`PluginWebClient.kt` 的手动确认只返回初始来源和空 Cookie 数组。窗口不注入用户会话，也不把网页凭据导入插件。确认后按原身份、原曲目重新查询一次。若服务要求同一浏览器的 Cookie 或播放器证明，这一信号无法满足要求。`getAudioSource` 可能由宿主预取或换源触发。SDK 没有前台手势标记，最终是否打开由宿主决定。
Android 网页版通过 `timeoutMs` 请求 60 秒，但实际等待还有外层时限。[CodaCalls](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/plugins/CodaCalls.kt#L73) 允许 60 秒，[PluginAudio.deadline](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/plugins/PluginAudio.kt#L246) 将订阅者等待限制在 30 秒以内。[LxRequestScheduler](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/LxRequestScheduler.kt#L545) 到期会取消该等待。若后续宿主仅开放弹窗且沿用这些时限，首次请求、人工验证和重新查询合计超过 30 秒仍可能被取消。插件无法延长宿主外层时限。

### 原生播放与诊断

宿主 `2834483ac051` 来自用户导出的环境头。GitHub 对该提交返回 422，本地也没有对应对象。只读核对的 Android 源码版本为 `db4752722bea`，不能断言两版行为完全相同。该版本没有向插件声明可禁用视频轨的能力。主播放器与 AutoMix 的默认渲染器、混合容器码率及下载处理仍需要宿主支持。插件仅将通过约束的单音轨文件交给播放器。插件没有外部播放器指令。

Android 的 `PluginSessions.kt` 丢弃脚本日志，`PluginLogFields.kt` 仅导出白名单字段。`LoginFeedback.kt` 接受 -999 到 999 的整数业务码。候选 F 用有限的负码记录失败路径。安装页的 SHA-256 按 `PluginArchive.kt` 对已安装文件计算，详见[诊断与导出](DIAGNOSTICS.md)。
