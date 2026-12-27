# Emby / Jellyfin 原片直放

在桌面 Chrome 里点海报中间的播放键，直接看媒体库里的原片。一次部署到服务器，换电脑后用浏览器登录就能用。Emby 和 Jellyfin 共用一套播放器，可以单独安装，也可以一起更新。

**[下载最新版](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/releases/latest)　·　[群晖与 Docker 部署](docs/DEPLOY.md)　·　[升级与回退](docs/DEPLOY.md#maintenance)　·　[报告问题](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/issues)**

![原片直放界面，左上角的播放详情显示视频直放、EAC3 本机解码、缓冲和丢帧](docs/player.png)

*桌面 Chrome 实际截图。测试短片由仓库中的脚本生成。按 `I` 可以随时查看视频、音轨、缓冲、丢帧和音画偏差。*

## 适合什么场景

如果原播放器显示「视频直接播放，音频转码」，通常是浏览器播不了原音轨。这个播放器用你当前的登录身份分段读取原文件，在浏览器中拆出视频和音轨。视频可直接送入 Chrome 解码，AC‑3、E‑AC‑3、DTS 和 TrueHD 等音轨在本机解码成 PCM。整个过程无需安装浏览器扩展，播放器也不会主动请求服务器转码。

| 你想做的事 | 怎么用 |
| --- | --- |
| 看电影、追剧 | 点击海报中央播放键，或点详情页的「原片直放」。支持本机续播、选集、下一集和章节跳转。按住 `Shift` 点击海报播放键可交还原站处理。 |
| 看 HDR | 符合条件的 BT.2020 PQ / HLG 片源可以在 Chrome 原生显示和 WebGPU 参考还原之间切换。可调曝光、暗部、饱和度、白点与峰值，支持映射到 SDR。 |
| 看字幕 | 支持常见文本字幕、ASS 样式、部分 MKV 内封 PGS 图形字幕。可设选轨偏好、字号、位置、延迟和 HDR 字幕亮度，也能导入本地 SRT / VTT / ASS / SSA。 |
| 快速定位 | 短按方向键快退或快进，连续按键合并定位。长按 `→` 默认临时 2 倍速，松开恢复。进退步长可分别调为 1–120 秒，界面可缩放至 50%–110%。 |

## 快速安装

在**运行媒体服务的 Docker 宿主机**上操作。需要 Python 3.8+、Docker CLI 和操作目标容器的权限。首次部署请在受信任、只有管理员可写的空目录中执行。已安装的服务需要允许写入 Web 目录。

### 1. 下载并校验

```sh
base=https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/releases/latest/download
curl -fLO "$base/direct-play.tar.gz" &&
curl -fLO "$base/SHA256SUMS" &&
grep '  direct-play.tar.gz$' SHA256SUMS | sha256sum -c - &&
tar -xzf direct-play.tar.gz &&
cd direct-play
```

也可以直接下载 [direct-play.zip](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/releases/latest/download/direct-play.zip)，解压后进入含 `deploy.py` 的 `direct-play` 目录。**请选成品包**，GitHub 自动生成的 Source code 需要先构建。

### 2. 选一条安装命令

用 `docker ps --format '{{.Names}}'` 查看实际容器名，替换示例中的 `embyserver` 和 `jellyfin`。以下三种用法选一种即可。

```sh
# 只装 Emby
python3 deploy.py install --emby embyserver

# 只装 Jellyfin
python3 deploy.py install --jellyfin jellyfin

# 两边一起装或一起更新
python3 deploy.py install --emby embyserver --jellyfin jellyfin
```

加 `--dry-run` 可预检。安装器先核对两边的网页入口与发布包，再写入独立资源目录并更新 `index.html`。它会将改动前的入口保存到本地 `.state/`。无需填写媒体库地址、密码或 API Key。

### 3. 打开影片

在桌面 Chrome 打开自己的 Emby Web 或 Jellyfin Web，按 `Ctrl + Shift + R` 强制刷新。打开电影或单集详情，点 **原片直放**，再按 `I` 查看播放详情。已有的详情页播放按钮仍然可用。

> 容器重建可能覆盖 Web 文件。按[自动恢复指南](docs/DEPLOY.md#scheduled)设置群晖任务计划或 cron，定期运行相同安装命令即可修复。安装器只使用本地包，不自动下载新版。

## 开始播放前请留意

- **网络与服务器**　网页和 API 需要同源，支持 `/web/` 和 `/前缀/web/`。原片接口需允许当前用户读取并返回 HTTP 206。网络带宽要能承受原片峰值码率。跳转到第三方网盘的直链、直播和需要服务器开流的媒体不在支持范围。
- **画面**　目标为近期桌面 Chrome，优先使用 MP4、MKV。可尝试 H.264、HEVC、AV1、VP9，实际能力取决于系统、显卡和编码规格。部分 HEVC 可走本机软解，4K 流畅度取决于设备。WebGPU 调整需要可用的安全上下文和 GPU，建议使用 HTTPS。杜比视界仅在可用基础层等条件满足时播放。
- **声音**　PCM 输出声道数受音频设备和浏览器限制，可能混为立体声。TrueHD 本机解码不提供 Atmos 或 DTS:X 源码透传。
- **记录**　可以读取服务器已有的进度，新的续播记录和偏好按站点与用户保存在当前浏览器。不会将直放进度回写到服务器。换设备仍能使用播放器，记录不会自动跟过去。
- **兼容性**　这是独立的 Web 增强项目。原生客户端、电视端、移动端和跨站连接不在适配范围。上游改版后，请先查看[排障表](docs/DEPLOY.md#troubleshooting)。

<details>
<summary><strong>常用快捷键</strong></summary>

| 操作 | 快捷键 |
| --- | --- |
| 从详情页打开播放器 | `Alt + P` |
| 播放或暂停 / 全屏 / 关闭菜单或返回 | `空格` / `F` / `Esc` |
| 快退、快进 / 精细定位 | `←`、`→` / `Shift` 拖动进度条 |
| 临时加速 | 长按键盘 `→` 或鼠标右键 |
| 音量 / 静音 | `↑`、`↓` / `M` |
| 查看播放详情 / 切换 HDR 模式 | `I` / `H`（可用时） |
| 字幕与音轨 / 开关字幕 | `S` / `C` |
| 选集 / 下一集 / 章节 / 画中画 | `E` / `N` / `J` / `P` |
| 快捷键帮助 | `?` |

</details>

## 开发与验证

构建需要 Node.js 22+ 和 Python 3.8+。浏览器测试另需桌面 Chrome 和带有 libx264、E‑AC‑3、TrueHD 编码器的 FFmpeg。

```sh
npm ci --ignore-scripts
npm run package
python3 -B -m unittest discover -s tests -v
npm test
```

Windows 可用 `python` 代替 `python3`。`npm run build` 只构建 `dist/`。`npm run package` 还会在 `artifacts/` 生成两种部署包和 SHA-256 校验清单。需要自定义程序位置时，设置 `PYTHON` 或 `CHROME_PATH`。

[两套站点适配器](src/sites)负责识别网页、登录状态与媒体接口。[共享播放器](src/app.js)处理解码、字幕、画面和操作。测试使用临时网页、模拟媒体接口和合成片段，无需连接真实媒体库。提交问题时请附上服务端和 Chrome 版本、封装与音视频编码、复现步骤，隐去服务器地址、令牌和账号信息。

## 鸣谢与许可

感谢 [Vela](https://github.com/braedonsaunders/vela) 和 [Marchen Player](https://github.com/marchen-dev/marchen-player) 在浏览器播放、HDR 和字幕体验上的启发。感谢 [Emby](https://github.com/MediaBrowser/Emby) 与 [Jellyfin Web](https://github.com/jellyfin/jellyfin-web) 社区。

媒体处理与音频解码依赖 [Mediabunny](https://github.com/Vanilagy/mediabunny) 和 [FFmpeg](https://github.com/FFmpeg/FFmpeg)，HEVC 软解使用 [hevc.js](https://github.com/lid-labs/hevc.js)，ASS 渲染使用 [JASSUB](https://github.com/ThaUnknown/jassub) 和 [libass](https://github.com/libass/libass)。感谢字体、封装库和开发工具的维护者。

本项目自编部分按 [GPL-3.0-only](LICENSE) 发布。第三方组件保留原许可证。[完整鸣谢、许可证与对应源码](THIRD_PARTY.md) 包含具体版本、补丁和重新构建的方法。
