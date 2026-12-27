# 部署与维护

[返回项目首页](../README.md) · [下载成品](https://github.com/Xzed9527/Emby-Jellyfin-Direct-Play/releases/latest) · [自动恢复](#scheduled) · [升级和卸载](#maintenance) · [排障](#troubleshooting)

## 1. 选好安装位置

准备好能正常登录和播放的 [Emby Server](https://emby.media/docker-server.html) 或 [Jellyfin](https://jellyfin.org/docs/general/installation/container/)。安装器仅增强服务器自带的 Web 客户端。同一站点的桌面 Chrome 用户刷新后都会看到新入口。想先试用时，建议用独立测试实例。

| 服务器环境 | 在哪里运行安装器 | 选项 |
| --- | --- | --- |
| 群晖 Container Manager、Linux Docker 或 Compose | 能运行 `docker ps` 的宿主机 | `--emby 容器名` 或 `--jellyfin 容器名`，可同时指定 |
| 直接安装、手动挂载的 Web 目录 | 本机能写入该目录的位置 | `--emby-dir 目录` 或 `--jellyfin-dir 目录` |
| 自定义容器镜像 | Docker 宿主机 | 容器名加 `--emby-root` 或 `--jellyfin-root` 指向容器内的目录 |

需要 Python 3.8 或更高版本，无需 pip、Node.js 或额外常驻容器。Docker 模式会通过当前 Docker 上下文，以容器内的 `0:0` 执行 `sh` 和基础文件命令。先确认目标是自己管理的容器。请将安装包、运行脚本和备份放在只有管理员能写的目录，避免把部署目录放进对外服务的 Web 根目录。

## 2. 安装并预检

从 Releases 选 `direct-play.zip` 或 `direct-play.tar.gz`。两个包内容相同。可在电脑上下载后传给 NAS，也可以在宿主机按[首页步骤](../README.md#快速安装)下载。先校验，后解压。选择 ZIP 时在下载目录运行以下命令。

```sh
grep '  direct-play.zip$' SHA256SUMS | sha256sum -c -
```

看到 `OK` 后解压。在包含 `deploy.py` 的 `direct-play` 目录下执行。

```sh
python3 --version
docker ps --format '{{.Names}}\t{{.Image}}'
python3 deploy.py install --emby embyserver --jellyfin jellyfin --dry-run
```

将两个名字换成实际的容器名。只用一个服务时，去掉另一个选项和对应名称，下文每条命令都一样。Compose 用户可用 `docker compose ps` 查看 **NAME** 列。

安装器会先检查入口文件特征和资源校验值。预检不写入文件。确认输出中的容器及目录无误后执行安装和核对。

```sh
python3 deploy.py install --emby embyserver --jellyfin jellyfin
python3 deploy.py status  --emby embyserver --jellyfin jellyfin
```

**正确结果**是每个站点都显示版本号和 `OK`。首次安装一般需要写入 4 个资源并修改入口。健康状态下重复安装不会改动文件。`status` 返回码 0 表示符合本地包，2 表示需要安装或修复，普通执行错误返回 1。

### 自定义路径与非 Docker 安装

自动检测的 Emby 路径为 `/system/dashboard-ui`、`/opt/emby-server/system/dashboard-ui`，Jellyfin 路径为 `/jellyfin/jellyfin-web`、`/usr/share/jellyfin/web`、`/usr/share/jellyfin/web-client`。目录应直接包含 `index.html` 和宿主 Web 静态资源。不要选择媒体目录或服务器配置目录。

```sh
# 镜像把 Emby 网页放在自定义目录时，指定容器内的绝对路径
python3 deploy.py install --emby media --emby-root /opt/custom/dashboard-ui

# 已有宿主机文件夹时，直接指定本机路径
python3 deploy.py install --jellyfin-dir /usr/share/jellyfin/web

# Windows PowerShell 本机路径示例
python deploy.py install --jellyfin-dir "C:\MediaServer\Web"
```

只读镜像建议在镜像构建或发布步骤准备可写 Web 副本，依上例执行 `--*-dir` 再提供给服务。更新宿主时要基于新版 Web 文件重新安装。单文件挂载的 `index.html` 可能无法原子替换，优先使用完整 Web 目录。

## 3. 验证网页

1. 打开服务器自己的 `/web/index.html`，或反向代理下的 `/cinema/web/index.html`。按 `Ctrl + Shift + R` 重新加载，登录有原文件访问权限的账号。
2. 打开电影或单集详情，检查原播放按钮旁的「原片直放」。进入媒体库后，普通点击海报中央播放键也应打开直放。点击海报其他位置仍可查看详情。
3. 按 `I` 查看视频、音轨和缓冲。有条件时，在开发者工具的网络面板筛选 `stream.`，确认原文件请求含 `Static=true`，响应为 `206 Partial Content` 且有 `Content-Range`。
4. 测试短按方向键跳转、长按 `→` 加速、`S` 选轨和 `Esc` 返回。个别文件无法直放时，使用详情页原播放键或按住 `Shift` 点击海报的播放键。

### 反向代理和登录

网页、静态资源、媒体 API 要使用相同的协议、主机名和端口。以 `/cinema/web/` 为例，浏览器应能从 `/cinema/web/direct-play-…/` 读取脚本，Emby 的媒体接口应位于 `/cinema/emby/`，Jellyfin 的媒体接口应位于 `/cinema/`。反向代理必须与 Web 客户端配置的公开前缀一致。

保留请求的 `Range`、登录请求头以及响应的 `Content-Range`。不要将脚本请求重写成 HTML，或对带有完整性校验的文件做二次压缩改写、自动拼接等内容变换。正常的 HTTP gzip 传输可以使用。原片请求不跟随外部重定向。请勿把 API Key 写进 URL 或安装脚本。

<a id="scheduled"></a>
## 4. 让容器重建后自动恢复

把解压好的目录放在容器之外，保留 `deploy.py` 和整个 `dist/`。下面的计划任务会定时检查并重装这份本地版本。容器短暂停机时本轮可能失败，下次运行会重新查找容器 ID。若希望两个服务各自独立恢复，可为每个服务分别设一条任务。

### 群晖 DSM

1. 在 Container Manager 中确认容器名。在套件中心确认 Python 3 可用。假设安装目录是 `/volume1/docker/direct-play`，请替换为自己的路径。
2. 打开「控制面板 → 任务计划 → 新增 → 计划的任务 → 用户定义的脚本」，选择能管理这两个容器的账号。任务名可用「原片直放检查」。在计划中选择每天、每 5 分钟执行一次。
3. 将下面的内容填入用户定义的脚本，保存后手动运行一次，查看结果。只有一个容器时删去另一组选项。

```sh
export PATH=/usr/local/bin:/usr/bin:/bin
cd /volume1/docker/direct-play || exit 1
python3 -B deploy.py install --emby embyserver --jellyfin jellyfin
```

### Linux cron 或部署流水线

以下示例要求系统具备 `flock`，安装目录为 `/opt/direct-play`。使用管理容器的账号，在 `crontab -e` 中新增一行。也可以在 `docker compose up -d` 成功后运行同一安装命令。

```cron
*/5 * * * * cd /opt/direct-play && /usr/bin/flock -n .deploy.lock /usr/bin/python3 -B deploy.py install --emby embyserver --jellyfin jellyfin
```

<a id="maintenance"></a>
## 5. 更新、回退与卸载

**安装器会改什么**　每个站点会得到一个 `direct-play-版本-摘要/` 目录，包含本站加载器、共用播放器、字幕资源和许可包。入口里只添加一个由 `ejdp:start` 和 `ejdp:end` 包围的脚本块。旧入口按内容摘要备份到安装目录的 `.state/`，也可以传 `--state-dir /path/to/backups`。不修改账户、数据库或媒体文件。

**更新播放器**　暂停旧版定时任务，将新版解压到另一个目录，保留旧版。用新版先预检，再执行相同的 `install` 和 `status` 命令。确认播放正常后，将定时任务改到新版目录再启用。不要让两个版本的定时任务同时运行。

**回退**　用旧版目录内的 `deploy.py install` 加上原来的站点参数重新安装，并将定时任务切回旧版。两边一起安装时会先检查全部目标，再校验资源，最后逐站切换入口。若第二站切换失败，脚本会尝试撤回第一站本次写入的入口。遇到其他进程的改动或断电，请重新运行 `status`，保留备份排查。宿主更新后，请勿用旧宿主的整份 HTML 覆盖新版入口。

**仅更新了 Emby 或 Jellyfin**　等容器运行后执行同一份 `install`，或等定时任务恢复。若上游网页结构不再匹配，安装器会停止，避免覆盖陌生入口。

**停用并卸载**　先停掉定时任务，再运行下列命令，最后强制刷新网页。卸载会从当前网页中移除本项目的加载块，保留其他插件的改动。重复执行安全。已下载的浏览器记录、备份和未引用的版本资源目录会保留，方便回退。若要回收空间，确认没有页面或旧版引用后，只清理自己安装的对应版本目录。

```sh
python3 deploy.py uninstall --emby embyserver --jellyfin jellyfin
```

<a id="troubleshooting"></a>
## 6. 排障

| 现象 | 先检查 |
| --- | --- |
| 找不到 `dist/manifest.json` | 使用 Releases 的 `direct-play.zip` 或 `direct-play.tar.gz`。若下载的是源码，先按首页的开发步骤构建。 |
| Docker 找不到或拒绝访问 | 在同一账号、同一环境检查 `docker ps`、Docker 上下文和容器运行状态。避免为解决权限问题开放 Docker 套接字。 |
| 网页目录或特征不匹配 | 核对目标类型和路径，确认服务实际提供这份入口。已有其他直放脚本时，先按原集成方式停用。存在预压缩的 `index.html.gz` 或 `.br` 时，先在自己的发布流程里统一处理这些副本。 |
| `status` 正常但没有按钮 | 使用近期桌面 Chrome 和原站网页。检查缓存、反代、Service Worker、脚本响应类型和 CSP。播放器按需加载，先打开一部电影的详情页再检查 `player.js`。 |
| 无法获取媒体或字幕 | 检查权限、登录、前缀、302 跳转和 Range 响应。某些内封字幕需要额外读取文件片段。可先导入小于 5 MB 的本地文本字幕。 |
| ASS 样式未生效 | 检查字幕样式设置和 `ass-kit.js` 加载，站点策略需允许所用的 Worker、Blob 及 WebAssembly。不要为了排查而关闭整站安全策略。 |
| 画面卡顿或没有 HDR 调整 | 按 `I` 区分缓冲不足和丢帧。检查硬件解码、片源色彩标记、HTTPS、WebGPU、操作系统与显示器的 HDR 开关。先用 H.264 SDR 片源验证基础播放。 |
| 有声音但只有双声道 | 检查系统输出设备、多声道设置和播放器立体声选项。浏览器输出 PCM，不能保证无损源码透传。 |

反馈问题时请给出两端版本、安装方式、复现步骤和脱敏的错误短句。不要公开请求头、完整媒体 URL、备份文件或带登录数据的网络记录。
