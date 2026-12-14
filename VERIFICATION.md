# YouTube Music 1.2.3 for Coda

**修复频道列表请求和解析中可能触发 `736` 的两条路径，细分音质限制与取流失败原因。** 正式版仍直接网页登录，无需选文件或配置 OAuth。升级时宿主可能要求确认新增的 `www.youtube.com` 域名，仅用于核对频道列表。

[下载 youtube-music.codaplugin](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.3/youtube-music.codaplugin) · [持续订阅](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json) · [校验文件](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.3/SHA256SUMS) · [完整源码](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/v1.2.3)

正式包 SHA-256

```text
46ee64b96d493ced286f2ab6f9115332a98b60eba1ac77853cf2f5ddf0449e9e
```

## 登录与诊断

- 1.2.2 业务码 `736` 说明频道列表解析没有找到账号条目。对照 Metrolist、InnerTubeX、YouTube.js 和 ytmusicapi 后，保留正确的频道切换参数，将列表客户端改为 `WEB`。音乐账号菜单、私有歌单库和播放器仍使用 `WEB_REMIX`。
- 仅在宿主明确交付 YouTube 父域会话时，才向 `www.youtube.com` 查询频道，按该站点单独签名。音乐站点专用会话和旧版作用域不明的凭据继续留在 `music.youtube.com`。不遍历账号，不自动切换频道。
- 支持菜单、频道切换页、返回动作和命令等结构中的账号条目。仍要求身份唯一、选中状态明确、账号上下文一致。首次登录必须另行通过私有歌单库检查。
- `channel-list` 保留 `736` 并增加 `850–899` 结构诊断。只有固定字段名、已知 renderer 类型、计数和布尔状态进入结构摘要。Android 文本导出保留三位业务码，详见[诊断与导出指南](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.3/DIAGNOSTICS.md)。

## 播放与音质

- 单独判断登录、会员、地区、年龄验证和纯音频权限，区分响应异常、广告、许可证、签名处理、流媒体协议、地址失效和格式不兼容。
- 检查 `adaptiveFormats` 和 `formats` 中的纯音频，支持符合条件的 AAC 直连及 Android 上的 Opus 直连。优先选择普通默认音轨，可识别仅有动态范围压缩版本的情况。
- 已识别的受限档位通过 SDK 的 `restriction` 展示原因。不可播放的音轨不会作为地址返回，也不会触发播放上报。没有切换播放器身份、处理受保护签名或跳过广告。

## 回归结果

2026-12-14，Linux x86-64。仅修改插件仓库。沿用 1.2.2 的取消隔离、探索分类分页和首页缓存策略。

| 检查 | 结果 |
| --- | --- |
| 版本与 SDK | 原版 Coda `1e8deb6` 声明逐字节一致，核对 Android `d4de5ea`。最低宿主版本 0.1.7。正式包仍只申请 `net` 与 `ui.web` |
| 离线测试 | TypeScript 检查通过，`npm test` 73 项通过，0 跳过。覆盖频道解析、域名及签名隔离、拒绝不完整会话、私有歌单库、播放授权、格式选择、导出脱敏和既有功能 |
| 双运行时 | 正式包和高级导入版在 JavaScriptCoreGTK 2.54.3 的 ios、macos 配置和 QuickJS 2026-06-04 的 android 配置共 6 组通过，每组 15 项能力、52 个方法。iPadOS 共用 ios 接口。使用真实宿主 JS 预加载脚本与模拟原生回调，核对错误对象和受限档位 |
| 游客联网 | 简体中文、英文各 29 次只读请求，各 33 项检查通过，0 项失败，另各 2 项直连播放受限。各取得 40 个分类。默认探索入口与首页并发推荐合计 2 次请求 |
| 匿名认证 | 公开接口检查 6 项通过。`youtubei.googleapis.com` 的两种频道客户端均返回 HTTP 200 和明确的游客信号。云端对音乐站点及 www 站点的 4 项探测受网络限制 |
| 构建 | 独立目录换时区重建后，两份安装包、索引、更新元数据和校验清单逐字节一致。本地 actionlint、独立实验工具的回环、Go 竞态和静态检查通过 |

以下对比使用**合成响应**分别加载两个版本的安装包，未使用真实 Google 账号。

| 独立场景 | 1.2.2 | 1.2.3 |
| --- | --- | --- |
| 列表只对正确的 WEB 请求返回已选频道 | `736` | 通过第四次私有歌单库检查 |
| 已选频道移到 `onResponseReceivedActions` | `736` | 通过第四次私有歌单库检查 |
| 响应有明确登录信号与 `selectText`，没有条目 | `736` | 拒绝登录，`875` |
| 有条目但未选中 | `737` | 拒绝登录，`737` |
| 有广告且全部音轨需要签名处理 | 音质和取流均报 `no-stream` | 音质标记受限，取流返回 `no-stream` 与 `923` |

## 真机验收范围

1. 若曾出现 `736`，请升级并重新打开「YouTube Music → 网页登录」。Apple 端等音乐站点显示自己的账号后再点「完成」。Android 自动返回后核对账号和音乐库。Android 宿主仍可能在任一候选 Cookie 出现时关窗，插件无法补读。`gstatic.com` 子资源错误与主页面失败分别处理，没有证据确认其与 `736` 的因果关系。
2. 此前反馈中的 10 次取流和 4 次音质查询缺少细分原因。本版游客联网样本每次均返回 4 条需处理签名的音轨、0 条直连、2 个广告位。识别出 2 个受限档位，取流返回 `923`。这些结果不能说明之前 14 次调用都因同一原因失败。
3. 真实 Google 登录、频道结构、私有库读写、会员状态、真机日志文件导出、实播与上报均待设备验证。失败时只需反馈版本、方法、错误类别、业务码和 HTTP 状态，切勿发送凭据、账号资料、完整网址或响应正文。

[登录指南](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.3/LOGIN.md) · [宿主限制](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.3/HOST_LIMITS.md) · [本版索引](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.3/index.json) · [更新元数据](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.3/update.json) · [高级导入版](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.3/advanced/README.md)

安装包保存在版本标签下，未经作者签名。订阅只发布正式包。全部构建和发布均在本地执行，未运行 GitHub Actions。
