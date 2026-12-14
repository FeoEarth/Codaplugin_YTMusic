# YouTube Music 1.2.1 for Coda

**修复 1.2.0 网页登录后，账号验证返回 HTTP 200 却统一报 `auth-required` 的多条路径。** 请升级后重新选择「YouTube Music → 网页登录」。iPhone、iPad 和 Mac 等音乐页显示自己的账号后再点「完成」。Android 仍在音乐页点「登录」，完成验证后自动继续。

- 保留同一 YouTube 会话中的配套登录记录，按当前账号序号和访客上下文验证。有效的旧会话可以继续使用。
- 账号菜单缺少频道句柄时，检查平台明确选中的唯一频道。不接受昵称、邮箱、游客状态或有冲突的身份。仍须验证私有歌单库。
- 区分网页未完成、会话无效、接口拒绝、资料冲突和响应解析异常。提示中可见的 `[menu/200/401]` 表示 HTTP 成功，但账号菜单接口拒绝认证。
- 正式包保持直接网页登录，只申请 `net` 和 `ui.web`。没有文件选择、手动 OAuth 配置或新域名。

## 安装与订阅

[下载 youtube-music.codaplugin](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.1/youtube-music.codaplugin) · [订阅地址](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json) · [登录与排查指南](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.1/LOGIN.md) · [宿主协议限制报告](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.1/HOST_LIMITS.md)

[本版索引](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.1/index.json) · [更新元数据](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.1/update.json) · [校验文件](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.1/SHA256SUMS) · [完整源码](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/v1.2.1)

正式包 SHA-256

```text
5ccd43db54c9e8799dad73eb139d0f1388fa43136da2f7a5cb0a7cf70c2b7aa2
```

安装包保存在版本标签下，未经作者签名。订阅仅发布正式包。[高级导入版](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.1/advanced/README.md)单独提供。使用本地构建和发布命令，未运行 GitHub Actions。

## 离线验证

2026-12-14，Linux x86-64。对照 Metrolist、其关联的 InnerTubeX、ytmusicapi、原版 Coda SDK 及两端宿主源码。仅修改本插件仓库。最低宿主版本仍为 0.1.7。

| 检查 | 结果 |
| --- | --- |
| SDK 与构建 | 声明与 Coda `1e8deb6` 逐字节一致。TypeScript 严格检查通过。独立目录重新安装依赖、切换时区构建后，两个安装包、索引、更新元数据与校验文件逐字节一致 |
| 自动化测试 | `npm test` 共 47 项通过，0 跳过。覆盖提前关窗、账号序号与身份冲突、HTTP 与接口错误分离、日志脱敏、资料复核、取消和多账号隔离 |
| 宿主预加载脚本 | 正式包与备用包在 JavaScriptCoreGTK 2.54.3 的 ios、macos 配置和 QuickJS 2026-06-04 的 android 配置中分别通过。每组覆盖 15 项能力和 52 个方法。iPadOS 共用 ios 接口 |
| 其他 | 本地 actionlint、独立桌面实验的回环、竞态和静态检查通过。正式包不包含实验授权入口 |

使用同一组**合成响应**分别加载 1.2.0 和 1.2.1 安装包进行对比。以下场景每次独立运行。

| 场景 | 1.2.0 | 1.2.1 |
| --- | --- | --- |
| 接口要求同会话中的配套记录 | `auth-required` | 通过账号、歌单库和资料复核 |
| 页面明确指定非零账号序号 | `auth-required` | 通过三项检查 |
| 菜单缺少句柄，但有唯一已选频道和可核实句柄 | `auth-required` | 通过三项检查 |
| HTTP 200 明确返回游客状态 | `auth-required` | `session-invalid`，拒绝登录 |
| HTTP 200 内含接口错误 401 | `auth-required` | `refused`，拒绝登录 |
| 私有歌单库缺少登录标记 | `library-denied` | `invalid-response`，拒绝登录 |

## 真机验收与限制

已知 1.2.0 真机可以打开网页，随后出现 HTTP 200 与「账号资料未确认」。旧错误码无法唯一定位原因。Android 宿主在任一允许的 Cookie 出现时可能提前关窗，且只返回初始站点的源地址。插件无法补读已关闭窗口，信息不足时会停止并提示。两端宿主均未修改。

测试使用真实插件入口与宿主预加载脚本，原生界面、网络和部分加密操作由测试替身提供。此前云端代理曾拒绝连接音乐站点。本版按离线流程发布，未运行联网探测、真实 Google 登录或在线账号写入。网络环境记录不用于判定真机结果。

请在设备上确认登录、实际频道、私有歌单、重启恢复、切换账号和退出。若仍失败，只需反馈平台、版本、阶段与错误码。请勿提供凭据、账号资料或原始网络记录。
