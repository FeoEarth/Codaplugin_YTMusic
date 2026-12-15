# YouTube Music 1.2.8

[下载正式插件](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.8/youtube-music.codaplugin) · [订阅源](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json) · [SHA-256 校验文件](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.8/SHA256SUMS)

## Apple 网页登录

修复了 iPhone、iPad 和 Mac 在 Google 登录后回到普通 YouTube 页面，点「完成」却被插件拒绝的问题。现在登录后等 YouTube 显示自己的账号，再点「完成」即可。无需切换到 YouTube Music 或选择文件。

本版将社区 `1.2.8-fix` 的登录思路移植到本仓库的 [1.2.7](https://github.com/FeoEarth/Codaplugin_YTMusic/releases/tag/v1.2.7)。插件只接受 YouTube 主站、移动站和音乐站的标准 HTTPS 返回地址。地址用于检查返回站点和账号序号。插件仍会核对 Cookie 作用域，在音乐站点验证当前身份和私有歌单库。诊断仅记录固定类别，不记录返回地址或账号信息。

Android 仍从 YouTube Music 网页自动完成登录。原生播放、搜索、歌词、音乐库、旧会话格式和网络权限保持不变。若旧 Android 宿主在 HTTP 206 后核验失败，仍需使用包含[读取器修复](https://github.com/FeoEarth/Coda_Android/commit/1ff9c6cae303c5b9db353fa0f1bef3dedad1bea9)的宿主。本次只发布插件。

## 升级与核对

- 已安装 1.2.7 时，在原插件源检查更新即可。有效会话可继续使用。
- **已安装第三方 `1.2.8-fix` 时，请下载上方正式包，从本地文件覆盖安装。** 该包的清单版本也为 `1.2.8`，常规更新会跳过相同版本。无需先卸载。请核对来源及权限，Android 如遇 `936`，可在插件网络权限中单独确认 `*.googlevideo.com`。
- Android 插件详情显示安装内容的摘要。正式版以 `581bd334c7fe` 开头，已核对的第三方包以 `7b6f79ed33ad` 开头。

| 对象 | SHA-256 |
| --- | --- |
| `youtube-music.codaplugin` | `0fed1e537640869956d6c728b5a4f525a975e10a0253f24a41de39352e20fff4` |
| Android 安装内容 | `581bd334c7feedae722e29a5b088cef5a60217b2a9ac55346d92fd88771edd36` |
| `index.js` | `9fe879282f74f4c1a5e60f29608efaed7357b1a343e213f321630b4c3835020e` |

## 验证范围

| 检查 | 结果 |
| --- | --- |
| 本地回归 | 191 项通过，0 项跳过。覆盖 Apple 多种返回地址、错误站点、提前结束、账号冲突、Cookie 隔离、游客拒绝和私有库验证。比对 1.2.7 正式包，入口脚本仅登录逻辑与版本来源注释有变化 |
| 宿主兼容 | JavaScriptCore 和 QuickJS 加载两个宿主的预加载脚本，常规与高级入口共 6 组通过，覆盖 15 项能力和 52 个方法。网页返回、网络和账号由测试程序模拟 |
| Android 读取 | Android 插件检查器核对安装摘要，桌面 JNI QuickJS 加载正式包并注册 15 项能力。240 组时长检查通过，3 份本地生成的音频文件在格式探测后均可回读文件头 |
| 公开登录入口 | 实际请求 Google 登录入口，HTTP 302 指向 Google 登录页并保留 YouTube 返回目标。公开授权与匿名检查 8 项通过，6 项音乐站和主站直连接口在云端不可达。未输入账号凭据 |
| 游客检查 | 三语只读检查共 98 次请求，0 次断言失败，取得 6 份 M4A 音源描述。整曲测试在建立代理连接时收到 `CONNECT 403`，未读到 YouTube 媒体，无法验证解码或拖动 |

本版未使用真实 Google 免费或 Premium 账号，未在 Apple 或 Android 真机复测登录、私有库和播放出声。此前 Android 播放反馈见 [1.2.7 验证记录](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.7/VERIFICATION.md)。Google 可能限制嵌入式登录。使用非官方接口需考虑服务条款、账号验证和地区限制。

[登录与隐私](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.8/LOGIN.md) · [播放与限制](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.8/PLAYBACK.md) · [诊断指南](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.8/DIAGNOSTICS.md)
