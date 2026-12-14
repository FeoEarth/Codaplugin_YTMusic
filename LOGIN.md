# YouTube Music 登录

在 Coda 中选择 **YouTube Music → 网页登录**，直接在官方页面登录本人账号。无需文件、Google Cloud 配置或外部程序。游客可以跳过登录。

| 设备 | 操作 |
| --- | --- |
| iPhone、iPad、Mac | 在 Google 页面登录。等 YouTube Music 加载并显示自己的账号，再点窗口上方的「完成」。 |
| Android | 在 YouTube Music 页面点「登录」，完成 Google 验证后等待窗口自动关闭。 |

如果 1.2.0 曾在 HTTP 200 后提示「账号资料未确认」，请升级到 **1.2.1** 后重新打开网页登录。旧版没有保存的会话字段需要从新的网页登录取得。有效的旧账号可以继续使用。登录完成后先核对账号，再进行收藏或歌单编辑。

## 如何判断失败在哪一步

HTTP 200 只说明请求收到了成功状态的 HTTP 响应。音乐站点仍可能返回游客页面、接口错误或无法识别的账号资料。1.2.1 的提示会在可用时带上阶段、HTTP 状态和接口错误码。例如 `[menu/200/401]` 表示账号菜单收到了 HTTP 200，但响应体内的接口错误码为 401。

| 阶段与错误 | 含义与操作 |
| --- | --- |
| `web` · `invalid-state` | 尚未回到正确站点，或返回地址中的账号序号有冲突。重新打开网页登录，完成全部验证后再返回。 |
| `cookies` · `missing-cookie` | 关窗时没有收到可用的完整 YouTube 登录配对。Android 可能提前结束。重新登录若仍出现此项，请记录设备和宿主版本。 |
| `cookies` · `session-invalid` | 返回记录重复、格式无效或浏览器存储区冲突。插件停止使用这批记录。 |
| `context` · `invalid-state` | 页面与返回地址的账号序号不一致或格式无效。请确认登录的是预期账号。 |
| `menu`、`channel`、`library`、`profile` · `session-invalid` | 平台明确返回游客状态。需要重新登录。 |
| `refused` | 账号请求被接口拒绝，或音乐库返回错误提醒。检查账号权限与平台提示。 |
| `invalid-profile` | 当前频道没有可核实的标识、选择不唯一或与旧账号不一致。请在官方页面核对频道。 |
| `invalid-response` | 无法解析响应、缺少活动账号、缺少登录标记或无法识别私有歌单库。可记录提示中的阶段和状态码，检查插件更新。 |

诊断会区分首次菜单检查 `menu`、必要时的当前频道确认 `channel`、私有歌单库 `library`、宿主随后发起的资料复核 `profile`。支持脚本日志的宿主还能看到 `YTM auth` 后的固定阶段和原因，如 `session-guest`、`api-denied`、`bad-json`、`menu-missing`、`identity-mismatch`、`library-signal` 和 `library-structure`。Android 会过滤插件日志，首次登录失败时请留意简短的屏幕提示。[宿主协议限制报告](HOST_LIMITS.md)解释了哪些信息可能缺失。

**反馈只需提供设备平台、宿主和插件版本、失败阶段、错误类别与状态码。** 请勿发送 Cookie、令牌、密码、账号资料、完整网址、原始请求响应或未遮挡的截图。Google 若拒绝嵌入式网页登录，请遵循官方页面提示，或关闭窗口继续使用游客模式。已有本人专用会话文件时可参阅[高级备用方案](advanced/README.md)。正式版不会在失败或取消后打开文件选择器。

## 验证与隐私

1. 正式版仅申请 `net` 和 `ui.web`。Google 在官方页面处理密码。插件不注入脚本、不改写浏览器身份、不访问系统浏览器目录。只接受 HTTPS 的 YouTube Music 返回地址，以及可用于该站点的 YouTube 登录记录。忽略 Google 登录站点记录。
2. 至少需要同域、同存储区的一对有效记录。按 `SAPISID` 与 `SID`、安全 3P 配对、安全 1P 配对的顺序选择签名依据，同时保留同一会话内允许的配套记录。Android 请求这三对和 `HSID`、`SSID`、`APISID`。Apple 回传完整列表时还可保留相同作用域的 SID 时间与安全记录。恢复会话时重新校验名称、值和总长度。
3. 新网页登录向 `music.youtube.com` 发出一次同站点只读请求，拒绝重定向，禁用共享 Cookie 罐。只解析网页配置中的账号序号与访客上下文，不运行远程脚本。优先核对返回 URL 顶层的 `authuser` 与 `SESSION_INDEX`。均缺失时只验证默认序号 0，不尝试其他账号。缺少可选配置时仍须通过后续检查。网页显示已登录、访客标识和 HTTP 200 都不能证明账号身份。
4. `account/account_menu` 必须返回唯一的当前账号资料。使用其频道 ID 或 `@handle`。若只返回账号名称，才通过 `account/accounts_list` 检查平台明确选中的唯一频道。拒绝信息冲突，不取第一项，不使用昵称、邮箱或访客标识充当账号 ID，不执行切换频道操作。
5. 首次登录还必须通过 `FEmusic_liked_playlists` 检查，要求明确的登录标记和可识别的列表或空库提示。明确的游客标记优先于其他信号。宿主复核资料时，返回的身份必须与已保存账号匹配。缺少会员字段时会员状态保持未知。
6. 只有通过检查的会话才交给宿主保存。登录凭据及访客上下文按账号隔离，不发送到统计或公开歌词接口。取消、切换账号和退出时废弃迟到结果。兼容 1.0.0 至 1.2.0 的有效会话，包括 macOS 已有授权的刷新与撤销。退出清除本地状态，需要管理远端会话时请访问 [Google 账号安全设置](https://myaccount.google.com/security)。

## 源码对照

- [Metrolist 登录页](https://github.com/MetrolistGroup/Metrolist/blob/e090e8a8e343a17ee0e5a4a8bd33418fe7a80230/androidApp/src/main/kotlin/com/metrolist/android/ui/screens/LoginScreen.kt)等待返回音乐站点，结合站点会话和页面配置确认账号。其依赖 [InnerTubeX](https://github.com/MetrolistGroup/innertubex/blob/96a4731632ef132eee52c8bdfd028c2dd62e194a/src/commonMain/kotlin/com/metrolist/innertubex/InnerTube.kt) 优先使用 `SAPISID` 生成签名，保留 Cookie 和账号序号。[频道响应模型](https://github.com/MetrolistGroup/innertubex/blob/96a4731632ef132eee52c8bdfd028c2dd62e194a/src/commonMain/kotlin/com/metrolist/innertubex/models/response/AccountsListResponse.kt)明确区分已选与其他频道。Coda 插件不接管品牌频道委托或替用户切换账号。
- ytmusicapi 的[浏览器认证](https://github.com/sigma67/ytmusicapi/blob/28e00ddc0fffb69d65656d18af35845d656b3096/ytmusicapi/auth/browser.py)使用 Cookie 和 `X-Goog-AuthUser`。[辅助函数](https://github.com/sigma67/ytmusicapi/blob/28e00ddc0fffb69d65656d18af35845d656b3096/ytmusicapi/helpers.py)读取访客配置并用安全 3P Cookie 生成签名。[账号解析](https://github.com/sigma67/ytmusicapi/blob/28e00ddc0fffb69d65656d18af35845d656b3096/ytmusicapi/mixins/library.py)允许频道句柄缺失。插件只保留限定的会话字段，并单独核实可用于 Coda 的账号标识。
- [YouTube.js](https://github.com/LuanRT/YouTube.js/blob/0868d70cb47d48029cdffa6bc3e2b314c8601676/src/utils/HTTPClient.ts)区分浏览器会话签名和 OAuth Bearer。正式包只提供直接网页登录，不借用第三方应用凭据。桌面 OAuth 实验仍在[开发工具目录](tools/oauth-desktop/README.md)。[移动端回环限制](https://developers.google.com/identity/protocols/oauth2/resources/loopback-migration)与[设备授权适用条件](https://developers.google.com/identity/protocols/oauth2/limited-input-device)仍然适用。

[本版离线验证与真机验收范围](VERIFICATION.md)
