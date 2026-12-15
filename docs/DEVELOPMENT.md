# 开发

插件使用 TypeScript，通过 Coda SDK 在 JavaScriptCore / QuickJS 中运行。宿主源码只用于兼容性检查。

## 构建与测试

需要 Node.js 22+（直接运行 TypeScript 验证脚本建议 22.18+）及 npm；完整媒体测试与双引擎测试需要 FFmpeg。

```sh
npm ci
npm test
(cd dist && sha256sum --check SHA256SUMS)
```

- `npm run build`：生成正式包及手动导入版。
- `npm run build:candidate`：生成带来源提交标识的候选包，不更新订阅。
- `npm run live` 使用 macOS 音源描述路径检查匿名只读接口，可用 `YTM_LANG` 切换语言。此命令不访问媒体服务器。
- `npm run probe-auth`：公开登录入口与匿名接口检查。
- `npm run live:playback -- --full` 检查媒体 Range、未缓存定位及完整解码。默认运行 Android 路径。用 `YTM_PLATFORM=ios` 检查 iOS 预读，也可设置 `macos` 或用 `YTM_VIDEO_ID` 指定视频。退出码 2 表示未取得所需证据。FFmpeg 解码无法验证宿主出声。

双宿主桥接测试：

```sh
CODA_ROOT=/path/to/Coda CODA_ANDROID_ROOT=/path/to/Coda_Android \
JSC=/path/to/jsc QJS=/path/to/qjs npm run engines
```

QuickJS 需要支持 Uint8Array.fromBase64。测试模拟宿主回调，不代表真机播放或登录成功。候选包通过 receipt.json 记录的 sourceCommit 复现，可用 `YTM_PACKAGE` 指定测试包、`node scripts/package-id.mjs 文件.codaplugin` 核对包身份。Apple 宿主比较版本时忽略 `-rc.` 后缀，切换同版本构建需手动覆盖导入并确认启用。其他实测方法见[播放说明](../PLAYBACK.md#复核方法)。

## 源码与参考

- `src/`：账号、网络、解析、音乐库、搜索与播放。
- `sdk/`：原版 Coda SDK 声明；更新时核对上游版本和摘要。
- `test/`、`scripts/`：回归测试、构建与诊断工具。
- [原生播放](../NATIVE_PLAYBACK.md)、[宿主限制](../HOST_LIMITS.md)、[Android 读取器](ANDROID_READER.md)、[播放器参考](PLAYER_REFERENCE.md)
- [验证记录](../VERIFICATION.md)、[第三方声明](../THIRD_PARTY.md)
- [高级登录备用方案](../advanced/README.md)、[桌面 OAuth 实验](../tools/oauth-desktop/README.md)

## 发布

同步更新 package.json、package-lock.json 和 plugin.json，完成相应测试后运行 `npm run stage-release`，更新 VERIFICATION.md 中的版本、实际验证结果和校验值。正式订阅更新前需要真实播放反馈。

提交并推送发布时：

```sh
tag="v$(node -p 'require("./package.json").version')"
git tag "$tag"
git push --atomic origin main:main "refs/tags/$tag"
npm run verify-published
gh release create "$tag" --verify-tag \
  --repo FeoEarth/Codaplugin_YTMusic --target "$(git rev-parse HEAD)" \
  --title "YouTube Music $tag" --notes-file VERIFICATION.md
```

GitHub Actions 仅手动触发，默认校验构建产物；明确选择发布才创建 Release。不得将模拟验证当成真实设备验收。
