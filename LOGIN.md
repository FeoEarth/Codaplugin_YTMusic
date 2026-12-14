# YouTube Music 登录

在 Coda 中选择 **YouTube Music → 网页登录**，直接在官方页面使用本人账号。无需准备文件、配置 Google Cloud 或运行外部程序。游客可以跳过登录。

| 设备 | 操作 |
| --- | --- |
| iPhone、iPad、Mac | 在 Google 页面登录。回到 YouTube Music 后点窗口上方的「完成」。 |
| Android | 在 YouTube Music 页面点「登录」，完成 Google 验证后等待窗口自动关闭。 |

插件自动检查账号和私有歌单库。成功后请先核对昵称或频道。切换已保存账号请使用 Coda 的账号管理。升级后不必主动退出有效会话。

## 遇到问题

- **点完成后提示尚未登录**。请等页面回到 `music.youtube.com` 再点「完成」。过早结束时需要重新打开登录页。
- **Google 拒绝嵌入式浏览器**。请遵循页面提示，或关闭窗口使用游客模式。有本人专用会话文件的用户可参考[高级备用方案](advanced/README.md)。取消或出错后不会自动打开文件选择器。
- **账号或音乐库无法确认**。请检查页面显示的账号、网络和地区可用性。插件不会把公开首页或游客响应认作登录成功。未返回明确的会员标记时，会员状态保持未知。
- **旧会话失效**。重新网页登录即可。不要在问题报告中提交密码、Cookie、令牌、完整网址、账号资料或原始网络记录。

## 隐私与会话

正式版仅申请 `net` 和 `ui.web`。Google 的登录表单由官方页面处理。插件不注入脚本、不改写浏览器身份、不读取系统浏览器目录，也不请求文件权限。只接受 HTTPS 的 YouTube Music 返回地址和同一域、同一存储区的一对有效 YouTube Cookie。Apple 宿主还可能返回其他站点的 Cookie，插件会忽略这些记录。

登录后，插件要求 `account/account_menu` 给出活动账号标识，再要求 `FEmusic_liked_playlists` 带有明确登录标记及可识别的歌单库结构。检查通过后才交给宿主保存。登录请求不会把 Cookie 或 Bearer 发往统计与公共歌词接口。诊断只记录固定类别和 HTTP 状态。

1.0.0 与 1.1.0 保存的 Cookie 及账号序号继续可用。1.1.0 在 macOS 保存的有效 OAuth 会话仍可恢复、刷新和按宿主请求撤销。退出清除本地状态，切换时废弃旧客户端、缓存及迟到的结果。浏览器会话过期后需重新登录，可在 [Google 账号安全设置](https://myaccount.google.com/security)中管理设备会话。

## 源码审计与协议边界

- [Metrolist Android](https://github.com/MetrolistGroup/Metrolist/blob/e090e8a8e343a17ee0e5a4a8bd33418fe7a80230/androidApp/src/main/kotlin/com/metrolist/android/ui/screens/LoginScreen.kt) 和 [iOS 登录页](https://github.com/MetrolistGroup/Metrolist/blob/e090e8a8e343a17ee0e5a4a8bd33418fe7a80230/shared/src/iosMain/kotlin/com/metrolist/shared/ui/mobile/IosLoginScreen.kt)在新登录时直接进入 Google 登录页，等待返回音乐站点，再检查账号并保存。部分流程提供「完成登录」按钮。Coda 插件沿用直接登录和返回后校验的交互。宿主未提供同等的页面事件及频道选择界面，插件不自行枚举或切换委托频道。
- [原版 SDK](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK/GUIDE.md) 只有一个 `webLogin` 入口。[Apple 宿主](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/Sources/Coda/Features/Pages/Plugins/PluginInterface.swift)按名称检测任一 Cookie，可能在 Google 站点提前结束。URL 前缀匹配也会在目标页载入前结束。因此 Apple 端采用与 Metrolist 相同的 Google 登录起始地址，使用原生「完成」按钮，让页面先载入。
- Android 兼容宿主只交付适用于初始站点并且在允许名单内的 Cookie。手动完成按钮不返回 Cookie。因此从音乐站点开始，明确请求三组受支持的名称，自动返回后只使用一组完整配对。如果宿主只交付单个 Cookie，登录会安全终止。
- [YouTube.js](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/utils/HTTPClient.ts) 和 [ytmusicapi](https://github.com/sigma67/ytmusicapi/blob/28e00ddc0fffb69d65656d18af35845d656b3096/ytmusicapi/ytmusic.py) 都区分浏览器会话签名和 OAuth Bearer。当前正式版走浏览器会话，不发起嵌入式 OAuth 授权，也不借用其他应用的凭据。Google 仍可能限制网页登录。
- `openExternal` 不能保证把系统浏览器授权结果交还插件。移动端[回环回调限制](https://developers.google.com/identity/protocols/oauth2/resources/loopback-migration)及[设备授权适用条件](https://developers.google.com/identity/protocols/oauth2/limited-input-device)仍然适用。桌面授权实验单独保留在[开发工具目录](tools/oauth-desktop/README.md)。

[本版离线验证与真机验收范围](VERIFICATION.md)
