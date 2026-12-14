# YouTube Music for Coda

独立的第三方平台插件，适配 iOS、iPadOS、macOS 上的 Coda 和 Android 兼容宿主。插件版本 **1.1.0**，采用 Coda 插件格式 1，最低宿主协议版本 0.1.7。使用 TypeScript 开发，安装包只有一个 CommonJS 入口。运行时只需宿主提供的 JavaScriptCore 或 QuickJS 与 Coda API。

**登录入口有变更。** 「网页登录」现在先显示系统文件选择器。可导入本人的 YouTube 专用会话 JSON，或选择 [webview.json](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.1.0/login/webview.json) 打开原有网页。这两种方式无需 Google Cloud 配置。另有实验性的 macOS 系统浏览器 OAuth。详见[登录与权限](LOGIN.md)。

**先了解播放限制。** 本版适合搜索、发现音乐、获取歌词与管理歌单。只接受平台明确允许、无需解密或额外请求头、无广告流程的直连音频。联网样本返回的四档音频均需要官方播放器处理，未能在插件内实播。安装插件或拥有会员资格都不保证可取流。遇到 `no-stream` 时，可用官方播放器，或由 Coda 匹配其他已授权音源。

## 安装与更新

- [下载 youtube-music.codaplugin](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.1.0/youtube-music.codaplugin)，在 Coda 的插件设置中从本地文件安装。
- 持续订阅时，将下面的地址加入「设置 → 插件 → 插件源」。选择 YouTube Music，核对作者、域名及权限后启用。

```text
https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json
```

[版本记录与校验文件](https://github.com/FeoEarth/Codaplugin_YTMusic/releases)提供 ZIP 文件本身的 SHA-256。安装包、校验文件和更新元数据随 Git 标签保存。插件源指向确切版本，清单的 `updateURL` 查询主分支的 `update.json`。本版没有作者签名，SHA-256 可核对下载内容，不能证明作者身份。

## 功能

| 功能 | 行为与边界 |
| --- | --- |
| 搜索与资料 | 支持歌曲、专辑、歌手、歌单、建议词、按 ID 批量补全歌曲。详情保留可用的歌手和专辑 ID、封面、时长。 |
| 发现 | 首页使用当前会话的推荐。仅有歌单时取首个推荐歌单里的歌曲。个人电台使用推荐曲目作为种子，另支持从歌曲发起电台、相似歌曲、相似歌手、新专辑、地区榜单、心情与曲风分类。分类采用平台顺序。 |
| 歌词 | 先检查正常授权下的歌词页。存在真实时间轴时返回逐行 LRC，否则保留纯文本。缺少歌词标签时返回空结果。Coda 根据歌曲搜索与歌词接口完成跨源匹配和融合。 |
| 评论 | 从音乐播放页读取热门、最新及后续页。相对发布时间与缩写计数为近似值，时间未知时为 0。原版宿主会重映射非数字评论 ID，未提供评论写操作。 |
| 账号 | 无需登录即可使用游客模式。支持选择会话文件、备用网页登录、macOS 桌面 OAuth、恢复和验证会话、读取资料及切换账号。会员仅采用明确的布尔标记，未知时不猜测。 |
| 音乐库 | 登录后读取自己的及已收藏歌单、喜欢的歌曲、收藏的专辑、关注的歌手、历史记录。历史接口通常按日期分组，未补造精确时间。 |
| 写操作 | 喜欢或取消喜欢歌曲、收藏或移除歌单与专辑、关注或取消关注歌手、新建公开或私密歌单、改名、删除、增删曲目。批量操作分批提交，出现部分成功需先刷新。 |
| 播放与上报 | 从当前播放器应答选择可用音轨并返回真实档位、格式和码率。AAC 可供双端使用，Opus 限 Android。仅在登录、实际选中过可播放音轨且宿主发出开始事件后，一次性访问平台给出的播放记录地址。 |

### 登录与隐私

| 使用方式 | 如何开始 |
| --- | --- |
| 本人浏览器会话 | 在常用浏览器正常登录后，选择自己保管的 YouTube 专用 Cookie JSON。支持三组配对名称和显式账号序号。导入后删除文件与副本。 |
| 备用网页 | 保存 [webview.json](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.1.0/login/webview.json) 并在文件选择器中打开。它仅用于选择隔离网页，无账号信息。Google 可能拒绝嵌入式网页。 |
| macOS 桌面 OAuth | 本人持有 Desktop 客户端时，可使用[本地回调工具](tools/oauth-desktop)和系统浏览器完成 PKCE 授权。安装包不包含私有客户端凭据。移动端不使用桌面回环或电视设备码。 |

登录成功需要平台返回账号标识和已登录的私有歌单库。Google 颁发令牌不能保证 InnerTube 接受它。**尚未使用真实账号验证这些路径。** [登录指南](LOGIN.md)列出文件格式、权限、操作步骤、异常处理、第三方实现对照及 SDK 限制。

凭据由宿主账号存储管理。会话切换或退出会清除内存缓存并废弃迟到响应。OAuth 可刷新，Cookie 过期需重新登录。不要把 Cookie、令牌、授权码、回调文件、原始网络记录或完整播放链接发给任何人。

清单申请 `net`、`ui.web` 与 `files.pick`。文件权限用于读取用户明确选择的文件。无通配域名、插件存储、独立密钥槽或中转服务。网络接口拒绝重定向、关闭共享 Cookie 罐。诊断只记录固定文本与 HTTP 状态。

| 授权域名 | 用途 |
| --- | --- |
| `youtubei.googleapis.com` | 游客只读 InnerTube 与公开逐行歌词，无账号凭据 |
| `music.youtube.com` | 网页登录入口、登录后的请求。只有该域的 InnerTube 请求携带会话凭据 |
| `youtube.com` | Android 隔离网页向插件交付 YouTube 父域 Cookie 时需要精确授权 |
| `oauth2.googleapis.com` | Google OAuth 换码、刷新和撤销，授权同意页通过系统浏览器打开 |
| `s.youtube.com` | 平台返回的播放记录路径，禁用 Cookie 和授权头 |

音频和图片由宿主加载。插件只返回限定 Google 媒体域名下的 HTTPS 地址。不会解开 `signatureCipher`、生成完整性证明、规避付费或地区限制、跳过广告、提取 DRM 密钥或将请求转交第三方。

### 跨平台迁移与音源优选

在有迁移入口的宿主中选择源歌单和目标账号。导出时，插件读取歌单与可见曲目；导入时，宿主按歌名、歌手和时长匹配，插件按匹配出的 YouTube ID 创建或更新目标歌单。两个方向都要求对端插件提供相应能力。匹配失败、不可见歌曲及同名版本需要核对。迁移不会复制音频、会员权益、评论或历史。Coda 也可用同一搜索接口执行跨平台音源优选。

SDK v1 未提供独立的迁移任务、全局账号选择、播放器网页嵌入或歌词融合控制接口。这些交互由宿主决定，插件不会自行访问其他平台的凭据。宿主未提供迁移界面时，只能使用其现有歌单功能。

## 本地开发

构建工具需要 Node.js 22 或更新版本及 npm。构建不需要宿主仓库、Python、私钥或服务令牌。

```sh
npm ci
npm test
npm run probe-auth
npm run live
YTM_LANG=zh-Hans npm run live
YTM_LANG=zh-Hant npm run live
(cd dist && sha256sum --check SHA256SUMS)
```

`npm test` 先检查 SDK 声明摘要与 TypeScript 类型，再构建并从压缩包加载入口运行离线测试。单独打包可运行 `npm run build`。输出在 `dist/`，其中 `plugin/` 可以供宿主调试加载。联网测试需要 curl，只发送游客只读请求，不请求媒体文件，不写账号数据。输出区分 `PASS`、`LIMITED` 与 `FAIL`。

`npm run probe-auth` 只读 Google 授权元数据，检查无凭据令牌请求被拒以及匿名账号接口的响应。

可选回调工具的开发验证需要 Go 1.22 或更新版本。先运行 `npm run build`，再在 Linux 或 macOS 执行以下命令。集成检查在本机回环上运行真实工具，使用合成授权码和拒绝换码的测试接口。

```sh
(cd tools/oauth-desktop && go test ./... && go vet ./...)
node scripts/check-loopback.mjs
```

真实 JS 桥接协议测试需要两个宿主的只读源码路径、JavaScriptCore 的 jsc 命令和支持 Uint8Array.fromBase64 的 QuickJS。脚本仅读取宿主预加载代码，模拟原生网络、加密、计时和登录回调。兼容测试不修改或编译宿主。

```sh
CODA_ROOT=/path/to/Coda CODA_ANDROID_ROOT=/path/to/Coda_Android \
JSC=/path/to/jsc QJS=/path/to/qjs npm run engines
```

- `sdk/coda.d.ts` 固定原版 SDK。更新时核对接口、摘要及 [第三方声明](THIRD_PARTY.md)。
- `src/auth.ts` 实现账号生命周期，`src/signin.ts` 处理登录交互，`src/session.ts` 筛选 Cookie，`src/oauth.ts` 负责令牌管理。
- `src/client.ts` 管理传输。读请求短时合并、最多缓存 8 项，常规条目 45 秒，播放器 12 秒。网络错误或 5xx 最多重试一次，429 遵守 Retry-After。写操作不自动重试。
- `src/items.ts`、`src/pages.ts` 与 `src/tree.ts` 解析已知结构。完整读取遇到循环游标、超过 50 页或宿主超时会失败，避免把截断结果用于迁移。取消依赖宿主停止调用和插件会话失效检查。SDK 没有 AbortSignal。
- `src/index.ts` 同步注册能力。其余模块按搜索、目录、发现、账号库、播放、歌词及评论分工。
- [测试与限制](VERIFICATION.md)记录本版证据和未覆盖范围。接口属于非公开的 InnerTube，可能随时改变。

## 发布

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
