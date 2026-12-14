# YouTube Music 1.2.5 for Coda

**本版修复专辑与关注歌手的部分 HTTP 200 解析失败，改进播放限制判断和跨平台换源。** 保留已通过真机验收的直接网页登录、会话、歌单和喜欢的歌曲功能。升级无需新增权限或重登。使用插件无需购买 Premium。

[下载 youtube-music.codaplugin](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.5/youtube-music.codaplugin) · [持续订阅](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json) · [校验清单](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.5/SHA256SUMS) · [完整源码](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/v1.2.5)

## 播放结论

**本版没有实现 `923` 曲目的插件内播放。** `923` 表示平台要求广告流程，且所有识别到的音轨都需要官方播放器处理签名。Coda SDK v1 只能接收媒体地址，无法在队列中呈现官方嵌入播放器、广告和控件，也没有 YouTube 许可交换及 SABR 播放接口。遇到此码可使用官方播放器或在 Coda 换用其他已授权音源。

| 账号 | 验证范围 |
| --- | --- |
| 游客 | 1.2.5 对两首公开样本的请求均返回 HTTP 200 和纯音频允许标记。每次响应有 2 个广告位、4 条需签名的音轨、0 条直连。两档音质都显示受限，取流返回 `923` |
| 免费账号 | 根据用户的 1.2.4 真机验收，网页登录、资料、会话验证、歌单与喜欢的歌曲均成功，三次取流均为 `923`。1.2.5 保留相同的安全限制，仍需真机验证 |
| Premium | 未取得真实账号测试结果。官方会员权益不保证第三方插件能获得可播直连。不会根据会员状态跳过任何授权检查 |

本次没有在 Coda 成功实播，也未做真实播放上报。详见[官方播放器要求、请求对照与 SDK 限制](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.5/PLAYBACK.md)。

## 修复内容

- `getUserAlbums` 和 `getFollowedArtists` 支持选中标签页、嵌套分区、网格、列表、空库提示以及两类分页游标。正确读取专辑标题的目录 ID 和已订阅频道。登录提示、未知页面和异常游标继续返回错误，新增 `940–947` 诊断。
- 在原有 Music 会话下明确请求纯音频。区分登录、验证、地区、会员、响应解析和交付限制。补充 DRM 参数、纯音频授权和缓存有效期检查。用户退出或切换账号后不交付旧会话的缓存结果。
- 暂无可用音源时保留 `no-stream` 和受限音质说明。补充歌手、专辑、时长与播放按钮中的歌曲 ID，供宿主跨平台匹配。实际换源由宿主决定。
- 保留请求取消隔离、首页缓存和分类分页。未修改任何宿主仓库。未增加域名、权限、登录步骤或外部依赖。

## 回归验证

2026-12-14 在 Linux 上验证。离线场景使用合成响应，真实联网请求仅使用游客身份。

| 检查 | 结果 |
| --- | --- |
| 安装包对照 | 同一组合成的已登录空库提示，1.2.4 两个接口均报 `invalid-response`，1.2.5 均返回空集合。两版对含广告与签名的样本均拒绝取流。真机未提供两类收藏的响应结构，尚不能确认覆盖该账号的实际页面 |
| 本地测试 | TypeScript 检查和 91 项测试通过，0 跳过。覆盖游客、免费、Premium 及会员状态未知的模拟响应、受限档位、跨源匹配、私有库、取消与缓存等 |
| 双运行时 | 正式包和高级导入版在 JavaScriptCoreGTK 的 iOS、macOS 配置及 QuickJS 的 Android 配置共 6 组通过，每组覆盖 15 项能力、52 个方法。使用原版宿主 JS 预加载脚本与模拟原生回调。iPadOS 共用 iOS 接口 |
| 游客联网 | 简中、繁中、英文各 29 次请求，各 34 项通过，0 项失败，另各 2 次取流受限。每种语言的 10 个搜索候选都含歌手与时长 |
| 匿名认证 | 8 项通过。匿名专辑和关注歌手请求均可收到 HTTP 200 的游客响应。云端对音乐及 www 站点的 6 项探测受网络限制 |
| 构建和 SDK | 原版 SDK `1e8deb6` 声明逐字节一致，核对 Android `d4de5ea`。独立目录更换时区重建，两个安装包、索引、更新元数据和校验清单逐字节一致。本地工作流语法、独立实验工具的回环、Go 竞态和静态检查通过 |

真机请沿用现有账号查看专辑与关注歌手，与官方音乐库核对数量，并检查受限音质提示和换源。若失败，请仅反馈插件及宿主版本、方法名、业务码和 HTTP 状态。不要发送凭据、个人收藏、播放链接或原始响应。[业务码对照表](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.5/DIAGNOSTICS.md)

正式包 SHA-256

```text
32d652780f07c4d8f9a0c9fedee617bf3bc78ad318b13a5d14d2691e9d16f4ef
```

安装包存放在版本标签下，未经作者签名。订阅只发布正式包。全部构建和发布均在本地执行，未运行 GitHub Actions。

[本版索引](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.5/index.json) · [更新元数据](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.5/update.json) · [登录指南](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.5/LOGIN.md) · [高级导入版](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.5/advanced/README.md)
