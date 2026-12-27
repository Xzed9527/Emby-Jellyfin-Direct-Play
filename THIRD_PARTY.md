# 鸣谢、许可证与对应源码

本项目自编的播放器、适配层与部署工具采用 [GPL-3.0-only](LICENSE)。第三方文件保留各自的版权和许可。发布包内的 `dist/notices.zip` 汇集依赖的许可文本、版本、来源、已有的构建说明、补丁与部分源码。完整依赖树见 [package-lock.json](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/blob/v2.9.1/package-lock.json)。

## 功能参考和宿主

- 感谢 [Vela](https://github.com/braedonsaunders/vela) 和 [Marchen Player](https://github.com/marchen-dev/marchen-player)。它们在浏览器本地播放、HDR 画面处理、字幕与交互方面的探索给了本项目启发。
- 感谢 [Emby](https://github.com/MediaBrowser/Emby) 与 [Jellyfin Web](https://github.com/jellyfin/jellyfin-web)。本项目独立维护，通过已登录的 Web 客户端工作。用户自行安装宿主，发布包不含宿主程序或媒体库。
- 上述项目名称仅用于说明参考来源和兼容关系。解码器与渲染器的来源见下表。

## 随播放器交付的组件

| 组件与版本 | 用途 | 许可 |
| --- | --- | --- |
| [Mediabunny](https://github.com/Vanilagy/mediabunny/tree/4a470008c6ec73c0ae614d7446e84374f78770ac) 1.66.8，含同版本的 [ac3](https://github.com/Vanilagy/mediabunny/tree/4a470008c6ec73c0ae614d7446e84374f78770ac/packages/ac3)、[dts](https://github.com/Vanilagy/mediabunny/tree/4a470008c6ec73c0ae614d7446e84374f78770ac/packages/dts)、[truehd](https://github.com/Vanilagy/mediabunny/tree/4a470008c6ec73c0ae614d7446e84374f78770ac/packages/truehd) | 解封装、视频分段与音频解码接口 | MPL-2.0 |
| [FFmpeg](https://github.com/FFmpeg/FFmpeg/tree/60a2818f76dcd1fee3155b1791304af104a0fc1b) | 上述三个音频组件内嵌的 WebAssembly 解码器 | LGPL-2.1-or-later |
| [hevc.js](https://github.com/lid-labs/hevc.js) · `@hevcjs/core` 1.9.3 与 `@hevcjs/mediabunny-plugin` 0.2.0 | HEVC 软件解码路径 | MIT |
| [MP4Box.js](https://github.com/gpac/mp4box.js) 2.6.0 | 间接媒体依赖 | BSD-3-Clause |
| [JASSUB](https://github.com/ThaUnknown/jassub/tree/c173c275d1ea0a334a05fe960db4126e39798991) 2.5.39，含 JavascriptSubtitlesOctopus 贡献者的工作 | ASS 字幕渲染、Worker 及随包回退字体 | JS 包装层 MIT，原生部分见下文 |
| [Fontsource](https://github.com/fontsource/font-files) · [Noto Sans SC](https://github.com/notofonts/noto-cjk) 5.2.7 字体包 | 简体中文字幕回退字体 | OFL-1.1 |
| [abslink](https://github.com/ThaUnknown/abslink) 1.3.1 · [lfa-ponyfill](https://github.com/ThaUnknown/lfa-ponyfill) 1.1.1 · [rvfc-polyfill](https://github.com/ThaUnknown/rvfc-polyfill) 1.0.8 · [throughput](https://github.com/ThaUnknown/throughput) 1.0.2 | Worker 通信、浏览器兼容与吞吐统计等间接依赖 | 依次为 Apache-2.0、MIT、GPL-3.0、MIT |

JASSUB 上游固定了 [libass](https://github.com/libass/libass/tree/e84a91fa7f1388638a37cc6860b6404bb60e67cc)、[FriBidi](https://github.com/fribidi/fribidi/tree/68162babff4f39c4e2dc164a5e825af93bda9983)、[FreeType](https://github.com/freetype/freetype/tree/0a0221a1347e2f1e07c395263540026e9a0aa7c7)、[HarfBuzz](https://github.com/harfbuzz/harfbuzz/tree/30485ee8c3d43c553afb9d78b9924cb71c8d2f19) 和 [Brotli](https://github.com/google/brotli/tree/028fb5a23661f123017c060daa546b55cf4bde29) 等源码版本。其包声明为 `LGPL-2.1-or-later AND (FTL OR GPL-2.0-or-later) AND MIT AND MIT-Modern-Variant AND ISC AND NTP AND Zlib AND BSL-1.0`。

开发时使用 [esbuild](https://github.com/evanw/esbuild) 0.28.2（MIT）和 [Playwright](https://github.com/microsoft/playwright) 1.61.1（Apache-2.0）。生成测试片段用到系统安装的 FFmpeg CLI。

## 获取并替换组件

1. 从[对应版本](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/releases/tag/v2.9.1)取得项目源码，运行 `npm ci --ignore-scripts`。各 npm 包的下载 URL 和完整性摘要保存在锁文件和 `notices.zip` 内各包的 `upstream.json` 中。
2. 音频插件使用 [FFmpeg 对应源码压缩包](https://github.com/FFmpeg/FFmpeg/archive/60a2818f76dcd1fee3155b1791304af104a0fc1b.tar.gz) 与 [Emscripten 4.0.21](https://github.com/emscripten-core/emscripten/tree/d6f42310010ddec0753a69bab01a4b33aae255b7)。AC-3 包使用上游随附的 `ffmpeg-ac3-encoder-audio-frame-queue.patch`，DTS、TrueHD 包使用未修改的 FFmpeg。各包的 `README.md`、`src/bridge.c`、许可及补丁在 `notices.zip` 内。按对应说明编译，生成新插件后替换 `node_modules/@mediabunny/` 下相应包。
3. 修改字幕库时，递归检出上表的 JASSUB 提交与子模块，按其 `run-docker-build.sh` 说明构建，替换 `node_modules/jassub` 内的产物。本站的 [构建脚本](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/blob/v2.9.1/scripts/build.mjs) 把 JASSUB 加载器中 Worker 与 Wasm 的两个 URL 改为由播放器提供的 Blob URL，合并 Worker、原始 Wasm 和字体，不修改其 Wasm 字节。
4. 替换所需组件后，在项目根目录执行 `npm run build` 和 `npm run package`，再安装自己构建的发布包。构建会重算资源完整性摘要。继续分发时请一并保留许可、声明和相应源码的获取方式。
