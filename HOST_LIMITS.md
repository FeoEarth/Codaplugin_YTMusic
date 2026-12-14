# 登录宿主协议限制

本报告针对 YouTube Music 1.2.1。审计只读取宿主源码和预加载脚本，所有改动均位于独立插件仓库。以下是通过源码确认的行为。仅凭 1.2.0 的 HTTP 200 与 `auth-required` 不能推断某台设备一定提前关窗。

## Android 兼容宿主

检查版本为 `FeoEarth/Coda_Android` 的 `d4de5ea`。

- **完成条件与返回名单共用同一参数。** `LoginDestination` 与 `PluginWebClient` 把 `finish.cookie` 用作返回名单。页面可见以及后续轮询时，只要初始站点有任一符合条件的非空记录，宿主即可关闭窗口。名单内其余记录可能还未写入。手动完成只返回空列表，且无法与 Cookie 条件组合成「全部就绪后再确认」。URL 前缀完成同样拿不到该会话的 Cookie。
- **最终导航信息有限。** 回调只给初始站点的源地址，无法据此判断当前页已返回音乐站点或读取最终 URL 内的账号序号。`openWebSession` 不提供页面脚本执行、延迟收取或补读该隔离会话的能力。窗口关闭后等待几秒也不会改变已交回的快照。
- **诊断经过筛选。** `PluginSessions` 不转存插件自由文本日志。`LoginFeedback` 会把 `auth-required` 归入账号资料未确认。日志里的 HTTP 200 可能来自最近一次请求，不能单独证明授权、身份或歌单库检查通过。

插件仍从音乐站点开始，限定九个账号相关名称，避开游客页就能产生的偏好、访客及同意记录。缺少完整配对时在发起网络验证前停止，报告 `missing-cookie`。缺少可用的页面账号序号时只检查当前默认序号。首次登录失败会尝试显示简短的阶段提示，宿主可能只保留错误大类。

## Apple 原版宿主

对照 [SDK v1](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/PluginSDK/GUIDE.md) 和 [PluginInterface.swift](https://github.com/Wow-CaiCai/Coda/blob/1e8deb626ff2b2d270bd967a2a9e1c8f674b8c4c/Sources/Coda/Features/Pages/Plugins/PluginInterface.swift)。自动完成按任一名称匹配，可能先在 Google 站点命中。URL 前缀也可能在目标页载入前命中。使用手动「完成」可以让用户等到音乐站点加载后再返回最终 URL 和 Cookie。插件核对 HTTPS 站点并剔除登录提供方的记录。

两端都没有向插件开放这次登录窗口的 `ytcfg` 上下文。插件只能在窗口返回后向相同音乐站点读取一次可用配置，再独立验证账号和歌单库。授权未完成、平台拒绝嵌入式网页、返回记录不全或频道身份不明确时，插件不会绕过限制或伪造成功。
