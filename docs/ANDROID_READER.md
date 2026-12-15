# Android 16 识别音频格式时无法回读文件头

**基线现象**　在可核对的 Coda Android `db4752722bea` 范围读取器上，复现了“已成功取得前 4096 字节，后续识别时读不到相同字节”。这可以发生在网络请求全部成功且文件能完整解码时。用户手机的宿主为 `2834483ac051`，未取得该提交源码和实际读取序列，不能断定两者原因相同。

[宿主修复和回归结果](#修复结果) · [原生音频交付条件](../NATIVE_PLAYBACK.md)

## 修复前的真机证据

将两份导出按 UTC 时间对齐，按 Trace ID 在本地关联同一次调用。只统计 `plugin.call`，避免把同一条 `plugin.quickjs` 失败算两次。设备为 Android 16，Coda 0.1.7-beta.3（10）。以下时间为 2026-12-15 UTC。导出里的插件版本为 `0`，不含安装摘要，无法独立确认两个安装包的身份。

| 时间 | 观察 |
| --- | --- |
| 04:44 更新后 | 两次登录态 `getAudioSource` 的媒体 GET 均先 302 后 206，插件均返回成功。宿主分别在 978 和 2888 ms 后记录 `plugin.audio Failed · io`。还有一条未见新脚本调用的取流失败 |
| 05:09:20.653 至 05:09:26.010 | 网络导出有 1 次 HTTP 403 和 3 次 TLS 握手中断。均标为「网络请求」，全部早于下一次插件更新，没有与后续播放关联的证据 |
| 05:09:28.247 | 最近一次 `plugin.update` 完成 |
| 05:09:48.156、05:10:01.981、05:10:05.987 | 三次 Music HTTP 200，插件报 `-673`。响应允许纯音频，带插播布局，缺少可确认的跳过条件。检查停在广告处理阶段，未交付音源 |
| 05:09:53.387 至 05:09:58.827 | 一次 Music HTTP 200，插件耗时 411 ms 返回成功。没有插件侧 CDN 请求，符合 J 的宿主首读路径。5440 ms 后宿主记 `plugin.audio Failed · io`。这次调用没有可见的 CDN 状态或 `lx.verify.fail` 详情 |

最近这 4 次播放全部失败。`io` 可对应多种异常，5440 ms 不能单独证明超时。旧时段的 206 与这次 411 ms 调用不属于同一条链路。另一次公开游客抽查复现了 `-673`，该样本返回 `adPreviewRenderer`，没有 `skipAdRenderer` 或跳过偏移。真机导出没有保存这些字段。保留头部数据不能处理广告，这两个问题需要分别验收。

## 为什么之前的 4 次范围读取测试通过了

之前的测试只在开始时读取文件头，检查补读位置、返回的字节和请求上限。实际文件识别可能在补读结束后重新访问开头。

1. [Android 16 MediaExtractorFactory](https://android.googlesource.com/platform/frameworks/av/+/refs/tags/android-16.0.0_r1/media/libstagefright/MediaExtractorFactory.cpp#148) 遍历已注册的探测器，[按名称排序](https://android.googlesource.com/platform/frameworks/av/+/refs/tags/android-16.0.0_r1/media/libstagefright/MediaExtractorFactory.cpp#316)。默认列表中 MP3 在 MP4 和 Matroska 前面。设备上的媒体模块及注册列表可能有差异。
2. [MP3Extractor 的 Resync](https://android.googlesource.com/platform/frameworks/av/+/refs/tags/android-16.0.0_r1/media/module/extractors/mp3/MP3Extractor.cpp#94) 最多扫描 128 KiB，还会检查疑似帧的后续帧。[TinyCacheSource](https://android.googlesource.com/platform/frameworks/av/+/refs/tags/android-16.0.0_r1/media/libstagefright/CallbackDataSource.cpp#130) 的 2 KiB 缓存可能已经不包含文件头。
3. [宿主读取器](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/BoundedAudioRangeReader.kt#L20-L54) 最初持有前 4096 字节。每次补读会替换当前窗口，只允许 4 次，共 128 KiB。用完预算后，请求窗口外的位置返回 `-1`，包括曾经成功读到的文件头。
4. [MP4 探测器](https://android.googlesource.com/platform/frameworks/av/+/refs/tags/android-16.0.0_r1/media/module/extractors/mp4/MPEG4Extractor.cpp#7254) 要从头读取文件类型。即使 `sidx` 全在前 4096 字节内，也可能读不到它。[宿主容器核验](https://github.com/FeoEarth/Coda_Android/blob/db4752722bea0efdba065fa7b535809ec73a8c84/app/src/main/java/org/feoearth/coda/OfficialAudio.kt#L659-L704) 在插件返回之后使用自己的 `MediaDataSource`。修改插件声明的大小、时长或格式并不能保留这里的字节。

## 可复现对照

两次独立执行结果一致。三个 60 秒的合成文件均已用 FFmpeg 完整解码并核对非静音 PCM 长度。下表只衡量探测器能否访问文件头。MP4 使用实际 AOSP 探测函数，WebM 只核对开头的 EBML 标记，不运行 libwebm。

| 文件 | 直接检查文件头 | 先探测 MP3，再用原读取器检查 | 仅在测试中保留初始 4 KiB |
| --- | --- | --- | --- |
| 分片 AAC / M4A | 可读 | 不可读 | 可读 |
| 普通 AAC / M4A | 可读 | 不可读 | 可读 |
| Opus / WebM | 可读 | 不可读 | 可读 |

两个包含 MP3 探测的组均用尽 4 次补读、共 131072 字节。保留首段的对照只复用原始响应字节，没有增加预算。其余区间仍可能缺失。它没有证明完整索引、实际时长、拖动、解码或设备出声，也没有解决强制广告、授权和网络问题。

[比较程序](../scripts/android-reader/SniffCheck.kt) 用额外的进程管道连接 AOSP C++ 探测函数和只读 Kotlin 读取器，模拟短读补齐，所有补读都返回合成文件的准确字节。未运行整个 Android 框架、Binder、其他探测器、真机网络或播放器。这组基线实验在宿主修复前完成。插件安装包不包含此测试。

### 复现命令

Linux 需要 Node.js、JDK、Kotlin、g++、curl、base64、FFmpeg 和 ffprobe。按 [README](../README.md) 安装依赖并构建测试包。以下从 Android 官方仓库下载四个 Apache-2.0 源文件到忽略的构建目录。校验脚本逐个验证固定 SHA-256，仅在临时目录提取和编译所需函数，不分发 AOSP 源码或二进制。

```bash
set -euo pipefail
export CODA_ANDROID_ROOT=/path/to/read-only/Coda_Android
export AOSP_SNIFF_DIR="$PWD/dist/android-16.0.0_r1"
export YTM_PACKAGE="$PWD/candidates/1.2.7-J-55ea89383498/youtube-music-1.2.7-J-55ea89383498.codaplugin"
mkdir -p "$AOSP_SNIFF_DIR"
base=https://android.googlesource.com/platform/frameworks/av/+/refs/tags/android-16.0.0_r1/media
for source in libstagefright/CallbackDataSource.cpp module/foundation/avc_utils.cpp \
  module/extractors/mp3/MP3Extractor.cpp module/extractors/mp4/MPEG4Extractor.cpp
do
  curl -qfsS --proto '=https' "$base/$source?format=TEXT" | base64 -d > "$AOSP_SNIFF_DIR/$(basename "$source")"
done
node scripts/check-android-reader.mjs --sniff
```

`Unreadable headers after MP3 scan with original reader: 3/3` 和退出码 2 表示三份样本均重现文件头无法读取。退出码 0 只表示受测文件头可读。要将结果用于发布判断，仍需核对同一原始媒体和实际选中的音源，并在 Coda 设备确认音频输出、整曲、定位、后台及连续播放。

## 修复结果

[Android 修复 `1ff9c6cae303`](https://github.com/FeoEarth/Coda_Android/commit/1ff9c6cae303c5b9db353fa0f1bef3dedad1bea9)仅修改 `BoundedAudioRangeReader.kt` 和 `OfficialAudioProbeTest.kt`。同一次核验保留最初的 4096 字节和后续成功取回的窗口，连续数据可以跨段回读。短距离向前探测在有足够空间时一并补齐缺口。保留 6 秒总时限、最多 4 次补读、每次最多 32 KiB、合计最多 128 KiB，以及原始网络和时长校验。

同一个 `--sniff` 测试使用该宿主和正式插件，三个文件头均可回读，失败数从 3/3 降至 0/3。Android 用户使用对应宿主测试构建后反馈可以播放。此结果没有覆盖必须由播放器处理的广告、DRM、过期签名或所有地区和账号。详见[验证记录](../VERIFICATION.md)。
