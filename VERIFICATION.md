# YouTube Music 1.2.2 for Coda

**修复部分账号在三次 HTTP 200 后报 `invalid-profile` 的解析问题，并处理连续搜索卡住、探索分类 404 和首页重复请求。** 升级后仍可直接选择「YouTube Music → 网页登录」。已保存的有效会话可继续使用。无需选择文件或配置 OAuth 客户端。

- 账号菜单缺少公开句柄时，核实平台明确选中的唯一频道，支持个人账号与频道条目的多种返回结构。拒绝未选中、已禁用、身份冲突及游客响应。首次登录仍须验证私有歌单库。
- 搜索不再等待其他调用持有的网络 Promise。前一次请求取消、回调丢失或迟到时，后一次同词搜索可以独立完成。
- 探索入口识别 Android 启动时的「推荐歌单」与「全部」。动态分类使用平台实际返回的 `browseId` 和 `params`，保留原始编码并适配两种分页方式。
- 首页与推荐按需共用结果。仅取歌单时省去曲目预览。需要补充歌曲时优先取首个可用推荐歌单的第一页，最多预览 12 首。
- Android 在插件失败记录中可保留三位业务码。选中相关记录后可用「复制记录」或「导出完整链路」。参见[业务码对照表](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.2/DIAGNOSTICS.md)、[登录指南](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.2/LOGIN.md)和[宿主限制](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.2/HOST_LIMITS.md)。

## 安装与订阅

[下载 youtube-music.codaplugin](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.2/youtube-music.codaplugin) · [持续订阅](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json) · [校验文件](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.2/SHA256SUMS) · [完整源码](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/v1.2.2)

正式包 SHA-256

```text
377b4579fdc387e99723909ea40d519e3990bf6f466e72e1ad5f547657e1a69b
```

安装包保存在版本标签下，未经作者签名。[本版索引](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.2/index.json)与[更新元数据](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.2/update.json)仅发布正式包。[高级导入版](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.2/advanced/README.md)单独提供。正式版仍只申请 `net` 与 `ui.web`，没有新增域名。仅修改插件仓库，使用本地构建和发布命令，未运行 GitHub Actions。

## 真机反馈与对照回归

反馈中 1.2.1 的 `webLogin` 在三次 HTTP 200 后返回 `invalid-profile`。按该版代码，这与网页配置、账号菜单、频道列表依次返回后无法确认当前身份的路径相符。原记录未包含接口路径和响应字段，无法确定设备上具体缺少哪一项。同一份日志中的三次探索 404 和三次约 20 秒的搜索超时标记为 1.2.0，相关逻辑在 1.2.1 中仍然存在。

使用相同的**合成响应**分别加载两个版本的发行包，每个场景独立运行。

| 场景 | 1.2.1 | 1.2.2 |
| --- | --- | --- |
| 个人频道明确选中，无公开句柄，有同步标识 | 三次 HTTP 200 后 `invalid-profile` | 继续第四次私有歌单库检查，校验通过 |
| 第一次搜索的回调没有返回，立即再次同词搜索 | 650 毫秒时仍在等待 | 650 毫秒内取回结果 |
| Android 在动态目录前请求「推荐歌单」 | `not-found` | 返回推荐歌单 |
| 首页仅有歌单和后续页，同时需要歌曲 | 3 次请求 | 2 次请求 |

## 2026-12-14 验证记录

| 检查 | 结果 |
| --- | --- |
| SDK 与构建 | 与原版 Coda `1e8deb6` 的声明逐字节一致，核对 Android `d4de5ea`。TypeScript 检查通过，最低宿主版本仍为 0.1.7。独立目录换时区重建后，两份安装包和三份发布元数据逐字节一致 |
| 离线回归 | `npm test` 通过 62 项，0 跳过。覆盖提前关窗、登录与复核、身份冲突、脱敏、取消后重搜、迟到响应、分类分页、目录更新、首页并发与账号隔离 |
| 双运行时 | 正式包和高级导入版在 JavaScriptCoreGTK 2.54.3 的 ios、macos 配置和 QuickJS 2026-06-04 的 android 配置共 6 组通过。每组检查 15 项能力和 52 个方法，iPadOS 共用 ios 接口 |
| 宿主桥接 | 使用两端原始 JS 预加载脚本，模拟原生网络、加密、计时和网页回调。Android 执行取消并重搜成功。正式包在两端返回结构化错误码 635 和 737，核对了 Android 文本导出的源码路径 |
| 游客联网 | 简体中文、英文各 28 次公开只读请求，各通过 31 项检查，0 项失败，另各有 1 项播放受限。各返回 40 个分类，按 ID、名称、Android 默认入口各读取 6 个歌单。首页与并发推荐取得 20 个歌单和 12 首预览曲目，含默认入口合计 2 次请求 |
| 其他 | 本地 actionlint、独立实验工具的回环、Go 竞态和静态检查通过。正式版不包含实验入口 |

## 仍需真机确认

- 未使用真实 Google 账号。嵌入式网页登录、实际账号频道结构、会话恢复、会员及私有音乐库读写和真机导出文件尚待设备验证。云端访问音乐网页的限制不用于判断用户设备的登录结果。公开游客接口与登录接口分开验证。
- Android 当前宿主在任一候选 Cookie 出现时就可能关窗，插件无法补读已关闭的隔离窗口。若不满足完整会话要求，插件会停止并报告原因。Apple 端请等到音乐页显示自己的账号再点「完成」。
- 两次游客播放样本各有 4 个需要官方播放器处理的音轨、0 个直连音轨及广告流程，均返回 `no-stream`。未绕过平台限制，未验证实播与播放上报。

若真机仍登录失败，请只反馈设备与版本、失败的方法名、错误类别、三位业务码和 HTTP 状态。请勿发送 Cookie、账号资料、完整链接或原始网络响应。
