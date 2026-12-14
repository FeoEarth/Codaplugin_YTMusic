# YouTube Music 1.2.4 for Coda

**Android 从旧版升级后遇到 `permission-denied` 和 `744`，需要手动补授频道查询域名。** 插件继续使用直接网页登录，保留原有会话。1.2.4 与 1.2.3 的域名和权限清单相同，升级不会代替用户授权。

[下载 youtube-music.codaplugin](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.4/youtube-music.codaplugin) · [持续订阅](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json) · [校验清单](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.4/SHA256SUMS) · [完整源码](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/v1.2.4)

## 遇到 744 怎么办

1. 在登录错误页点 **前往权限管理**，或进入「设置 → 插件 → YouTube Music → 网络权限」。
2. 展开 **高级网络设置**，在「网络权限」分组单独开启 **`www.youtube.com`**。保留原有授权，无需允许全部域名。
3. 回到页顶点 **保存更改**，看到「已保存」后重新选择 **网页登录**。无需重装插件。

如果已经开启仍报 `744`，在「高级网络设置 → 网络地址授权」检查 `https://www.youtube.com` 是否明确拒绝公网访问。如同意访问，只对该条选择「调整 → 公网访问 → 允许」再保存。无需开启明文 HTTP。详见[登录指南](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.4/LOGIN.md)。

## 修复内容

- 1.2.3 的两次真机登录均在两次音乐站点 HTTP 200 后遇到「网络地址授权」拦截，频道请求没有收到 HTTP 响应。旧日志未保留目标地址。Android 升级保留原有域名授权，`youtube.com` 不覆盖新增的 `www.youtube.com`。
- 本版按受阻请求的实际目标给出提示。`744` 指向 www 频道查询，`748` 指向音乐站点的频道查询。首次登录时尝试显示域名短提示，保留宿主的权限管理入口。遇到拒绝立即停止，不换域、不重试。恢复会话时权限不足返回 `unknown`。
- 补充直接返回的频道切换页、弹窗和菜单解析。多个已选条目只有在共享同一稳定标识且其他字段无冲突时才合并。首次登录仍需验证账号和私有歌单库。无法识别的列表保留 `736` 或 `850–899` 结构码。
- 播放查询区分宿主拒绝（游客 `932`、账号 `933`）与接口拒绝（`916`）。码率缺失时可用同一音轨的字节数和时长估算，标题标记 `≈`。仅使用获准且格式兼容的原始 HTTPS 直连。诊断只增加档位数量，不输出媒体地址或凭据。
- 保留 1.2.2 的请求取消隔离、完成结果缓存、动态分类与首页并发优化。未修改任何宿主。

## 验证结果

2026-12-14 在 Linux 上验证。下列账号场景使用**合成响应**，未连接真实 Google 账号。

| 检查 | 结果 |
| --- | --- |
| 安装包对照 | 用相同的模拟频道页测试。1.2.2 返回 `736`。1.2.3 未补授时返回 `744`，补授后对这一结构返回 `736`。1.2.4 未补授时返回 `744` 并提示域名，补授后通过频道和私有歌单库检查。旧日志缺少响应结构，无法推断旧版 `736` 的确切成因 |
| 账号回归 | 模拟连续两次拦截，只补授 www 后登录、资料复核、新实例恢复、验证和读取私有歌单通过。未选中、禁用、身份冲突与游客库均停止登录 |
| 本地测试 | TypeScript 检查及 81 项测试通过，0 跳过。原版 Coda `1e8deb6` SDK 声明逐字节一致。核对 Android `d4de5ea` 的授权与错误处理 |
| 双运行时 | 正式包和高级导入版在 JavaScriptCoreGTK 的 iOS、macOS 配置和 QuickJS 的 Android 配置共 6 组通过，每组覆盖 15 项能力、52 个方法。iPadOS 共用 iOS 接口。使用宿主原版 JS 预加载脚本，原生回调为模拟 |
| 游客联网 | 简中、英文各 29 次请求，各 33 项通过，0 项失败，另各 2 项直连受限。各取得 40 个分类。默认探索入口与首页并发推荐合计 2 次请求 |
| 公开认证接口 | 6 项检查通过，包括匿名请求的游客状态。云端访问音乐站点及 www 站点的 4 项匿名探测受网络限制 |
| 本地构建 | 在独立目录更换时区重建，两个安装包、索引、更新元数据与校验清单逐字节一致。本地工作流语法检查、独立实验工具的回环、Go 竞态和静态检查通过 |

## 真机验收范围

- 请在补授权后核对当前频道和自己的歌单，重启 Coda 再检查会话恢复。真实账号、会员状态、私有库读写、系统提示与设备日志导出仍待验证。Android 隔离窗口仍可能在第一个匹配的 Cookie 出现时关闭，插件无法补读。
- 两首游客样本分别返回 4 条需官方播放器处理签名的音轨、0 条直连、2 个广告位。两档音质均标为受限，取流返回 `923`。没有实播或上报。此结果不能确定旧日志中每次 `no-stream` 的原因。会员身份也不保证存在可用直连。
- 如有失败，请只反馈插件和宿主版本、方法名、业务码与 HTTP 状态。请勿发送账号信息、凭据、链接或响应正文。[诊断对照表](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.4/DIAGNOSTICS.md) · [宿主限制](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.4/HOST_LIMITS.md)

正式包 SHA-256

```text
88a338f1468a92a30c1f4e226f53157198995422bf510d3f2c90e07d9c1a1c11
```

安装包存放在版本标签下，未经作者签名。订阅只发布正式包。全部构建和发布均在本地执行，未运行 GitHub Actions。

[本版索引](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.4/index.json) · [更新元数据](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.4/update.json) · [高级导入版](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.4/advanced/README.md)
