# Tracel 项目审查（2026-10-20）

本次基于工作区实际代码、架构文档及本地验证；参考提交为 `6622fc3`，工作区 Desktop 版本为 `0.2.20`。这是一份审查记录，不代表下面的重构已经实施。执行任务见 [重构计划](refactoring-plan.md)。

## 总体判断

现有 npm/Cargo monorepo 边界值得保留：Web 承载官网、Radar 和 Timeline demo，Desktop 承载 Tauri/Windows 能力，共享 Timeline 承载浏览器可用的展示与分析。SQLite 事务迁移、零值与缺失值区分、半开区间、原始统计与展示 LOD 分离，已有实质实现和测试。

主要问题是聚合选区导出的样本元数据不自洽、历史加载路径演进后留下了未接入的优化与过时文档、复杂异步流程缺少直接测试、原生测试混合了机器能力要求，以及发布脚本没有落实发布约束。优先修这些问题，再拆大文件。当前没有证据支持更换框架、重写数据库或合并 Radar 与 Activity 模型。

## 验证结果与边界

| 检查 | 实际结果 |
| --- | --- |
| `npm run typecheck` | 通过，三个 workspace |
| `npm test` | 62 项通过：Web 11、Desktop 25、Timeline 26 |
| `npm run build` | 通过；静态导出包含 `/`、`/radar`、`/timeline`；Desktop Vite 构建通过 |
| `npm run check:rust` | 通过，包含 Tauri workspace |
| `npm run test:rust` | 未通过；第一轮在 agent 的两个机器能力测试处停止 |
| 补充 Rust 诊断 | 排除第一轮两个测试后，发现 Desktop 另外三个测试失败；显式排除这五项后，其余 46 项通过。这不等于完整 Rust 测试通过 |

五个失败测试及观察到的错误：

1. `tests::native_system_metrics_are_available`：无法访问前台窗口，桌面应用枚举失败。
2. `extended::tests::native_network_disk_audio_and_media_read_only_smoke`：SMTC 媒体服务不存在，错误 `0x80070424`。
3. `autostart::registry::tests::isolated_registry_entry_roundtrips_and_repairs_a_moved_exe`：测试专用 HKCU 键访问被拒绝，Windows error 5。
4. `file_usage::tests::reports_live_file_holder_and_releases_query_resources`：Restart Manager 查询失败，Windows error 29。
5. `system_tools::tests::update_policy_roundtrip_and_conflicts_use_only_isolated_user_registry`：测试专用 HKCU 键访问被拒绝。

这些结果说明当前执行环境不满足部分原生集成测试前置条件，不能据此认定相应生产功能有缺陷，也不能直接把失败断言改成忽略错误。完整 Windows 交互会话验证仍然需要执行。

Desktop 构建主 JS 为 **617.37 kB，gzip 199.09 kB**，并出现超过 500 kB 的 chunk 提示。这是体积基线，尚未测量冷启动耗时。本次没有启动 GUI 做视觉/交互验收，没有生成 EXE、ZIP 或安装器，没有部署网站，也没有验证线上下载访问性。

补充诊断日志位于忽略目录 `target/project-audit-2026-10-20/`，不会随 Git 分发；上述结果已在本文保留。

## 优先改进项

优先级含义：P1 是应先处理的发布、可靠性或明显重复工作；P2 是维护性和需要测量支撑的优化。这里没有确认的 P0 数据破坏漏洞。

### R00 / P1：聚合样本导出裁剪后 coverage 可能超过样本时长

证据：`packages/timeline/src/Explorer.tsx:311` 的 metrics 导出把 time/end 裁剪到选区，却保留原 bin 的 coverage、values 和 extrema；`apps/desktop/src/historyProjection.ts` 定义 coverage 为 bin 内实际覆盖秒数。精确 analytics 来自另一条原始记录分析路径。

本次用生产 `compactCapture`/`analyze` 和相同导出映射做最小复现：原始 CPU 只覆盖 `[0,2)`，聚合成 `[0,10)` 的 bin，其 coverage=2；选择 `[0,1)` 后，导出样本变成 time=0、end=1、coverage=2。精确 analytics 的 coverage=1，但读取导出样本重新计算会得到 2。这是可复现的纯数据问题，尚未通过 GUI 点击执行导出。

影响：同一个导出 JSON 的 analytics 和 metrics 元数据可能互相矛盾。对部分缺失 bin 简单按裁剪比例缩小 coverage 也不正确，因为选区中的覆盖分布和极值未知。

建议：从选区对应原始记录重新投影/聚合导出样本，保证样本与精确统计来自同一范围和快照；保持导出仍是已标注的展示数据，而非声称 raw archive。对应 T08，优先于纯 UI 拆分。

### R01 / P1：机器能力测试与普通验证入口混合

证据：`crates/tracel-agent/src/lib.rs:693`、`crates/tracel-agent/src/extended.rs:347` 及上述三个 Desktop 原生测试。根 `package.json:29` 的 `verify` 直接执行全部 Rust 测试。

影响：受限会话或普通 CI 无法提供可靠的绿灯，Agent 容易把环境失败误判成业务回归，或者为了通过测试削弱断言。

建议：把可重复的单元/存储/调度测试与交互 Windows 集成测试分成明确命令；原生组继续保留强断言、前置条件和独立报告。新增能力判断和调度单测应使用 fake reader/clock，不依赖实际窗口、播放器或注册表权限。对应 T01、T12。

### R02 / P1：便携发布脚本违反仓库发布规则

证据：`apps/desktop/scripts/package-portable.ps1:10` 用 `Copy-Item -Force` 覆盖同版本 EXE；`:22` 无条件 `Compress-Archive -Force`。根 `package.json:21` 的 `build:desktop:portable` 直接调用它。

影响：执行这个命令会默认生成 ZIP，并允许覆盖已有版本目录中的 EXE。两点都与 AGENTS.md 的“默认 EXE only、保留以前版本 EXE”冲突。`docs/development.md` 也仍把 portable 命令写成 ZIP 流程。

建议：默认只保存版本化 EXE，已有发布目标拒绝覆盖；ZIP 改成显式选项或独立命令；增加只读的 Desktop 版本一致性检查。不要将官网已发布版本 `0.2.14` 自动改为未发布的 `0.2.20`。对应 T02。

### R03 / P1：历史实时轮询没有使用已有增量能力

证据：`apps/desktop/src/useRecordedTimeline.ts:49` 始终传 `afterId: 0`；`:169` 逐块查询，`:204` 对当前范围每两秒刷新；`history.worker.ts:19` 每次调用全量 `recordedCapture`。代码搜索显示 `createRecordedCaptureBuilder` 和 `retainIntervals` 当前只被测试使用，没有生产调用者。

影响：当前块轮询重复传输和转换已有数字记录；每两秒的刷新并没有得到文档描述的增量收益。冷月视图按小时串行查询，30 个普通日可涉及约 720 个块；这解释了扩展成本，但本次没有测量真实月视图耗时。

建议：先抽出并测试加载协调器，再在同一查询范围内维护数字 cursor，继续独立刷新完整区间集合，并让 Worker 保存原始块状态。注意 `postMessage` 的 structured clone 会破坏对象引用复用，不能只把全量 converter 名称换成 incremental builder。对应 T05、T06。

### R04 / P1：Worker 故障后的请求生命周期不完整

证据：`useRecordedTimeline.ts:92` 的 `onerror` 只拒绝当时的 waiting 请求；Worker 没有失效/重建状态；`:104` 发布后没有请求超时，也没有 `messageerror` 处理。现有 Desktop 测试覆盖投影和导出，未直接执行该 hook 的 Worker 调度路径。

影响：如果 Worker 已经永久停止，后续请求仍可能发往旧对象且无法完成，导致加载悬挂。这是从控制流推导的可靠性风险，本次未在真实 WebView 中注入故障复现。

建议：使用可测试的 Worker client，统一终结请求、释放计时器、处理 fatal error、卸载和重建；用 fake Worker 验证故障后下一次请求确实结束。旧请求结果不得覆盖新范围。对应 T05。

### R05 / P1：当前架构说明夹杂了过期实现描述

证据：`docs/architecture.md:3` 描述跨日小时块/Worker，而 `:27` 保留旧增量实现说明，`:87` 又称跨日 LOD 尚未实现；`docs/data-model.md:59`、`docs/collectors.md` 的 Future boundaries 及 Desktop README 也残留“单日/增量已经接入/跨日 deferred”表述。

影响：普通 Agent 读完文档后可能重复实现已有功能，或者错误地以为生产轮询已经增量化。历史 handoff 也需要清楚区分于现状。

建议：为当前行为建立简短、唯一的阅读入口；旧实现说明标记历史版本，逐项明确“已实现/有工具但未接入/未来”。保留 CODEX_CONTEXT.md 的历史内容和用户正在进行的自启动改动。对应 T03。

### R06 / P2：每日概览的全库边界查询值得优先做小优化

证据：`crates/tracel-storage/src/history.rs:39` 使用 `SELECT MIN(captured_at_ms),MAX(captured_at_ms) FROM system_samples`；数字表已有 `captured_at_ms` 索引。概览在可见页面每 30 秒刷新。

本次在 Node 内置 SQLite 中对同形表和索引运行 `EXPLAIN QUERY PLAN`，组合 MIN/MAX 得到 `SCAN system_samples`；独立 MIN 和 MAX 得到覆盖索引 SEARCH。该实验不是项目锁定的 rusqlite/SQLite 二进制，仍需用项目实际引擎复核。

建议：在原有只读事务里分别做 MIN/MAX（或两个索引子查询），先对实际引擎记录执行计划和合成大表计时。先别新增汇总表或迁移。对应 T07。

### R07 / P2：Explorer 和 Timeline 的职责集中，缺少交互层保护

证据：`packages/timeline/src/Explorer.tsx` 约 1,145 行，混合数据入口、范围控制、统计等待、导出、工具条和分析面板；`Timeline.tsx` 约 987 行，混合轨道、绘制、hover、缩放/拖拽、resize 与 DOM。已有 62 项 TS 测试主要验证纯函数、模型和源码边界。

影响：单个 UI 需求可能影响统计/导出或指针坐标，单元测试通过仍不能证明缩放、选择、滚动与两种 host 表现一致。

建议：先提取纯导出 payload 和轨道布局，再按现有职责提取组件/绘制模块，保持 props、DOM class 和数据语义。补少量覆盖关键用户路径的集成测试或可重复手工验收。对应 T08、T09、T12、后续 O04。

### R08 / P2：可见轨道裁剪没有约束 Canvas backing store 大小

证据：`Timeline.tsx:302` 用全部 `totalHeight * dpr` 分配 bitmap，`:308` 清空整幅 Canvas；后面只跳过视口外轨道绘制。背景和 hover 仍有多次数组 filter/find。

影响：展开大量应用/GPU 引擎并使用高 DPI 时，bitmap 内存仍随所有轨道高度增长。单个 RGBA bitmap 的估算为 `width × totalHeight × dpr² × 4` 字节；不是本次实测内存。已有 metric index、帧合并和视口裁剪应保留。

建议：先建立应用/区间索引、测量基线；只有证实 bitmap 是瓶颈后，才实施视口 Canvas 或分块 Canvas，单独验收全套坐标映射。对应 T09、后续 O01。

### R09 / P2：跨语言契约靠人工同步，错误文本参与业务判断

证据：TS 原生 DTO 集中在 `packages/timeline/src/desktop/platformTypes.ts`，Rust 对应 DTO 分散于 core/agent/storage/Desktop；`useRecordedTimeline.ts:52` 用英文错误文本正则判断是否递归拆块。

影响：JSON 命名、nullable/optional 和错误措辞变更可能只在运行时暴露；开发者对 UI 类型的改动会影响原生适配。当前没有发现已确认的 DTO 字段不匹配。

建议：先为真实 Rust 序列化与 TS 读入建立少量契约 fixture；再仅对历史查询引入带 code 的错误 DTO，并暂兼容旧字符串。无需立即上 codegen、拆新 package 或迁移全部命令。对应 T11。

### R10 / P2：原生生命周期与存储故障策略耦合

证据：`apps/desktop/src-tauri/src/telemetry.rs:65` 同时处理数据库打开、设置读取、ring 恢复和启动线程；`:167` 同步 append，`:221` 在共享锁内保存设置。首次打开失败后 `store` 保持 None；append 失败的观测只留在有界 ring，不补写。文档已说明这一限制。

影响：难以用不依赖 Windows 的测试覆盖调度与故障恢复，未来做后台采集或重试容易破坏 revision、采样连续性与单 writer 约束。

建议：先把配置存取和调度状态转移做小范围提取，保持当前生命周期与失败语义。持久补写/独立后台进程应单独设计，不应作为普通拆文件任务顺带实现。对应 T10、后续 O03。

### R11 / P2：缺少仓库级持续验收入口和体积预算

证据：`git ls-files '.github/*'` 未发现受版本控制的 GitHub workflow；现有 import 边界检查主要扫描共享 desktop 子目录；Desktop 主 chunk 已触发 Vite 体积提示。`apps/web/src/components/radar/map/FlatMap.tsx` 约 1,030 行，GeoJSON 生成、图层、地图生命周期和交互集中，数据刷新中重复调用 `cityGroups`。

建议：补完整方向的依赖边界检查，建立 Windows CI 和原生 smoke 的独立入口；在有测量数据后再做页面延迟加载和 Radar 模块拆分。不能只提高 Vite 告警阈值。对应 T04、T12、后续 O02。

## 当前工作区保护

开始审查时已有 17 个 tracked 文件改动和两个未跟踪源文件 `apps/desktop/src-tauri/src/autostart.rs`、`instance.rs`，主要涉及自启动、版本和共享 Settings。这些都视为用户工作；本次未修改它们。

本次持久交付仅新增本文与执行计划。执行计划中的任务均尚未开始，未来 Agent 必须重新读取 git status 和文件现状，不得把本次基线当成允许回退工作区的快照。
