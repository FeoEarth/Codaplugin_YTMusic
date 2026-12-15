# 高级备用方案 · 导入本人的会话

仅在网页登录无法使用且已有本人专用会话文件时考虑此方案。[下载 1.2.8 手动导入版](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.8/advanced/youtube-music-import.codaplugin)，用[校验清单](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.8/SHA256SUMS)核对。此包只在这里提供，不加入插件源。

在 Coda 中从本地文件安装。导入版与正式版使用相同插件 ID 和平台 ID，会替换当前版本。请勿先卸载，以免丢失宿主保存的账号。宿主可能要求重新确认权限或选择已保存账号。只有在这个版本中，「网页登录」才会打开文件选择器。

## 导入步骤

1. 在自己的常用浏览器中正常登录 [YouTube Music](https://music.youtube.com/)，核对当前账号。如果浏览器或受信任的本地工具支持按站点导出，选择仅含本人 YouTube 会话的 JSON。仅保留这次登录所需的 YouTube 会话记录。浏览器不支持安全导出时，请使用正式版或游客模式。插件无法直接访问系统浏览器的 Cookie。
2. 在 Coda 的「网页登录」中选该文件。Coda 授予插件该文件的读取权限。插件向 YouTube Music 发起账号和歌单库检查。成功后核对频道与昵称，再执行收藏或歌单编辑。
3. 删除明文导出文件及传输副本，留意回收站和云同步。iOS 文件选择器可能另存副本，SDK 没有删除文件的接口。Cookie 可代表账号执行操作，泄露时请到 [Google 账号安全设置](https://myaccount.google.com/security)检查并退出对应会话。

文件采用 UTF-8，最多 32 KiB、128 条记录。可以是 Cookie 对象数组，或仅有 `cookies` 数组与可选数字 `authUser` 的对象。每项需要 `name`、`domain` 和 `value`。两条记录应属于同一域与同一浏览器存储区，仅接受 YouTube 父域或 music.youtube.com。路径如有填写应为 `/`。有期限的记录按 Unix 秒核对。过期、分区、重复、跨站、名称不配对或不适用于该域的凭据不能用于登录。

| 匹配顺序 | 签名所用 Cookie | 会话 Cookie |
| --- | --- | --- |
| 1 | `SAPISID` | `SID` |
| 2 | `__Secure-3PAPISID` | `__Secure-3PSID` |
| 3 | `__Secure-1PAPISID` | `__Secure-1PSID` |

插件要求至少一对完整记录，并保留同域、同存储区中其他符合条件的表内记录及 `HSID`、`SSID`、`APISID`、`SIDCC` 和 `__Secure-1PSIDTS`、`__Secure-3PSIDTS`、`__Secure-1PSIDCC`、`__Secure-3PSIDCC`。Cookie 请求头的值不超过 16 KiB。音乐站点专用记录只在原域使用。仅在这些记录明确属于 YouTube 父域且需要核对频道时，才会向 `www.youtube.com` 查询频道列表。导入版不读取登录网页配置。多账号浏览器可显式指定从 0 到 9 的 `authUser`，默认 0。它是这次浏览器会话中的账号序号，插件不自动遍历账号。建议每个账号使用独立浏览器配置。品牌频道的委托切换未实现。

**文件应始终由本人保管。** 不要导出整个浏览器资料库、安装来历不明的扩展、粘贴他人提供的脚本或上传凭据。插件不接受密码、完整 HTTP 请求头、浏览器数据库、第三方 OAuth 配置或裸令牌。不要把任何凭据发给开发者或写进 issue。

登录时仍会验证账号和音乐库。登录成功后可手动安装[同版本正式包](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.8/youtube-music.codaplugin)恢复直接网页登录。后续从订阅更新也会回到正式版。插件可以恢复相同格式的会话，宿主是否保留账号及重新授权由其安装策略决定。
