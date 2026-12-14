# YouTube Music 1.0.0 验证记录

2026-12-14，Linux x86-64。插件使用 Coda v1 格式，独立版本 1.0.0。无作者签名。

**当前不能保证在 Coda 内播放 YouTube Music。** 游客播放器样本返回 HTTP 200 和 `OK`，4 条音轨均带 `signatureCipher`，直连音轨 0 条，广告位 2 个。插件返回 `no-stream`，未下载音频，未规避访问控制。登录及会员账号下能否获得可用的授权直连音轨尚未验证。

## 发布文件

安装包随版本标签存放，以下下载链接直接读取标签中的文件。订阅和更新无需访问 GitHub Release 附件服务。

- [插件](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.0.0/youtube-music.codaplugin)
- [本版 index.json](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.0.0/index.json)
- [本版 update.json](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.0.0/update.json)
- [持续订阅地址](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json)
- [版本校验文件](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.0.0/SHA256SUMS)
- [完整源码](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/v1.0.0)

`youtube-music.codaplugin` SHA-256

```text
275be679f9e0e856fb2564dc8e846c702dd6b2442e6039972e92b336e3867f9b
```

## 已执行的验证

| 检查 | 实测结果 |
| --- | --- |
| 原版 SDK | 取自 Wow-CaiCai/Coda 主分支 `1e8deb6`，逐字节保留 coda.d.ts。严格类型检查通过。 |
| 离线回归 | `npm test` 通过 17 项测试，未跳过。包括 ZIP、订阅摘要、清单与注册表、机密字段过滤、限流、请求合并、登录取消、账号隔离、分页循环、重复曲目及部分写入失败。 |
| JavaScriptCore | Linux JavaScriptCoreGTK 2.54.3 加载原版 PluginHostPreload 中的 JavaScript。ios、macos 两个配置均覆盖全部 15 个能力、50 个方法。iPadOS 使用同一 ios 接口。 |
| QuickJS | 2026-06-04 引擎加载 Android 宿主的 JavaScript 预加载脚本，覆盖同一组 15 个能力、50 个方法。 |
| 真实数据回放 | 在两个引擎回放游客搜索、目录、榜单、分类和电台响应。QuickJS 测试设置 96 MiB 堆限制。未将抓取内容放入源码或安装包。 |
| 依赖与流程 | npm audit 发现 0 项已知漏洞。actionlint 1.7.12 本地静态检查通过。从暂存的源码在独立目录重新安装依赖，切换时区构建的包与索引逐字节一致。构建和发布使用本地命令，未运行 GitHub Actions。 |

引擎测试读取对应宿主的预加载脚本并替换原生回调，使用合成的登录、加密、网络与写操作响应。它验证插件注册、跨桥调用、JSON 序列化和结果处理，不涵盖 Swift、JNI、钥匙串、WebView、播放器与设备 UI。

## 游客联网检查

`npm run live` 从安装包加载入口，在 Node 测试环境中用 curl 实现宿主请求桥，只向 Google 的 `youtubei.googleapis.com` 发起游客只读请求。未发送账号凭据、写请求或播放统计。当前环境连接 `music.youtube.com` 时被代理拒绝，未能验证账号路径。

| 语言 | 请求数 | 通过 | 受限 | 失败 |
| --- | ---: | ---: | ---: | ---: |
| English | 29 | 30 | 1 | 0 |
| 简体中文 | 29 | 30 | 1 | 0 |
| 繁體中文 | 27 | 30 | 1 | 0 |

检查会复用响应，也有单项需要多次请求。每轮的 30 个通过项均取得非空解析结果。数据和可用性可能随地区、内容及平台版本变化。

- 歌曲、歌单、专辑、歌手搜索，歌曲续页、建议词与多首歌曲补全。
- 专辑曲目、歌手详情、歌手歌曲、专辑首屏、相似歌手、歌单可见曲目。
- 排行榜、榜单预览、热门歌手、新专辑、分类入口、按 ID 和按名称获取分类歌单。
- 首页、推荐曲目、推荐歌单、推荐种子电台、指定歌曲电台和相似曲目。
- 歌词、热门评论首屏与续页、最新评论。最终三轮样本均返回纯文本。较早的简体中文测试中同一歌曲曾返回逐行时间轴。离线测试另核对毫秒时间转换。
- 三轮受限项均为直连音频。受限项不计为播放成功。

## 未实测与协议边界

- 未安装到真实 iPhone、iPad、Mac 或 Android 设备。尚无通过宿主安装、系统权限弹窗、平台登录及音频输出的端到端结论。
- 未使用个人 Google 账号。网页登录、会话恢复与多账号、会员标记、个性化内容、私有音乐库、收藏、历史及歌单增删改仅验证了模拟响应。Google 可能拒绝嵌入式登录。过期后需要重新登录。
- 未执行真实跨平台写入、双向歌单迁移、音源切换、歌词融合或播放上报。迁移和跨源匹配由宿主调度。未测试极长列表在真机的性能，完整读取超过 50 页或被宿主中止时不会返回不完整的成功结果。
- 原版评论接口会重映射非数字 ID，评论只读。同步歌词只用服务返回的真实时间。未实现按字时间生成、第三方转发、受保护内容解密或平台限制规避。
