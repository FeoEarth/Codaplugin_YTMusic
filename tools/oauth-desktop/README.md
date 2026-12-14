# 实验工具 · macOS 系统浏览器 OAuth

此工具已从正式登录流程移出。它只供有自己桌面 OAuth 客户端的开发者测试，不随订阅或 Release 发布。**Google 授权成功不保证能访问 InnerTube。** 用于管理 YouTube 账号的 `https://www.googleapis.com/auth/youtube` 权限范围较广，包含写权限。授权前请核对应用和账号。不接受他人的请求文件或回调。

## 本地构建

在仓库根目录执行 `npm ci`、`npm run check`、`npm run build:oauth`。在测试环境中手动安装 `dist/experiments/oauth.codaplugin`。它使用同一插件和平台 ID，会替换原有安装。仅实验包的「网页登录」可选择本工具的请求与回调文件。正式版不会接收这些文件。

## 使用步骤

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

## 授权流程和安全边界

- 回调工具只监听 `127.0.0.1` 的临时端口。目标地址由端口和固定路径 `/` 构成。工具用系统随机源生成 256 位 `state`。仅接受一次有效 GET，校验 Host、路径、时限、state、可选签发者和参数唯一性。拒绝同时带错误和授权码的响应。
- 插件独立生成 256 位 PKCE 随机数，以十六进制编码成 64 字符验证串，只把 S256 挑战发到 Google 授权页面。验证串保留在本次调用中。插件再次核对回调地址、state、有效期和可选签发者，通过 HTTPS 表单向 Google 换取令牌。本地工具接触不到验证串、访问令牌或刷新令牌。
- 获取明确的 Bearer 令牌、有效期、所需范围和刷新令牌后，插件调用 `account/account_menu`。必须能解析活动账号及频道 ID 或 handle。随后检查 `FEmusic_liked_playlists` 的已登录标记和列表结构。HTTP 200、公共首页、游客数据或授权码均不足以确认登录。缺少明确标记的接口版本可能导致登录被保守拒绝。
- 只有 `music.youtube.com` 的登录态 InnerTube 请求会带 Bearer 或 Cookie。两类请求头互斥。授权与刷新仅使用 `oauth2.googleapis.com`。不发送到歌词公共接口、统计地址、媒体地址或第三方服务器。网络请求关闭共享 Cookie 罐并拒绝重定向。
- 凭据由 Coda 的账号存储管理。插件不使用额外持久存储。桌面凭据仅在 macOS 中使用。令牌到期前两分钟尝试刷新，同一活动授权共用刷新请求，令牌轮换后通过 `refreshSession` 返回宿主。服务省略新刷新令牌时保留原值。SDK 由宿主发起持久化，进程在下一次维护前意外中止可能需要重新授权。
- 会话切换或退出会废弃旧客户端、缓存与迟到结果。查询非活动账号时只使用该账号传入的凭据。Cookie 没有可用的自动续期协议。退出清除本地状态，仅当宿主调用 `revoke` 时才向 Google 申请撤销对应 OAuth 授权，撤销可能影响同一项目的其他授权。授权后若账号验证失败，可在 [Google 的第三方连接](https://myaccount.google.com/connections)中移除授权。
- 读取遇到 401 最多刷新重试一次。写请求不会重放。网络异常与 403 不直接判定账号已失效。刷新时 `invalid_grant` 要求重新登录。429 暂停后再试。诊断只记固定类别与 HTTP 状态，不回显服务端原文、文件内容、请求体、凭据或回调。


## 离线验证

运行 `npm test` 后，在仓库根目录运行 `node scripts/check-loopback.mjs`。测试使用真实的本机监听和文件选择替身，用合成授权码触发被拒绝的换码请求，不访问 Google。Go 测试可在本目录执行 `go test ./...` 和 `go vet ./...`。
