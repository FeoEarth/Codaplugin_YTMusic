# YouTube Music for Coda

独立的第三方平台插件，适配 iOS、iPadOS、macOS 上的 Coda 和 Android 兼容宿主。本分支为 **1.2.7 真机候选 J**，稳定版仍是 **1.2.6**，采用 Coda 插件格式 1，最低宿主协议版本 0.1.7。使用 TypeScript 开发，安装包只有一个 CommonJS 入口。运行时只需宿主提供的 JavaScriptCore 或 QuickJS 与 Coda API。

**Android 原生播放验收失败。** 最近一次更新后 4 次取流全部失败，其中 3 次停在广告条件检查，1 次在插件交付后失败。没有已验证能解决这些问题的安装包。已在可查宿主读取器上[复现文件头回读失败](docs/ANDROID_READER.md)，真机的具体失败步骤仍未确认。

候选 J 让 Android 宿主首先读取索引和签名关联信息完整的独立 AAC。插件和宿主因此少一次重复的首段请求。其他独立音频沿用 I 的受控预读和媒体重定向检查。备用 MP4 需经音轨表确认只有一条 AAC 且没有视频轨。必须由播放器处理广告、许可或分段传输的内容仍受限制。[原生播放和宿主范围](NATIVE_PLAYBACK.md) · [验证记录](VERIFICATION.md)

**登录**　选择 YouTube Music → 网页登录，直接进入官方页面。无需选文件或配置客户端。iPhone、iPad 和 Mac 在回到 YouTube Music 后点「完成」。Android 在音乐网页点「登录」，完成验证后自动继续。[登录指南](LOGIN.md)

**Android 升级后登录报 `744`**　点「前往权限管理」→ 展开「高级网络设置」→ 在「网络权限」中单独开启 `www.youtube.com` → 点页顶「保存更改」→ 重新网页登录。保留原有域名授权，无需全部允许或重新安装。若已开启仍报错，请[检查对应的 HTTPS 地址授权](LOGIN.md#android-登录报-744)。

**Android 安装候选 J**　可用本地文件覆盖安装。打开插件「权限管理」→「高级网络设置」→「网络权限」，检查 `*.googlevideo.com`，未授权时单独开启并「保存更改」。原有登录和播放授权保持不变，无需开启「所有公网域名」。`936` 表示此项读取被宿主拦截。`937` 表示服务器拒绝媒体请求，扩大域名权限无法解决。

**核对原生读取**　J 走原生 AAC 时，插件成功记录可能只有播放查询，媒体请求由宿主发起。如果出现 `lx.verify.fail`，查看同一时间的[网络诊断与播放器错误](DIAGNOSTICS.md#宿主核验失败)。无需退出账号。

**播放公开视频**　在 YouTube Music 的歌曲搜索中输入 `video: 关键词`，或粘贴 YouTube Music、YouTube 的 `watch` 链接或 `youtu.be` 分享链接。直接选择对应版本。一般歌曲搜索保留原有排序。

**遇到 `913`**　YouTube 明确要求人机、年龄或内容验证。支持在取流时打开验证窗口的 Android 宿主可以显示对应的官方页面。完成后按「已完成验证，重新检查」。插件只用原会话重查一次。网页独立登录不会替换插件账号。宿主若拒绝打开，可在 Coda 的 YouTube Music 账号页重新网页登录，或用官方播放器。验证结果未必能跨会话生效。

**播放受限时**　请保留提示开头的编号、`J-` 构建号和路径摘要。路径中单独的 `S` 表示已分离广告素材，`N` 表示已处理选中文件的 `n`。`D` 后面的数字表示跟随的媒体重定向次数。`948` 表示目标无法核实、发生循环或超过三跳。`922` 表示签名仍未解决。`923` 表示遇到广告流程且候选有待处理的签名，此时尚未尝试还原。`937` 表示媒体请求被拒绝。出现 403 时请保留提示开头和本次取流业务码，无法仅凭这一个状态确认平台拒绝的原因。播放失败不会自动换视频、打开外部播放器或要求在搜索框输入指令。[播放说明](PLAYBACK.md) · [诊断表](DIAGNOSTICS.md#播放与音质)

**解析网站与播放器**　[对照 cobalt、Piped 和 Invidious](PLAYBACK.md#解析网站的交付方式)。插件不会向公共解析服务提交歌曲、账号或媒体地址。

**使用风险**　游客和免费账号均可搜索和查询播放条件，个人音乐库需要登录。非官方 InnerTube 接口可能变化，使用该接口或略过广告素材可能违反服务条款、触发账号安全验证或限制。Premium 无法保证第三方音源可用。请根据自己的风险承受能力选择是否登录。

## 安装与更新

- [存档 · 未通过验收的 J · 55ea89383498](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/4970be0efae52c93e209132476e45a39f791b9d7/candidates/1.2.7-J-55ea89383498/youtube-music-1.2.7-J-55ea89383498.codaplugin) · [三个 SHA-256](candidates/1.2.7-J-55ea89383498/receipt.json) · [压缩包校验](candidates/1.2.7-J-55ea89383498/SHA256SUMS) · [源码提交](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/55ea89383498bb202611a997738e4a668ca93e8a)。Android 插件详情中的安装摘要应以 `1e25f9242c40` 开头。仓库根目录保留 D 的历史文件，不要从那里安装或订阅本分支。
- [下载稳定版 1.2.6](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.6/youtube-music.codaplugin)，在 Coda 的插件设置中从本地文件安装。
- 持续订阅时，将下面的地址加入「设置 → 插件 → 插件源」。选择 YouTube Music，核对作者、域名及权限后启用。

```text
https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json
```

[版本记录与校验文件](https://github.com/FeoEarth/Codaplugin_YTMusic/releases)提供 ZIP 文件本身的 SHA-256。安装包、校验文件和更新元数据随 Git 标签保存。插件源指向确切版本，清单的 `updateURL` 查询主分支的 `update.json`。本版没有作者签名，SHA-256 可核对下载内容，不能证明作者身份。

## 功能

| 功能 | 行为与边界 |
| --- | --- |
| 搜索与资料 | 支持歌曲、公开视频、专辑、歌手、歌单、建议词和按 ID 批量补全歌曲。详情保留可用的歌手和专辑 ID、封面、时长。 |
| 发现 | 首页使用当前会话的推荐。仅有歌单时取首个推荐歌单里的歌曲。个人电台使用推荐曲目作为种子，另支持从歌曲发起电台、相似歌曲、相似歌手、新专辑、地区榜单、心情与曲风分类。分类采用平台顺序。 |
| 歌词 | 先检查正常授权下的歌词页。存在真实时间轴时返回逐行 LRC，否则保留纯文本。缺少歌词标签时返回空结果。Coda 根据歌曲搜索与歌词接口完成跨源匹配和融合。 |
| 评论 | 从音乐播放页读取热门、最新及后续页。相对发布时间与缩写计数为近似值，时间未知时为 0。原版宿主会重映射非数字评论 ID，未提供评论写操作。 |
| 账号 | 无需登录即可使用游客模式。支持直接网页登录、恢复和验证会话、读取资料及切换账号。会员仅采用明确的布尔标记，未知时不猜测。 |
| 音乐库 | 登录后读取自己的及已收藏歌单、喜欢的歌曲、收藏的专辑、关注的歌手、历史记录。历史接口通常按日期分组，未补造精确时间。 |
| 写操作 | 喜欢或取消喜欢歌曲、收藏或移除歌单与专辑、关注或取消关注歌手、新建公开或私密歌单、改名、删除、增删曲目。批量操作分批提交，出现部分成功需先刷新。 |
| 播放与上报 | 识别独立音频、已签名地址和可用音质。需要广告播放器、未知签名格式、DRM 或额外请求头时不交付该音源。优先采用平台给出的码率，仅凭同一音轨的文件大小和时长计算的平均值标记为 `≈`。AAC 可供双端使用，Opus 限 Android。仅在登录、实际选中过可播放音轨且宿主发出开始事件后，一次性访问平台给出的播放记录地址。 |

### 登录与隐私

正式版只申请 `net` 和 `ui.web`。宿主在隔离窗口中打开网页。插件校验 YouTube Cookie、活动账号和私有歌单库后，交由宿主保存凭据。切换账号或退出会清除旧会话缓存并废弃迟到响应。登录失败或取消不会弹出文件选择器。

沿用 1.0.0 至 1.2.6 的会话格式和验证流程。候选 C 仅为 Android 媒体检查新增 `*.googlevideo.com`。Android 从更早版本升级时，已有的 `youtube.com` 授权不会覆盖 `www.youtube.com`。后者只用于查询当前频道列表。当前频道没有公开句柄时，插件会核对平台明确选中的身份。Android 登录失败时，查看导出记录中的[三位业务码](DIAGNOSTICS.md)即可定位失败阶段。Google 可能限制嵌入式网页登录。需要时可查看[高级备用方案](advanced/README.md)。请勿分享 Cookie、令牌、账号信息、原始网络记录或完整播放链接。

只在媒体子域使用通配符。不申请全网权限、插件存储或独立密钥槽。共享 Cookie 罐始终关闭。仅匿名媒体 GET 可以逐跳核验并跟随同一文件的重定向。账号和 API 请求拒绝重定向。诊断只使用固定阶段、错误类别、状态码以及白名单内的结构名称、数量与布尔值。参见[故障排查](LOGIN.md)和[宿主协议限制](HOST_LIMITS.md)。

| 授权域名 | 用途 |
| --- | --- |
| `youtubei.googleapis.com` | 游客只读 InnerTube 与公开逐行歌词，无账号凭据 |
| `music.youtube.com` | 网页登录、官方验证页、一次同站点网页配置读取、账号菜单和音乐请求。仅限音乐站点或作用域未知的会话也在这里核对频道 |
| `www.youtube.com` | 仅供已确认适用于 YouTube 父域的会话查询 `account/accounts_list`。按此域单独签名，禁止重定向 |
| `youtube.com` | Android 隔离网页向插件交付 YouTube 父域 Cookie 时需要精确授权 |
| `oauth2.googleapis.com` | 仅用于刷新和撤销 1.1.0 保存的 macOS OAuth 授权 |
| `*.googlevideo.com` | 宿主加载选中的 HTTPS `/videoplayback` 文件。需要插件预读时取首段 4 KiB，必要时补读 MP4 初始化区至 128 KiB。每次检查域名授权，不携带账号凭据 |
| `s.youtube.com` | 平台返回的播放记录路径，禁用 Cookie 和授权头 |

完整音频和图片由宿主加载。Android 首读路径直接交付核对过身份、时长、大小和索引的独立 AAC。其余音轨在交付前由插件检查起始字节、容器和长度。缺少文件大小时可从有效的 `Content-Range` 读取总长度。先核对原声或默认音轨，格式回退再次核对音轨 ID、语言、音轨类型、动态范围、人声增强和档位。检查通过不保证能解码或拖动。Apple 端仅交付经过地址与授权检查的 AAC。可读取 `signatureCipher`、`signature_cipher` 或 `cipher` 内已完成的签名。对于与内置播放器版本匹配的 `s` 封装，插件只在播放状态、视频、音轨、广告、许可证和签名覆盖字段检查通过后尝试本地还原。遇到未知布局仍会拒绝交付。插件不执行远程脚本。[分离广告素材](PLAYBACK.md#分开处理广告素材和原曲)时不会模拟观看、点击或广告完成。Apple 和 Android 都会对需要确认的备用 MP4 进行匿名、限量的结构检查。

### 跨平台迁移与音源优选

在有迁移入口的宿主中选择源歌单和目标账号。导出时，插件读取歌单与可见曲目；导入时，宿主按歌名、歌手和时长匹配，插件按匹配出的 YouTube ID 创建或更新目标歌单。两个方向都要求对端插件提供相应能力。匹配失败、不可见歌曲及同名版本需要核对。迁移不会复制音频、会员权益、评论或历史。Coda 也可用同一搜索接口执行跨平台音源优选。

SDK v1 未提供独立的迁移任务、全局账号选择、播放器网页嵌入或歌词融合控制接口。这些交互由宿主决定，插件不会自行访问其他平台的凭据。宿主未提供迁移界面时，只能使用其现有歌单功能。

## 本地开发

构建工具需要 Node.js 22 或更新版本及 npm。运行成品验证脚本请使用支持直接加载 TypeScript 的 Node.js 22.18 以上版本或 Node.js 24。构建不需要宿主仓库、Python、私钥或服务令牌。

```sh
npm ci
npm test
(cd dist && sha256sum --check SHA256SUMS)
```

`npm run build` 构建常规包和手动导入版。`npm test` 额外构建独立的[桌面实验入口](tools/oauth-desktop/README.md)做隔离检查。运行全部媒体测试和双引擎测试需要 FFmpeg，含 AAC、Opus 与 MPEG-4 编码器。测试媒体在本地生成。

**复现候选**　检出 `receipt.json` 中的 `sourceCommit`，在干净工作树执行下列命令。请在独立目录中构建，以便与已安装包逐项比对。候选版本、文件名和脚本包含相同的源码提交标识。`YTM_PACKAGE` 可用于双引擎和联网测试，指定要执行的压缩包。候选构建不生成订阅条目。

```sh
npm ci
npm test
npm run build:candidate
(cd dist/candidate && sha256sum --check SHA256SUMS)
export YTM_PACKAGE="$(find dist/candidate -name "*-J-$(git rev-parse --short=12 HEAD).codaplugin" -print -quit)"
node scripts/package-id.mjs "$YTM_PACKAGE"
node --test test/package-path.test.mjs test/playback-proof.test.mjs test/native-delivery.test.mjs
```

只读联网检查需要 curl。`npm run live` 检查游客功能，可用 `YTM_LANG=zh-Hans` 或 `YTM_LANG=zh-Hant` 切换语言。`npm run probe-auth` 检查公开授权元数据与匿名接口行为。两个命令均不使用真实账号。

`npm run live:playback -- --full` 从构建包开始，使用匿名搜索、真实媒体 Range 和 FFmpeg 检查两次未缓存定位、整曲读取和完整 PCM。使用 `YTM_PLATFORM=ios` 或 `macos` 测试 Apple 选档。设置 `YTM_VIDEO_ID` 可指定一个公开 ID。追加 `--play` 只测试本机 ffplay。省略 `--full` 只做短样本检查。退出码 2 表示没有取得所要求的证据。上述命令都不能验证 Coda 真机出声。[复核方法](PLAYBACK.md#复核方法)

可用[Android 16 格式探测对照](docs/ANDROID_READER.md)检查补读后能否回到文件头。另可运行 `CODA_ANDROID_ROOT=/path/to/Coda_Android node scripts/check-android-reader.mjs`，对比 I 与当前包的[首段请求和 Kotlin 范围读取](NATIVE_PLAYBACK.md#本地复现)。[离线 EJS 对照](docs/PLAYER_REFERENCE.md)使用隔离的 QuickJS 计算已知播放器版本的参考结果。两者均为开发机测试，不会进入插件。

真实 JS 桥接协议测试需要两个宿主的只读源码路径、JavaScriptCore 的 jsc 命令和支持 Uint8Array.fromBase64 的 QuickJS。脚本仅读取宿主预加载代码，模拟原生网络、加密、计时和登录回调。兼容测试不修改或编译宿主。

```sh
CODA_ROOT=/path/to/Coda CODA_ANDROID_ROOT=/path/to/Coda_Android \
JSC=/path/to/jsc QJS=/path/to/qjs npm run engines
```

- `sdk/coda.d.ts` 固定原版 SDK。更新时核对接口、摘要及 [第三方声明](THIRD_PARTY.md)。
- `src/auth.ts` 实现账号生命周期，`src/signin.ts` 处理登录交互，`src/session.ts` 筛选 Cookie，`src/account.ts` 解析账号资料，`src/identity.ts` 校验当前账号与私有歌单库，`src/diagnostics.ts` 限制登录日志字段，`src/oauth.ts` 负责令牌管理。
- `src/client.ts` 管理传输。同一会话保留最多 10 项常规结果与 4 项播放结果。常规结果保留 45 秒，播放器最多 45 秒并受服务端有效期和媒体地址到期时间约束，首页 2 分钟，分类目录 5 分钟。并发调用只复用已完成的数据，各自计时。连续搜索最多等待同一请求 200 毫秒，搜索分页共用 15 秒请求预算。读请求遇到网络错误或 5xx 最多重试一次，429 遵守 Retry-After。权限拒绝时立即停止。写操作不自动重试。
- `src/discovery.ts` 按需读取首页和歌单预览。`src/explore.ts` 根据服务端目录查找分类入口，保留原始 `browseId` 和 `params`，将不同格式的翻页游标映射到宿主的偏移量。启动时的默认推荐入口可直接复用首页。
- `src/items.ts`、`src/pages.ts` 与 `src/tree.ts` 解析已知结构。完整读取遇到循环游标、超过 50 页或宿主超时会失败，避免把截断结果用于迁移。取消依赖宿主停止调用和插件会话失效检查。SDK 没有 AbortSignal。
- `src/library-page.ts` 读取收藏专辑与关注歌手，处理选中标签页、空库提示、网格、列表及两种翻页游标。返回登录提示、错误或不明结构时拒绝将结果当作空库。
- `src/player-config.ts` 绑定请求与响应使用的版本，`src/player-context.ts` 和 `src/ad-slots.ts` 判断直播、广告配对及播放条件，`src/formats.ts`、`src/audio-tags.ts` 和 `src/audio.ts` 解析音轨、格式和音质。`src/delivery.ts`、`src/envelope.ts`、`src/media-signature.ts` 和 `src/media-n.ts` 处理地址与签名。`src/resource.ts` 匹配资源和续址身份，`src/indexed-audio.ts` 核对音频索引和时长，`src/media.ts` 决定由宿主首读或进行有限预检。`src/playback.ts` 管理授权与上报，`src/web-verify.ts` 处理网页验证，`src/mp4.ts` 检查音轨表，`src/playback-trace.ts` 生成脱敏路径记录。
- `src/index.ts` 绑定直接网页登录入口，`src/plugin.ts` 同步注册能力。其余模块按搜索、目录、发现、账号库、播放、歌词及评论分工。
- [测试与限制](VERIFICATION.md)记录本版证据和未覆盖范围。接口属于非公开的 InnerTube，可能随时改变。

## 发布

1.2.7 必须先通过 Coda 真实播放验收。候选测试期间仅运行本地构建，不执行下方的正式发布流程，不更新订阅。

插件版本独立于 Coda。同步修改 `package.json`、锁文件和 `plugin.json`，完成测试后执行 `npm run stage-release`，更新 `VERIFICATION.md` 的版本、链接与校验值，提交并推送到本仓库。使用 GitHub CLI 在本地发布新版本。

```sh
tag="v$(node -p 'require("./package.json").version')"
git tag "$tag"
git push --atomic origin main:main "refs/tags/$tag"
npm run verify-published
gh release create "$tag" --verify-tag \
  --repo FeoEarth/Codaplugin_YTMusic --target "$(git rev-parse HEAD)" \
  --title "YouTube Music $tag" --notes-file VERIFICATION.md
```

GitHub Actions 工作流仅可手动触发。默认只校验构建产物，在 main 上明确勾选发布才会创建 Release。推送、标签及定时任务均不会自动构建。

## 许可

[AGPL-3.0-or-later](LICENSE)。本项目与 Google、YouTube 及 Coda 作者无隶属或背书关系。音乐与歌词权利归各自权利人所有。请遵守服务条款与适用法律。
