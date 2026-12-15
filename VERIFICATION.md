# YouTube Music 1.2.9 for Coda

[下载 1.2.9 正式包](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.9/youtube-music.codaplugin) · [固定版订阅](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.9/index.json) · [持续更新订阅](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json) · [SHA-256](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.9/SHA256SUMS)

**从 1.2.9 候选版升级时，请下载正式包并覆盖安装，无需先卸载。** 部分 Android 宿主忽略 `-rc` 后缀，可能不会提示更新。正式版显示 `1.2.9`，Android 安装摘要以 `bc4f2bc656ba` 开头。从 1.2.8 升级可直接在原插件源检查更新。网页登录、已有会话和网络权限保持不变。

## 播放改进

- 优先选择原视频的独立音轨。Android 支持 AAC 和 Opus，Apple 端使用 AAC。对部分公开视频和 MV，可按原视频 ID 补查其他可用文件。备用 MP4 须确认只有可用的音频轨。插件不会自动换曲或切换账号。
- Android 针对约 50–55 秒停播的反馈，在交付大于 1 MiB 的文件前额外检查跨过 1 MiB 的区间。每个待检查文件会多用一次请求和最多 256 KiB 流量，首播可能稍慢。
- 当第一段可读、后段返回 403 时，插件可向原播放器重新确认一次授权，核对新签名或同一录音的其他可用编码。相同有效地址再次交付时，尽量保持播放编号一致。
- iOS 和 iPadOS 交付已知长度的 AAC 前检查文件头和另一段数据，发现失效地址时可重新确认同轨授权。macOS 继续沿用原有交付方式。

**此次只发布插件。** 播放中的分段读取和失败通知取决于 Android 宿主支持。插件无法接管正在播放的请求，服务器仍可能拒绝后续读取。**50–55 秒停播是否已在真机解决仍待确认。**

## 发布验证

| 检查 | 结果 |
| --- | --- |
| 构建与回归 | 210 项通过，0 项跳过。两次本地构建的校验值一致。对照候选提交 [8c51f3ef9840](https://github.com/FeoEarth/Codaplugin_YTMusic/commit/8c51f3ef98408cf3c0c56a5aa3eb840862e50ff2)，包内仅变更名称、版本、来源注释及候选版诊断标识 |
| 宿主兼容 | JavaScriptCore 和 QuickJS 共 6 组桥接测试通过。另用 Android 测试宿主的安装检查器核对摘要，用桌面 JNI QuickJS 加载正式包，验证注册、缓存和刷新。桥接测试使用受控响应 |
| 游客接口 | 简体中文、繁体中文和英文共 97 次只读请求，117 项检查通过。取得 6 份音源描述 |
| 分段读取 | 候选版配合 Android 测试读取器，在受控播放器响应下读取公开 AAC 样本。57 次连续 HTTPS 请求取得完整文件，约 14 分 48 秒音频解码及四处跳转结果与参考文件一致 |
| YouTube 实播 | 分别尝试游客歌曲与公开视频。云端代理建立连接时返回 `CONNECT 403`，未收到 YouTube 媒体服务器响应。未验证游客、免费账号或 Premium 的真机整曲出声、拖动、后台播放及连续切歌 |

## SHA-256

| 对象 | 摘要 |
| --- | --- |
| `youtube-music.codaplugin` | `f4f15357a067adeac5af873c1e5a45de53c5ef41ead9781fbdfaaa1069956d28` |
| Android 安装内容 | `bc4f2bc656ba80b7ee9e71dddb4f05ab471cb6ef6d35e5d998730b38115c8b12` |
| `index.js` | `60dc157b8947c271f57238d6a0c9386ed1f70d869618ec519c271a2825fb5d55` |

使用非官方接口可能违反服务条款或触发账号验证、限制。部分曲目仍需使用官方播放器。反馈时请勿附带账号、Cookie、令牌或完整媒体地址。

[登录与隐私](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.9/LOGIN.md) · [播放与限制](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.9/PLAYBACK.md) · [诊断指南](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.9/DIAGNOSTICS.md)
