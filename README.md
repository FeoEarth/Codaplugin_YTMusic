# YouTube Music for Coda

适用于 Coda 的非官方 YouTube Music 插件。支持 iOS、iPadOS、macOS 和 Android 兼容宿主，要求插件宿主版本 0.1.7 或以上。

## 安装

将下方订阅地址添加到 Coda 的「设置 → 插件 → 插件源」。

```text
https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json
```

也可以[下载 1.2.9 正式包](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.9/youtube-music.codaplugin)手动导入。详见[发行说明与校验值](VERIFICATION.md)。

**已安装 1.2.9 候选版的用户**请用正式包覆盖安装，无需先卸载。部分 Android 宿主比较版本时忽略 `-rc` 后缀，可能不会提示更新。安装后应显示 `1.2.9`，Android 安装摘要以 `bc4f2bc656ba` 开头。

## 功能

- 搜索歌曲、音乐视频、专辑、歌手及歌单。
- 首页推荐、电台、榜单、心情与曲风分类。
- 歌词（有时间轴时支持逐行歌词）和评论。
- 网页登录、收藏、历史记录及歌单管理。
- 原生音频播放，支持 AAC，Android 另支持 Opus。

搜索音乐视频时可输入 `video: 关键词`，或直接粘贴 YouTube / YouTube Music 视频分享链接。

## 播放

Android 已有实际播放成功的用户反馈，需要使用包含[媒体读取修复](https://github.com/FeoEarth/Coda_Android/commit/1ff9c6cae303c5b9db353fa0f1bef3dedad1bea9)的宿主。Apple 端实际播放尚待验证。

1.2.9 会在 Android 交付较长音轨前额外检查一个分段，每个候选文件最多多读 256 KiB。播放器能否分段读取取决于宿主，仍可能遇到 403 或中途停播。

免费账号已有 Android 播放反馈，但并非所有曲目都可以播放。游客及 Premium 的完整播放仍待验证。广告流程、人机验证、地区限制、直播和受保护内容可能影响取流，部分曲目需要使用官方播放器。

## 登录

在 YouTube Music 账号页选择「网页登录」。

- iPhone、iPad、Mac：登录 Google 后，等 YouTube 显示自己的账号，再点「完成」。
- Android：在音乐网页登录，完成验证后等待窗口自动关闭。

不登录也可以搜索和浏览公开内容。

## 常见问题

- Android 登录报 `744`：在插件权限管理的高级网络设置中单独开启 `www.youtube.com`，保存后重新登录。
- 播放报 `936`：检查是否已授权 `*.googlevideo.com`。
- 报 `913`：按官方页面提示完成验证（是否支持取流时打开验证页取决于宿主）。
- 其他播放错误：请先确认插件和宿主版本，再到 [Issues](https://github.com/FeoEarth/Codaplugin_YTMusic/issues) 反馈业务码及错误信息。不要公开 Cookie、令牌或完整媒体链接。

[登录指南](LOGIN.md) · [播放说明](PLAYBACK.md) · [错误码](DIAGNOSTICS.md) · [开发文档](docs/DEVELOPMENT.md)

## 许可

[AGPL-3.0-or-later](LICENSE)。本项目与 YouTube、Google 及 Coda 作者无隶属关系。使用非官方接口可能违反服务条款或触发账号验证、限制，请自行评估风险。安装包尚未提供作者签名，可通过 Release 的 SHA-256 文件核对下载内容。
