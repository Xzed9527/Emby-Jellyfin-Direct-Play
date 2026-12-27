# Emby / Jellyfin 原片直放

**在桌面 Chrome 里播放 4K HDR 原片，无需 NAS 实时转码。**

播放器从 Emby 或 Jellyfin 分段读取原文件，在本机完成解封装、音视频解码、HDR 色调映射和字幕渲染。只要设备能解码、带宽足够，许多原本因格式不兼容而触发转码的影片，都能保留原始视频编码和分辨率。

Emby Web 和 Jellyfin Web 共用一套播放器。在服务器上部署一次，换电脑登录即可使用，无需浏览器扩展。

**[下载成品包](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/releases/latest)　·　[快速安装](#快速安装)　·　[群晖与 Docker 部署](docs/DEPLOY.md)　·　[兼容性排查](docs/DEPLOY.md#troubleshooting)**

![桌面 Chrome 播放 4K MKV，详情面板显示 HEVC Main 10 直接播放、BT.2020 PQ 映射到 SDR、TrueHD 5.1 本机解码，画面叠加内封 ASS 字幕](docs/player.png)

*桌面 Chrome 实播截图。这段合成的 4K MKV 测试片使用 HEVC Main 10 编码。浏览器将 HDR 映射到 SDR，同时渲染内封 ASS 字幕并解码 TrueHD 5.1 音轨。*

## 哪些转码可以省掉？

**为什么同一部电影，关掉字幕就能直放，打开字幕却要转码？** 当服务器需要把字幕烧进画面时，整段视频都得重新编码。让浏览器单独渲染字幕，服务器就可以继续传输原片。

| 原播放器遇到的限制 | 原片直放如何处理 |
| --- | --- |
| **MKV 封装不兼容** | 在浏览器中分离音视频轨道，按需重新封装视频数据。无需重编码，也不用提前把片库转成 MP4。 |
| **Chrome 无法解码 HEVC** | 优先使用浏览器原生解码。对部分无法原生播放的 HEVC 片源，播放器会尝试本机软件解码。4K 软解能否流畅播放取决于 CPU 性能。 |
| **HDR 片源遇到 SDR 屏幕** | 对 BT.2020 PQ / HLG 片源，可用 WebGPU 在本机做色调映射，保留高光和暗部细节。HDR 屏幕也可选择 Chrome 原生显示或 HDR 参考模式。 |
| **开启字幕需要烧录** | 通过 libass 渲染 ASS 字体、排版与特效，支持读取 MKV 内嵌字体及部分 PGS 图形字幕，也支持 SRT、WebVTT 和 SSA。 |
| **浏览器不支持原音轨** | 在本机把 TrueHD、DTS、E-AC-3、AC-3 解码为 PCM。实际输出声道取决于设备，可能降混为立体声，不提供 Atmos 或 DTS:X 源码透传。 |

## 什么情况下仍需要转码？

**直放不会降低原片所需的带宽。** 如果远程连接只有 20 Mbps，而影片平均码率达到 60 Mbps，仍应选择低码率版本或让服务器转码。电脑解不动原片时，也可以让服务器转换成设备支持的格式。

直放失败时，播放器会提示原因，不会自动向服务器申请转码。需要原站处理时，使用详情页原有的播放按钮，或按住 `Shift` 点击海报中央的播放键。

<details>
<summary>片源、设备与服务器的兼容条件</summary>

- **设备能力**　支持读取 MP4、MKV 等封装，视频编码范围为 H.264、HEVC、AV1 和 VP9。能否播放取决于具体编码规格和本机解码能力。WebGPU 画面处理需要安全上下文和可用的 GPU，建议通过 HTTPS 访问。
- **杜比视界**　仅播放能够确认兼容的 HDR10、HLG 或 SDR 基础层，需要 Chrome 原生支持 HEVC。无法确认基础层时会停止直放，避免偏色。
- **原片访问**　网页与 API 必须同源，当前账号需有原文件访问权限，服务器或反向代理需支持 Range 请求并返回 HTTP 206。不支持直播、需要服务器开流的媒体或跳转到第三方网盘的直链。

</details>

## 快速安装

在运行媒体服务的 Docker 宿主机上准备 Python 3.8+、Docker CLI 和容器操作权限。安装器需要写入目标服务的 Web 目录。非 Docker 环境请看[本机目录安装](docs/DEPLOY.md#自定义路径与非-docker-安装)。

1. 下载 [ZIP](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/releases/latest/download/direct-play.zip) 或 [tar.gz](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/releases/latest/download/direct-play.tar.gz)，用 [SHA256SUMS](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/releases/latest/download/SHA256SUMS) 校验后解压，进入含 `deploy.py` 的 `direct-play` 目录。成品包无需编译。
2. 运行 `docker ps --format '{{.Names}}'` 查看容器名，替换下方示例，**任选一条**执行。末尾加 `--dry-run` 可先预检。

```sh
# Emby
python3 deploy.py install --emby embyserver

# Jellyfin
python3 deploy.py install --jellyfin jellyfin

# 同时安装或更新两个服务
python3 deploy.py install --emby embyserver --jellyfin jellyfin
```

安装后强制刷新网页，点击海报中央播放键或详情页的「原片直放」。按 `I` 查看播放详情。视频栏显示「直接播放」或「本机 HEVC 软解」，两种方式都无需服务器重新编码视频。

<details>
<summary>在 Linux 或群晖终端下载并校验</summary>

在只有管理员可写的空目录中执行。校验通过后，下面的命令会解压并进入安装目录。

```sh
base=https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/releases/latest/download
curl -fLO "$base/direct-play.tar.gz" &&
curl -fLO "$base/SHA256SUMS" &&
grep '  direct-play.tar.gz$' SHA256SUMS | sha256sum -c - &&
tar -xzf direct-play.tar.gz &&
cd direct-play
```

</details>

安装器会备份原网页入口。容器重建后，可通过[群晖任务计划或 cron 自动恢复](docs/DEPLOY.md#scheduled)。更换版本前请阅读[升级、回退与卸载指南](docs/DEPLOY.md#maintenance)。

<details>
<summary>源码构建与验证</summary>

构建需要 Node.js 22+ 和 Python 3.8+。浏览器测试另需桌面 Chrome 和带有 libx264、E‑AC‑3、TrueHD 编码器的 FFmpeg。

```sh
npm ci --ignore-scripts
npm run package
python3 -B -m unittest discover -s tests -v
npm test
```

Windows 可用 `python` 代替 `python3`。`npm run build` 只构建 `dist/`。`npm run package` 还会在 `artifacts/` 生成两种部署包和 SHA-256 校验清单。需要自定义程序位置时，设置 `PYTHON` 或 `CHROME_PATH`。

测试使用临时网页、模拟媒体接口和合成片段，无需连接真实媒体库。[提交问题](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/issues)时请附上服务端和 Chrome 版本、封装与音视频编码、复现步骤，隐去服务器地址、令牌和账号信息。

</details>

## 鸣谢与许可

感谢 [Vela](https://github.com/braedonsaunders/vela) 和 [Marchen Player](https://github.com/marchen-dev/marchen-player) 在浏览器播放、HDR 和字幕体验上的启发。感谢 [Emby](https://github.com/MediaBrowser/Emby) 与 [Jellyfin Web](https://github.com/jellyfin/jellyfin-web) 社区。

媒体处理与音频解码依赖 [Mediabunny](https://github.com/Vanilagy/mediabunny) 和 [FFmpeg](https://github.com/FFmpeg/FFmpeg)，HEVC 软解使用 [hevc.js](https://github.com/lid-labs/hevc.js)，ASS 渲染使用 [JASSUB](https://github.com/ThaUnknown/jassub) 和 [libass](https://github.com/libass/libass)。感谢字体、封装库和开发工具的维护者。

本项目自编部分按 [GPL-3.0-only](LICENSE) 发布。第三方组件保留原许可证。[完整鸣谢、许可证与对应源码](THIRD_PARTY.md) 包含具体版本、补丁和重新构建的方法。
