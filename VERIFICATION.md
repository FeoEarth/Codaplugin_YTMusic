# YouTube Music 1.2.6 for Coda

**本版修复了部分公开视频被判成直播的问题，新增视频搜索和官方播放器入口。游客测试取得了音频地址，尚未验证真机出声。** 保留直接网页登录、原有账号和音乐库，不增加网络权限。

[下载正式包](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.6/youtube-music.codaplugin) · [持续订阅](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/main/index.json) · [SHA-256 清单](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.6/SHA256SUMS) · [完整源码](https://github.com/FeoEarth/Codaplugin_YTMusic/tree/v1.2.6)

## 怎么用

- 在 YouTube Music 的歌曲搜索里输入 `video: 关键词` 或 `视频：关键词`。也可以粘贴 YouTube Music、YouTube 的 `watch` 链接或 `youtu.be` 短链。
- 若音质限制提示里出现 `ytopen` 加六位数字，在同一插件的歌曲搜索中输入这条指令。系统会打开官方播放页。指令五分钟内有效，只能使用一次。可跳过广告由用户在官方界面操作。
- 官方页面使用浏览器或 App 自己的会话，播放不进入 Coda 队列。若看不到指令，可在 Coda 换源。`923` 仍可能出现，单凭此码无法推断需要 Premium。

## 播放实测

| 条件 | 结果 |
| --- | --- |
| 游客版本对照 | 同一批 20 条真实公开视频响应，在 Android 选档下，1.2.5 交付 6 条地址，1.2.6 交付 8 条。修复两条 `918` 误判，原来可交付的六条均保留。另有 11 条 `920` 和 1 条 `922` |
| 游客媒体读取 | 用最终安装包另测，Android 选档 12 条取得 2 个 Opus 地址，Apple 选档 10 条取得 3 个 AAC 地址。五次读取均在云代理建立连接时收到 `CONNECT 403`，没有收到媒体服务器的 HTTP 响应。解码及播放检查均未通过 |
| 游客歌曲与官方 MV | 两条对照曲目均返回 HTTP 200、两个广告位和四条待签名音轨。两档均显示受限，Coda 内取流仍为 `923` |
| 免费账号 | 1.2.4 真机已验证登录、资料、会话、歌单和喜欢的歌曲。此前三次取流均报 `923`。本版没有真实免费账号的播放结果 |
| Premium | 未使用真实会员账号。插件不把订阅作为使用前提，会员状态也不保证每首歌都能在 Coda 内播放 |

上述选档通过安装包内的脚本执行。宿主设备出声、首帧时间、拖动、换档、跨源播放、外部播放器跳转与播放上报仍待真机验收。没有进行真实账号写操作。

## 本版变更与验证

- 区分已签名地址、待签名音轨、停用的广告配置、广告插播、会员拒绝与 DRM。明确拒绝纯音频播放时不交付地址。缺少可选许可字段时核实视频 ID、独立音频格式、地址签名与时效。
- 按真实档位选择默认音轨，服务未给出码率时保留已知档位。可用低档作为回退。播放缓存和搜索分开，校验地址及响应有效期。并发取流不会永久等待已经取消的请求。
- TypeScript 与 104 项离线测试通过，零跳过。正式包和导入包在 JavaScriptCore 的 iOS、macOS 配置以及 QuickJS 的 Android 配置下均通过 15 个能力、52 个方法的桥接检查。使用真实宿主预加载代码，原生回调为测试替身。
- 简中、繁中、英文各通过 37 项游客只读检查，各有 2 项取流受限。公开认证诊断 8 项通过，6 项因音乐站或主站在云端不可达而受限。SDK 摘要、工作流静态检查和独立桌面实验工具测试通过。
- 安装包随本仓库标签保存，订阅和下载链接直接引用该版本。未运行 GitHub Actions。

非官方接口可能变化，使用可能违反服务条款或触发账号风控。服务端和设备均可能限制播放。若反馈问题，仅需提供设备与版本、账号类型、业务码、HTTP 状态和是否出声。请勿发送凭据、指令、链接或原始响应。

正式包 SHA-256

```text
03b3acd3a7286a365c15079b264cf7c87d2a7544efcece5fc814016762337e6d
```

[播放核查及复核方法](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.6/PLAYBACK.md) · [业务码](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.6/DIAGNOSTICS.md) · [登录指南](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.6/LOGIN.md) · [手动导入版](https://github.com/FeoEarth/Codaplugin_YTMusic/blob/v1.2.6/advanced/README.md) · [本版索引](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.6/index.json) · [更新元数据](https://raw.githubusercontent.com/FeoEarth/Codaplugin_YTMusic/v1.2.6/update.json)
