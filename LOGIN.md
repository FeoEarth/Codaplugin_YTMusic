# 登录与权限

适用于插件 1.1.0。游客可直接使用。需要账号时，先在 Coda 中选 YouTube Music 的「网页登录」。SDK v1 的这个按钮没有自定义方式选择器，因此本版首先打开系统文件选择器。只在本机选择文件，取消即结束。

| 你已有的条件 | 在选择器中打开 | 可用平台 |
| --- | --- | --- |
| 本人浏览器的 YouTube 专用会话 JSON | 自己的会话文件 | iOS、iPadOS、macOS、Android |
| 希望尝试原有的隔离网页 | [webview.json](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.1.0/login/webview.json) | 同上，取决于 Google 和宿主 |
| 本人拥有的 Google Desktop 客户端，且能运行本地回调工具 | 工具刚生成的 `request.json`，授权后选 `callback.json` | 仅 macOS，实验性 |

前两种无需 Google Cloud 配置。没有可分发的本项目 OAuth 客户端，移动端不提供一键 Google OAuth。所有方式都要由 YouTube Music 识别账号并确认音乐库访问。真实账号尚未实测，详见[验证记录](VERIFICATION.md)。

## 导入本人的会话

1. 在自己的常用浏览器中正常登录 [YouTube Music](https://music.youtube.com/)，核对当前账号。如果浏览器或受信任的本地工具支持按站点导出，选择仅含本人 YouTube 会话的 JSON。尽量只保留一对下表中的 Cookie。浏览器不支持安全导出时，请选另一种登录方式。插件无法直接访问系统浏览器的 Cookie。
2. 在 Coda 的「网页登录」中选该文件。Coda 授予插件该文件的读取权限。插件向 YouTube Music 发起账号和歌单库检查。成功后核对频道与昵称，再执行收藏或歌单编辑。
3. 删除明文导出文件及传输副本，留意回收站和云同步。iOS 文件选择器可能另存副本，SDK 没有删除文件的接口。Cookie 可代表账号执行操作，泄露时请到 [Google 账号安全设置](https://myaccount.google.com/security)检查并退出对应会话。

文件采用 UTF-8，最多 32 KiB、128 条记录。可以是 Cookie 对象数组，或仅有 `cookies` 数组与可选数字 `authUser` 的对象。每项需要 `name`、`domain` 和 `value`。两条记录应属于同一域与同一浏览器存储区，仅接受 YouTube 父域或 music.youtube.com。路径如有填写应为 `/`。有期限的记录按 Unix 秒核对。过期、分区、重复、跨站、名称不配对或不适用于该域的凭据不能用于登录。

| 匹配顺序 | 签名所用 Cookie | 会话 Cookie |
| --- | --- | --- |
| 1 | `__Secure-3PAPISID` | `__Secure-3PSID` |
| 2 | `__Secure-1PAPISID` | `__Secure-1PSID` |
| 3 | `SAPISID` | `SID` |

只会发送选中的一对，平台可能要求额外的会话信息而拒绝访问。多账号浏览器可显式指定从 0 到 9 的 `authUser`，默认 0。它是这次浏览器会话中的账号序号，插件不自动遍历账号。建议每个账号使用独立浏览器配置。品牌频道的委托切换未实现。

**文件应始终由本人保管。** 不要导出整个浏览器资料库、安装来历不明的扩展、粘贴他人提供的脚本或上传凭据。插件不接受密码、完整 HTTP 请求头、浏览器数据库、第三方 OAuth 配置或裸令牌。不要把任何凭据发给开发者或写进 issue。

## 备用网页登录

将 [webview.json](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.1.0/login/webview.json) 保存为 JSON。这个可重复使用的公开文件只包含 `{"method":"webview"}`，没有账号信息。选它后，插件会通过 `openWebSession` 打开固定的 YouTube Music 页面，向宿主请求第一对 Cookie。原版宿主可能在检测到其中一个 Cookie 时就关闭页面，插件仍会检查两者。

Google 可能拒绝嵌入式页面，或者宿主不具备隔离网页能力。此时可以退出，改用本人会话导入或游客模式。插件不改写浏览器身份，不自动切换登录方式，也不会在授权失败后假装账号已登录。1.0.0 已保存的有效账号可直接恢复。

## macOS 系统浏览器 OAuth

此路径供有自己桌面 OAuth 客户端的用户测试。**Google 授权成功不保证能访问 InnerTube。** 用于管理 YouTube 账号的 `https://www.googleapis.com/auth/youtube` 权限范围较广，包含写权限。授权前请核对应用和账号。不接受他人的请求文件或回调。

1. 使用自己控制的、已启用 YouTube Data API 的 Google 项目，配置同意屏幕和允许的用户。使用 [Desktop app 类型](https://developers.google.com/identity/protocols/oauth2/native-app)的客户端配置文件。将其放在私人目录，避免云同步和源码目录。若项目处于测试状态，授权可能很快失效。
2. 在 Mac 上用 Go 1.22 或更新版本构建本仓库的可选回调工具。它只用标准库，不连接互联网。以下命令在仓库根目录执行，最后一行使用本人的配置文件路径。

   ```sh
   cd tools/oauth-desktop
   go test ./...
   go build -trimpath -o oauth-desktop .
   ./oauth-desktop /path/to/desktop-client.json
   ```

3. 工具在用户主目录下新建随机命名的 `Coda-OAuth-…` 私有目录。保持终端打开，五分钟内从 Coda 的「网页登录」选择该目录下的 `request.json`。插件调用 `openExternal` 启动 Google 系统浏览器授权。若出现文件选择窗口，先切换到浏览器完成操作。
4. 浏览器返回本机回环地址后，在 Coda 的第二个文件选择窗口选择同一目录下的 `callback.json`。等待 Coda 核对账号。若拒绝授权，选择回调文件会得到拒绝提示，也可直接取消。
5. 在终端按 Ctrl+C 清理临时文件。工具正常超时也会清理。若被强制结束，请删除残留目录。请求文件含本人客户端配置，回调文件含短期授权码。两者均应保密。取消后不要重用旧文件，重新运行工具。

### 授权流程和安全边界

- 回调工具只监听 `127.0.0.1` 的临时端口。目标地址由端口和固定路径 `/` 构成。工具用系统随机源生成 256 位 `state`。仅接受一次有效 GET，校验 Host、路径、时限、state、可选签发者和参数唯一性。拒绝同时带错误和授权码的响应。
- 插件独立生成 256 位 PKCE 随机数，以十六进制编码成 64 字符验证串，只把 S256 挑战发到 Google 授权页面。验证串保留在本次调用中。插件再次核对回调地址、state、有效期和可选签发者，通过 HTTPS 表单向 Google 换取令牌。本地工具接触不到验证串、访问令牌或刷新令牌。
- 获取明确的 Bearer 令牌、有效期、所需范围和刷新令牌后，插件调用 `account/account_menu`。必须能解析活动账号及频道 ID 或 handle。随后检查 `FEmusic_liked_playlists` 的已登录标记和列表结构。HTTP 200、公共首页、游客数据或授权码均不足以确认登录。缺少明确标记的接口版本可能导致登录被保守拒绝。
- 只有 `music.youtube.com` 的登录态 InnerTube 请求会带 Bearer 或 Cookie。两类请求头互斥。授权与刷新仅使用 `oauth2.googleapis.com`。不发送到歌词公共接口、统计地址、媒体地址或第三方服务器。网络请求关闭共享 Cookie 罐并拒绝重定向。
- 凭据由 Coda 的账号存储管理。插件不使用额外持久存储。桌面凭据仅在 macOS 中使用。令牌到期前两分钟尝试刷新，同一活动授权共用刷新请求，令牌轮换后通过 `refreshSession` 返回宿主。服务省略新刷新令牌时保留原值。SDK 由宿主发起持久化，进程在下一次维护前意外中止可能需要重新授权。
- 会话切换或退出会废弃旧客户端、缓存与迟到结果。查询非活动账号时只使用该账号传入的凭据。Cookie 没有可用的自动续期协议。退出清除本地状态，仅当宿主调用 `revoke` 时才向 Google 申请撤销对应 OAuth 授权，撤销可能影响同一项目的其他授权。授权后若账号验证失败，可在 [Google 的第三方连接](https://myaccount.google.com/connections)中移除授权。
- 读取遇到 401 最多刷新重试一次。写请求不会重放。网络异常与 403 不直接判定账号已失效。刷新时 `invalid_grant` 要求重新登录。429 暂停后再试。诊断只记固定类别与 HTTP 状态，不回显服务端原文、文件内容、请求体、凭据或回调。

## 参考实现与适用条件

| 依据 | 核实结果与本插件的处理 |
| --- | --- |
| [Coda SDK v1](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK/GUIDE.md)与[原版界面](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/Sources/Coda/Features/Pages/Plugins/PluginInterface.swift) | `openExternal` 只负责打开链接，未返回授权结果。`openWebSession.finish.urlPrefix` 可捕获隔离 WKWebView 内的导航。插件无法注册自定义系统回调、应用链接或本地 HTTP 监听器。 |
| Android 兼容宿主 | 部分满足回调和 state 条件的 `openWebSession` 请求可以交给系统浏览器，宿主实现支持部分深链和回环回调。插件不能改变宿主注册信息或 Google 认可的客户端类型。 |
| [YouTube.js OAuth2](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/core/OAuth2.ts) 和 [HTTPClient](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/utils/HTTPClient.ts) | 包含电视设备授权、轮询和令牌刷新。请求可携带 Bearer，或使用 Cookie 签名和账号序号。本项目没有沿用电视客户端凭据获取逻辑。 |
| [ytmusicapi 授权说明](https://github.com/sigma67/ytmusicapi/blob/28e00ddc0fffb69d65656d18af35845d656b3096/docs/source/setup/oauth.rst)与[请求头实现](https://github.com/sigma67/ytmusicapi/blob/28e00ddc0fffb69d65656d18af35845d656b3096/ytmusicapi/ytmusic.py) | 设备流程要求自有 TV 与受限输入设备客户端。其 OAuth 路径使用 Bearer 和秒级 X-Goog-Request-Time，浏览器路径从 Cookie 构造签名。此实现可作为兼容性参考，无法证明桌面客户端当前能使用私有接口。 |
| [Metrolist 登录界面](https://github.com/MetrolistGroup/Metrolist/blob/e090e8a8e343a17ee0e5a4a8bd33418fe7a80230/androidApp/src/main/kotlin/com/metrolist/android/ui/screens/LoginScreen.kt)与[会话管理](https://github.com/MetrolistGroup/Metrolist/blob/e090e8a8e343a17ee0e5a4a8bd33418fe7a80230/shared/src/commonMain/kotlin/com/metrolist/shared/auth/AuthManager.kt) | 使用网页 Cookie、账号序号、访问者与委托会话信息，识别三类签名 Cookie。该路径依赖宿主提供的浏览器能力。插件只接收用户选择的文件或 SDK 明确返回的 Cookie。 |

[Google 设备授权](https://developers.google.com/identity/protocols/oauth2/limited-input-device)面向电视等受限输入设备。手机、平板与普通电脑不因插件 SDK 缺少回调就符合资格。Google 已[停止移动客户端使用回环回调](https://developers.google.com/identity/protocols/oauth2/resources/loopback-migration)，桌面客户端仍可使用。Google 对原生应用、嵌入式浏览器和客户端标识有[专门政策](https://developers.google.com/identity/protocols/oauth2/policies)。本项目未使用电视设备码、他人客户端密钥、移动端桌面身份、废弃的 OOB 粘贴码或第三方授权中转。[YouTube Data API 授权](https://developers.google.com/youtube/v3/guides/authentication)也没有承诺兼容非公开的 YouTube Music InnerTube。
