# 用 yt-dlp EJS 独立核对解析结果

[校验脚本](../scripts/check-player-reference.mjs) 面向开发机。它用 [yt-dlp/ejs 0.9.0](https://github.com/yt-dlp/ejs/tree/0.9.0) 从指定公开播放器构建中计算期望结果，并调用已打包插件的 `playback.audio@1.getAudioSource` 进行比对。插件运行时不包含 EJS、播放器脚本、动态代码执行或额外依赖。

## 本地复现

在 Linux 上准备项目所需的 Node.js、QuickJS 命令行程序和支持独立用户命名空间的 Bubblewrap。实测 QuickJS 2026-06-04、Bubblewrap 0.12.0。按 [README](../README.md) 安装锁定依赖并构建插件，另将下表中的两个输入保存在不提交的本地目录。无需安装 wheel 或使用 Python。

| 本地输入 | SHA-256 |
| --- | --- |
| [PyPI 发布的 yt_dlp_ejs-0.9.0-py3-none-any.whl](https://pypi.org/project/yt-dlp-ejs/0.9.0/#files) | `26645e3c6ef8cf9fe1ecd99fbbc56c4e2571ee00d0e405bf042b8ceeed55659b` |
| YouTube 公开播放器 `6a2b8527` 的 `player_ias.vflset/en_GB/base.js`，时间戳 `20796` | `5db14faed09c3f208e4c9d165c01026d571a90a32368689bdbcd570c7da8c258` |

在仓库根目录执行以下命令。默认检查 `dist/youtube-music.codaplugin`。设置 `YTM_PACKAGE` 可改用指定候选包。

```sh
export QJS="$(command -v qjs)"
node scripts/check-player-reference.mjs \
  /path/to/yt_dlp_ejs-0.9.0-py3-none-any.whl \
  /path/to/base.js
```

播放器构建可能下线。同一版本的不同语言或脚本变体也可能产生不同摘要。输入缺失、摘要变化、隔离不可用或结果不一致都会使校验失败。请在验证报告中记录未执行的检查，不要用其他文件替换或跳过摘要比对。

## 校验范围

- 只读取已核对摘要的 wheel 中的两个 JavaScript 文件。EJS 的播放器处理在独立的 QuickJS 子进程中完成。Bubblewrap 隔离网络、环境变量及文件系统，仅提供只读脚本、解释器和系统库，限制运行时间及内存。校验脚本不下载数据，不导入账号。
- 组合 4 种 `n` 长度（17 至 20）及 16 种 DER 整数长度组合（两个整数各 30 至 33 字节），得到 64 对确定的合成输入。EJS 和插件都接收相同输入。插件通过测试桥接收到合成的播放器响应。分别比较 Android 和 iOS 选档结果中的两个字段，仅报告计数和失败用例序号。
- 两个整数均为 30 字节时，完整载荷为 71 字节，编码后有 95 个数据字符和一个填充字符。这个边界可以复现候选 I 对格式正确的测试封装报 `922` 的问题。
- 两个平台的选档均在 Node 测试桥接中运行。真实 JavaScriptCore 和 QuickJS 宿主预加载检查另见 `npm run engines`。此处没有真实签名、账号、媒体请求或播放器输出，不能据此确认 CDN 访问、206 响应后的宿主核验或设备出声。

EJS 上游代码按 Unlicense 发布。官方 wheel 还包含 Meriyah（ISC）和 astring（MIT）。仓库不分发这些文件或 YouTube 播放器源码。
