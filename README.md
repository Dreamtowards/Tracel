# Tracel

**看见时间去了哪里,也看见电脑发生了什么。**

Tracel 是一款本地优先的 Windows 桌面应用:把应用活动、系统性能、AI 额度、日程和实时状态岛放在一起。名字取自 **Trace + Log**:追踪,并留下可以回看的记录。

[下载 Windows 版](https://github.com/Dreamtowards/Tracel/releases) · [快速开始](#快速开始) · [隐私与数据边界](#隐私与数据边界) · [开发指南](docs/development.md)

![Tracel 时间轴:应用活动、系统性能与右侧范围分析](apps/web/public/images/tracel-timeline.webp)

*截图来自实际桌面界面,使用虚构示例数据,不包含个人活动记录。*

## 功能一览

| 功能 | 一句话介绍 |
| --- | --- |
| [Activity 时间轴](#activity-时间轴) | 应用、窗口与系统性能放在同一条可缩放的时间轴上 |
| [Quota 额度](#quota-ai-额度) | 追踪 AI 工具的剩余额度、重置时间与消耗趋势 |
| [Calendar 日历](#calendar-日历) | 离线可用的周/日视图,可选同步 Google Calendar |
| [Island 状态岛](#island-状态岛) | 悬浮在屏幕顶部的小组件:音乐、歌词、系统状态、专注计时 |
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

不用反复打开各家网页,一眼看到额度还剩多少。

- **支持来源**:Codex、Cursor、Antigravity CLI、Qoder、OpenCode Go;其他工具提供检测与文档链接。
- **额度时间轴**:多账号、多周期、剩余/已用百分比、重置时间标记与倒计时。
- **自动采集**:可选每五分钟采集,失败时自动退避,并保留上一次成功的读数。
- **低额度提醒**:剩余 10% 以下时在状态岛和页面中提示(仅限新鲜数据)。
- 数据保存在独立的 `quota.sqlite3`;不读取多余凭据,不上传。

> 截图占位:`apps/web/public/images/tracel-quota.webp`(待补充)

### Calendar 日历

本地优先的日程,没有账号也能用。

- **周视图与日视图**:支持时区、夏令时、全天事件、跨日事件与重复规则(RRULE)。
- **离线可用**:数据保存在本地 `calendar.sqlite3`,先写本地,再后台同步。
- **Google Calendar 同步**(可选):OAuth PKCE 登录,令牌经 Windows DPAPI 加密;增量同步并检测编辑冲突。

> 截图占位:`apps/web/public/images/tracel-calendar.webp`(待补充)

### Island 状态岛

屏幕顶部的悬浮胶囊,收起时是时钟,展开后是多页面小面板。

- **音乐**:封面、进度、播放控制、同步歌词(本地 LRC 或 LRCLIB),支持网易云音乐,以及基于系统输出的实时频谱。
- **状态**:CPU/GPU/内存、网络、磁盘、电池、两分钟趋势线,可自定义常驻小组件。
- **额度与提醒**:固定关注的额度窗口,低电量/低额度时在胶囊侧边提示。
- **专注计时**:基于持久化截止时间的计时器。
- **外观**:原生玻璃材质、主题、吸附屏幕边缘,可选全屏时自动避让。
- 需要手动从 Island 页面开启;不会自动开始采集。

> 截图占位:`apps/web/public/images/tracel-island.webp`(待补充)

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
