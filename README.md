# Tracel

**用时间轴回看电脑活动，用灵动岛查看实时状态。**

Tracel 是一款本地优先的 Windows 桌面应用。在时间轴上拖选一段时间，回看当时用了哪些应用，以及 CPU、GPU、内存和网络的变化。屏幕顶部的灵动岛可以常驻显示正在播放的音乐、系统负载和 AI 工具额度。应用还提供额度历史、重置倒计时、离线日历，以及带昼夜地图的世界时间。

[下载 Windows 版](https://github.com/Dreamtowards/Tracel/releases) · [灵动岛截图](#island-灵动岛) · [快速开始](#快速开始) · [隐私与数据边界](#隐私与数据边界) · [开发指南](docs/development.md)

[![Tracel Activity 时间轴，上方是可拖动的总览，中间是应用活动和系统性能轨道，右侧是范围概览](docs/screenshots/activity-timeline.png)](docs/screenshots/activity-timeline.png)

*Activity 时间轴可对照应用活动、系统性能和音频变化，右侧按应用或类别汇总所选时段。*

## 功能一览

| 功能 | 一句话介绍 |
| --- | --- |
| [Activity 时间轴](#activity-时间轴) | 应用、窗口与系统性能放在同一条可缩放的时间轴上 |
| [Quota 额度](#quota-ai-额度) | 追踪 AI 工具的剩余额度、重置时间与消耗趋势 |
| [Calendar 日历](#calendar-日历) | 离线可用的周/日视图,可选同步 Google Calendar |
| [世界时间](#世界时间) | 在同一条时间轴上对照多个时区，在昼夜地图上查看城市位置和当地时间 |
| [Island 灵动岛](#island-灵动岛) | 在屏幕顶部显示音乐、歌词、系统状态和专注计时 |
| [实用工具](#实用工具) | 音频诊断、文件占用查询、阻止自动睡眠、显示超时设置 |

---

### Activity 时间轴

回看一天:用了哪些应用,电脑什么时候忙起来。

- **多轨道**:应用与窗口、CPU 与内存、GPU 与显存、网络与磁盘、音频与媒体、电池与供电。
- **缩放与平移**:从整天节奏放大到秒级细节,支持跨日浏览。
- **拖选即分析**:选中一段时间,右侧显示应用与分类排行、性能统计和媒体记录。
- **应用分类**:通过 `categories.json` 自定义分类与规则,历史视图会随之重新归类。
- **逐项开关**:每类采集都可单独开启或关闭;缺失读数不会被当作 0。

### Quota AI 额度

集中查看各个 AI 工具的剩余额度、历史变化和下一次重置时间。

- **自动检测**：打开「数据源 → AI 工具」时自动检测本机安装。Codex、Cursor、Antigravity CLI、Qoder 和 OpenCode Go 支持额度采集，其他工具可查看安装状态和官方文档。
- **历史额度**：按账号和额度周期记录剩余与已用百分比，可在时间轴上回看变化。
- **未来重置与重置卡**：显示服务提供的下次自动重置时间和倒计时，并在时间轴上标出每张重置卡的到期时间。
- **自动采集**：可选每五分钟采集，失败时自动延后重试，并保留上一次成功的读数。
- **低额度提醒**：剩余 10% 以下时在灵动岛和页面中提示（仅限新鲜数据）。
- 额度记录保存在本地的 `quota.sqlite3`。

**额度历史、自动重置与重置卡到期**

[![Quota 时间轴，显示各账号和各周期的历史额度、未来自动重置时间及重置卡到期标记](docs/screenshots/quota-timeline.png)](docs/screenshots/quota-timeline.png)

**AI 工具检测与采集设置**

[![数据源的 AI 工具页，显示安装检测结果、额度读数和自动采集开关](docs/screenshots/quota-data-sources.png)](docs/screenshots/quota-data-sources.png)

### Calendar 日历

本地优先的日程,没有账号也能用。

- **日、周与多日视图**支持一次查看 1–16 天，也支持时区、夏令时、全天事件、跨日事件与重复规则（RRULE）。
- **离线可用**:数据保存在本地 `calendar.sqlite3`,先写本地,再后台同步。
- **Google Calendar 同步**(可选):OAuth PKCE 登录,令牌经 Windows DPAPI 加密;增量同步并检测编辑冲突。

**显示设置与录屏隐私**

[![日历显示设置，包含日程样式、录屏隐私、显示天数和时间轴缩放](docs/screenshots/calendar-display-settings.png)](docs/screenshots/calendar-display-settings.png)

**经典风格视图与日期选择器**

[![日历 9 天视图，左上角展开月份和日期选择器](docs/screenshots/calendar-date-picker.png)](docs/screenshots/calendar-date-picker.png)

### 世界时间

把不同城市的当地时间对齐到同一条时间轴上，方便找出适合跨时区开会或协作的时段。

- **多时区轨道**可添加城市、拖动排序和设定基准时区。支持划选时段进行对照，也可以高亮各时区重叠的工作时段。
- **昼夜地图**在底部标出所选城市的位置和当地时间。可以拖动地图查看不同区域，也能在设置中开启渐变昼夜分界线。
- **显示设置**可切换 12 或 24 小时制，并调整时间轴跨度、昼夜明暗对比和地图高度。

[![世界时间页面，上方对齐多个城市的时区轨道，下方的昼夜地图标出城市位置和当地时间](docs/screenshots/world-time.png)](docs/screenshots/world-time.png)

### Island 灵动岛

灵动岛收起时可显示时钟、正在播放的音乐和自选状态组件，展开后可以控制播放、查看歌词和性能详情，也可以开启专注计时。

- **音乐**支持封面、进度、播放控制、网易云音乐、同步歌词（本地 LRC 或 LRCLIB）和基于系统输出的实时频谱。
- **系统状态**显示 CPU、GPU、内存、磁盘、网络和电池，提供两分钟趋势线，也可自定义常驻小组件。
- **AI 额度与提醒**可固定关注的额度窗口，低电量或低额度时会在灵动岛侧边提示。
- **专注计时**基于持久化的截止时间。
- **外观**支持黑色、磨砂玻璃和动态背景，可吸附屏幕边缘，并可设为在其他应用全屏时自动避让。
- 从侧边栏的「灵动岛」页面手动开启。活动采集由采集设置单独控制。

#### 收起时

**黑色**

![黑色灵动岛，显示音乐、硬件指标、AI 额度以及网络与磁盘速率](docs/screenshots/island-black.png)

**磨砂玻璃**

![磨砂玻璃灵动岛，显示音乐、硬件指标、AI 额度以及网络与磁盘速率](docs/screenshots/island-glass.png)

**动态背景**

![动态背景灵动岛，蓝绿色背景上显示音乐、硬件指标、AI 额度以及网络与磁盘速率](docs/screenshots/island-dynamic.png)

#### 展开后

| 音乐 · 磨砂玻璃 | 音乐 · 深色 |
| --- | --- |
| ![磨砂玻璃音乐面板，左侧是播放控制，右侧是同步歌词与翻译](docs/screenshots/island-music-glass.png) | ![深色音乐面板，显示专辑封面、播放进度与同步歌词](docs/screenshots/island-music-dark.png) |

**AI 额度**

![灵动岛 AI 额度面板，显示各工具的额度环、使用周期和重置倒计时](docs/screenshots/island-quota.png)

**系统状态**

![灵动岛系统状态面板，显示 CPU、显卡、内存、磁盘、网络和占用最高的进程](docs/screenshots/island-system-status.png)

### 实用工具

- **音频诊断**:查看各输出设备上正在发声的应用会话与电平。
- **文件占用**:查询某个文件当前被哪些进程占用。
- **阻止自动睡眠**:临时请求系统不要空闲睡眠。
- **显示超时**:读取并保存电源计划的显示器关闭时间。
- **登录时启动**:可选,仅启动客户端,不会常驻后台。

---

## 隐私与数据边界

**会做**

- 所有记录和设置只保存在本机。
- 采集默认关闭,由你逐项开启。
- 麦克风只读取电平。

**不会做**

- 不录音、不截屏、不记录按键或文件内容。
- 不上传活动记录;额度查询只访问对应服务的官方接口。
- 不提取浏览器 URL(窗口标题可能含文档名,请自行决定是否开启)。

**当前限制**

- 仅支持 Windows。
- 关闭 App 会停止采集,暂无独立后台服务。
- 暂无自动清理历史的策略。

更多细节见[采集器文档](docs/collectors.md)。

## 快速开始

1. 前往 [Releases](https://github.com/Dreamtowards/Tracel/releases) 下载 `Tracel-<版本>-windows-x64.zip`,解压得到 `Tracel.exe`。
2. 运行。需要 Windows WebView2 运行时;首次启动默认关闭采集。
3. 在设置或时间轴表头中打开采集总开关,并选择想记录的项目。使用一段时间后即可回看。
4. 想使用 Quota、Calendar、Island,从左侧导航进入对应页面。

当前为持续开发中的预览版本。

## 在线演示

- [`/timeline`](http://127.0.0.1:3000/timeline):复用桌面界面,使用虚构数据,不会监测访问者的电脑。
- [`/quota`](http://127.0.0.1:3000/quota):30 天、五分钟采样的模拟额度。

```sh
npm ci
npm run dev
```

启动后访问[产品首页](http://127.0.0.1:3000/)。原生开发使用 `npm run dev:desktop`,需要 Rust MSVC 与 Windows SDK,详见[开发与部署指南](docs/development.md)。

## 文档

- [桌面端与发布说明](apps/desktop/README.md)
- [架构](docs/architecture.md) · [数据模型](docs/data-model.md) · [采集器](docs/collectors.md)
- [共享时间轴组件](packages/timeline/README.md)
- [Island 说明](docs/desktop-island.md)

**Radar** 是独立的网站统计 MVP,位于 `/radar`,使用 Cloudflare Worker 与 Supabase;原模拟地图保留在 `/radar/demo`。桌面端不包含 Radar,接入步骤见 [Radar 开发指南](docs/radar-development.md)。
