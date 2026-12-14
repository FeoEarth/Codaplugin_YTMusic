# YouTube Music 1.2.0 for Coda

**点「网页登录」直接进入官方页面。** 正式包移除了文件选择器和文件读取权限。无需下载登录配置、申请客户端或运行辅助工具。

- **iOS、iPadOS、macOS** 在 Google 页面登录，回到 YouTube Music 后点「完成」。
- **Android** 在 YouTube Music 页面点「登录」，完成验证后自动继续。
- 取消或失败会结束本次登录，不会跳转到其他登录方式。保留账号与音乐库校验、账号切换和旧会话恢复。
- Cookie 文件导入仅作为[高级备用方案](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.0/advanced/README.md)单独提供。桌面 OAuth 新授权只保留为开发实验，原有 macOS 授权仍可刷新或撤销。

## 安装与订阅

[下载正式版 youtube-music.codaplugin](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.0/youtube-music.codaplugin) · [订阅地址](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json) · [登录指南](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.0/LOGIN.md)

[本版索引](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.0/index.json) · [更新元数据](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.0/update.json) · [校验文件](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.0/SHA256SUMS) · [源码](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/v1.2.0)

正式包 SHA-256

```text
7739abc54d6360285d79e0aaa5c49323c318cb2791f56c3a9ba74af6b3389813
```

订阅仅指向正式包。文件随版本标签存放，未经作者签名。使用本地构建和发布命令，未运行 GitHub Actions。

## 源码与离线验证

2026-12-14，Linux x86-64。对照 Metrolist 的 Android 和 iOS 登录界面、Coda SDK v1 和两端宿主实现。宿主仓库只读，最低宿主版本仍为 0.1.7。

| 项目 | 结果 |
| --- | --- |
| SDK 与类型 | 声明与 Coda 上游 `1e8deb6` 逐字节相同。TypeScript 严格检查通过 |
| 离线回归 | `npm test` 共 36 项通过，0 跳过。覆盖首次点击、取消、错误站点、提前完成、凭据配对、匿名响应、账号隔离、旧会话和不同安装包的权限 |
| 宿主预加载脚本 | 正式包和手动导入版分别在 JavaScriptCoreGTK 2.54.3 的 ios、macos 配置及 QuickJS 2026-06-04 的 android 配置中通过。每个组合均运行 15 个能力、52 个方法，iPadOS 共用 ios 接口 |
| 实验工具隔离 | 桌面回调工具通过本机回环、竞态和静态检查。正式包不包含系统浏览器授权、授权码交换入口或文件选择操作 |
| 打包 | 在独立目录重新安装依赖、切换时区构建，安装包、索引和校验文件逐字节相同。工作流通过本地 actionlint 检查 |

离线测试从安装包加载真实 JavaScript。原生 UI、网络、文件和部分加密操作使用测试替身。通过这些检查仅说明插件按预期调用宿主协议并处理响应。

## 网络环境与真机验收

此前云端网络代理拒绝连接 `music.youtube.com`。本版按离线流程发布，没有发起真人 Google 登录或执行账号写入。该网络限制只作为环境记录，不用于判定设备上的登录结果。

真机验收建议依次检查直接打开网页、完成登录、核对账号、重启恢复、切换账号和退出。Google 是否接受嵌入式页面、设备能否交付完整 Cookie、真实音乐库与会员状态、收藏及歌单读写仍待验证。平台的音频授权限制保持不变。
