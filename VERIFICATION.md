# YouTube Music 1.1.0 for Coda

本版重构账号登录。**「网页登录」会先打开系统文件选择器。** 现有 1.0.0 的有效会话仍可恢复。升级增加 `files.pick` 权限和 Google 令牌域名，宿主可能要求重新确认。

- iOS、iPadOS、macOS 和 Android 可选择本人的 YouTube 专用会话 JSON，无需配置 Google Cloud。导入后请删除明文副本。
- 若使用原有隔离网页，先保存并选择 [webview.json](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.1.0/login/webview.json)。此文件不含凭据。Google 可能拒绝嵌入式登录。
- macOS 新增实验性系统浏览器 OAuth 2.0 授权码流程，采用 PKCE S256。需要自己控制的 Desktop 客户端及本仓库的本地回调工具。移动端未启用桌面回环或电视设备授权。
- 所有登录都需通过账号和私有歌单库检查。支持令牌刷新、轮换、按账号隔离、取消、退出及宿主发起的 OAuth 撤销。

**真人账号登录和私有接口尚未实测。** 未借用第三方应用凭据，未提供免配置的一键 Google OAuth。[登录指南及认证机制审计](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.1.0/LOGIN.md)包含文件格式、操作步骤、安全提醒和平台限制。

## 下载与订阅

- [youtube-music.codaplugin](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.1.0/youtube-music.codaplugin)
- [持续订阅地址](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json)
- [本版 index.json](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.1.0/index.json) 和 [update.json](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.1.0/update.json)
- [SHA256SUMS](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.1.0/SHA256SUMS) 和 [完整源码](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/v1.1.0)

安装包直接读取版本标签内的文件，无需附件服务。安装包未做作者签名。ZIP 的 SHA-256 为

```text
196f20dcce5c6989ecada938cd22a2ab631cf711bef09314bf7ec57f61350691
```

## 联网实测

2026-12-14，Linux x86-64。未使用个人账号、客户端密钥或真实令牌。未对 YouTube 执行写入操作。

| 检查 | 结果 |
| --- | --- |
| Google 授权元数据 | HTTP 200，确认授权、换码与撤销端点及 S256 支持 |
| 无客户端、无授权码的换码请求 | HTTP 400，`invalid_request`，确认服务拒绝缺少凭据的请求 |
| `youtubei.googleapis.com` 匿名账号菜单与歌单库 | 均为 HTTP 200，均有 `logged_in=0`，未出现活动账号。登录实现拒绝该响应 |
| `music.youtube.com` 账号菜单与歌单库 | 网络代理拒绝 CONNECT，HTTP 403。没有收到站点响应，无法据此判断平台是否接受凭据 |

使用安装包运行 `npm run live`，由 curl 实现游客只读网络桥。每轮覆盖搜索、目录、列表续页、首页推荐、电台、相似歌曲、排行榜、分类、歌词与评论。三轮歌词样本均为纯文本。测试计数包含复用的响应和多请求操作。

| 语言 | 请求 | 通过 | 受限 | 失败 |
| --- | ---: | ---: | ---: | ---: |
| English | 27 | 30 | 1 | 0 |
| 简体中文 | 29 | 30 | 1 | 0 |
| 繁體中文 | 29 | 30 | 1 | 0 |

三轮直连音频均受限。播放器返回 HTTP 200 和 `OK`，每次 4 条音频均带 `signatureCipher`，直连音轨 0 条，广告位 2 个。插件返回 `no-stream`，没有下载音频或规避限制。

## 本地与兼容性验证

| 检查 | 结果 |
| --- | --- |
| 协议与源码 | 原版 Coda SDK v1，最低宿主 0.1.7。声明文件与上游 `1e8deb6` 逐字节相同，TypeScript 严格检查通过。两端宿主只读 |
| 离线自动测试 | `npm test` 30 项通过，0 跳过。含身份与库双重检查、域名和配对校验、回调错配、退出与取消、刷新合并、连续轮换、授权错误脱敏、禁止重放写操作、打包与索引 |
| JavaScriptCore 与 QuickJS | JavaScriptCoreGTK 2.54.3 使用 Coda 原版预加载脚本，覆盖 ios 与 macos 配置。iPadOS 共用 ios 接口。QuickJS 2026-06-04 使用 Android 宿主预加载脚本。每个配置均执行 15 个能力、52 个方法 |
| 本地 OAuth 工具 | Go 1.27.5 的 4 项测试通过竞态检测和 `go vet`，交叉编译 macOS arm64 与 amd64 成功。集成检查使用真实回环监听器和临时文件，对接安装包，核对挑战值、拒绝合成授权码并验证文件清理 |
| 构建与发布 | `npm audit` 已知漏洞 0 项，actionlint 本地静态检查通过。独立目录重新安装依赖并跨时区构建，安装包与元数据逐字节相同。未运行 GitHub Actions |

引擎检查运行真实 JavaScript 预加载代码，原生文件选择、网页、网络和加密回调使用测试替身。另用 Node 加密模块核对 PKCE。Cookie、macOS OAuth 的音乐库、个性化推荐、收藏、歌单读取与编辑、会员标记均只做了合成响应回归。会员状态缺少明确布尔值时保持未知。

## 尚未验证

- 未在真实 iPhone、iPad、Mac 或 Android 设备上安装并完成文件选择、网页登录、系统浏览器授权、回调、密钥存储或多账号恢复。
- 无可用的本人 Google OAuth 客户端和账号会话，未证实 Google 会颁发可访问当前 InnerTube 的桌面令牌，也未验证具体账号所需的最小 Cookie 集、令牌续期与撤销。
- 未执行真实歌单或收藏写入、跨平台迁移、平台播放上报、音频实播、音源切换或宿主歌词融合。
