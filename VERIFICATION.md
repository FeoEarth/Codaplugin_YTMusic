# YouTube Music 1.2.7

[下载安装包](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.7/youtube-music.codaplugin) · [订阅源](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json) · [校验文件](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.7/SHA256SUMS)

## 原生播放

- Android 优先让宿主直接读取索引和签名信息完整的独立 AAC，减少重复的首段请求。对其他支持的音轨核对格式、媒体身份、时长、有效期及重定向。重试时保留原视频和原音轨。
- 支持搜索 `video: 关键词` 或粘贴 YouTube 分享链接。已移除 `ytopen` 搜索指令。正常播放无需外部播放器，也无需配置解析服务器。
- 保留网页登录、账号隔离及音乐库。Android 从旧版升级时，如遇 `936`，在插件的网络权限里单独允许 `*.googlevideo.com` 并保存。无需开启全部域名。
- 已安装 1.2.7 候选版时，Android 忽略版本后缀，可能不提示更新。请直接下载正式包并从本地文件覆盖安装，版本应显示为 `1.2.7`。1.2.6 用户可通过原订阅升级。

**Android 兼容性**　用户在使用包含[宿主修复 1ff9c6cae303](https://github.com/FeoEarth/Coda_Android/commit/1ff9c6cae303c5b9db353fa0f1bef3dedad1bea9)的测试构建和候选 J 后反馈可以播放。该修复让宿主保留已读的文件头和媒体索引，已提交到 Coda Android 主分支。旧宿主即使获取到 206 也可能核验失败。插件更新不包含宿主更新，本次未发布 APK。

## 安装包核对

| 对象 | SHA-256 |
| --- | --- |
| `youtube-music.codaplugin` | `30e05337b1c991680c42edb8a3010d1989abb1934931f2054cd66825e72e637a` |
| Android 插件详情中的安装摘要 | `8013721f2608700ea95fe2122b8cf470f16bf2bfcdfa90a9709064179d72b078` |
| `index.js` | `43443504c6bd5cc12f771321f3753a6f475c71722742f83c13952e0a87573c1f` |

源码基于[候选 J](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/55ea89383498bb202611a997738e4a668ca93e8a)。正式包保留其播放实现，入口脚本仅更换来源注释和候选构建标识，清单恢复正式名称和版本。正式版导出原始正业务码。候选包的负业务码、安装摘要和压缩包校验值不适用于正式包。

## 验证范围

| 检查 | 结果 |
| --- | --- |
| 插件回归 | 本地 `npm run stage-release` 完成，188 项通过，0 跳过。JavaScriptCore 与 QuickJS 使用两个宿主的预加载脚本，常规入口和高级导入入口共 6 组通过，覆盖 15 项能力及 52 个方法 |
| Android 宿主 | 包检查器核对安装摘要，开发机 JNI QuickJS 加载正式包并注册 15 项能力。240 组时长判断通过。用 Android 16 的探测函数和修复后的读取器检查三份文件，回读失败从 3/3 降至 0/3 |
| 公开音频对照 | 开发机上的 Media3 使用 Shaka 公开测试音轨完成 AAC 和 Opus 网络读取，先定位至 42 秒再回到 18 秒，随后完整读取。FFmpeg 和 libopus 解码通过。此项只核对媒体传输与解码 |
| 游客 | 正式包英文、简体中文、繁体中文只读检查共 98 次请求，0 次断言失败。6 次音源描述查询中 5 次返回 M4A，1 次受广告流程限制。云端整曲检查在代理建立媒体连接时收到 `CONNECT 403`，没有获取 YouTube 媒体。SG 此前遇到验证要求后停止 |
| 免费账号 | 用户说明使用普通免费账号，宿主修复后反馈可以播放。成功场次未独立核对账号权益、音质、视频 ID 或整曲。尚未用正式包独立验证真机后台、连续切歌、双向定位、过期刷新和切网恢复 |
| Premium 和 Apple 设备 | 未使用真实 Premium 账号。iOS、iPadOS、macOS 有 AAC 交付路径，未验证真机出声。WebM Opus 仅提供给 Android |

Android 宿主的全套运行中，1,924 项通过、49 项跳过，2 项迷你播放器界面测试失败。单独复跑相关 78 项全部通过，含上述两项。Android Lint 无错误。插件与宿主独立发布。

非官方接口可能变化，使用时需考虑服务条款、账号验证和地区限制。免费账号可使用插件。遇到必须由播放器处理的广告、许可证、DRM 或其他授权要求时，部分音源仍不可用。请勿提交账号凭据、原始日志或媒体链接。

[播放与限制](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.7/PLAYBACK.md) · [读取器复现](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.7/docs/ANDROID_READER.md) · [历史测试记录](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.7/docs/CANDIDATES-1.2.7.md) · [脱敏诊断](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.7/DIAGNOSTICS.md)
