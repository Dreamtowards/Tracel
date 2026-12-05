# Tracel 重构执行计划

状态：待执行。制定于 2026-10-20，依据 [实际审查与验证结果](project-review-2026-10-20.md)。本计划面向能够修改 TS/React/Rust、但不应自行重新设计系统的普通 Agent。

## 执行原则

目标是让现有实现更可靠、更容易局部修改，并减少历史查询重复工作。保留现有产品、界面和统计语义，按任务逐项交付。

每次会话只执行一个任务 ID；标有多个子步骤的任务可以分会话继续，必须先提交/交付能运行的中间状态。默认一个任务一个可审查 diff；用户没有要求时，不自动提交、推送、发版或部署。任务卡中的文件是预期修改范围，允许修改直接消费者和相关测试；如果需要修改另一个业务子系统、数据库 schema 或公共 API，先记录原因并拆成新任务，避免扩大当前任务。

开始前：

1. 读取根 AGENTS.md、本文、目标代码，以及 `docs/architecture.md`、`docs/data-model.md`、`docs/collectors.md`。CODEX_CONTEXT.md 是历史迁移 handoff。
2. 保存 `git status --short` 和当前相关 diff，区分已有用户改动与本任务新改动；不执行 reset、clean 或强制覆盖。
3. 如果涉及 Web，读 `apps/web/AGENTS.md`，再读根 `node_modules/next/dist/docs/` 中与实际改动相关的指南。
4. 阅读任务依赖的验收记录；没有记录就先确认代码是否已完成，不按旧文档重复实现。

所有任务必须保持：

- Web、Radar、Desktop 均可构建；Desktop 不导入 Next、Radar、MapLibre 或 Three；共享包不导入 Tauri 或 host app。
- UTC 毫秒与 Capture 秒的转换边界明确；区间仍是 `[start,end)`；0 不等于缺失；不跨真实采样缺口补值。
- 原始数据计算统计，LOD 仅用于显示；跨块不重计时长/切换/媒体；未完成或范围不匹配的统计不能导出。
- 数字 cursor 与 state interval 刷新独立；没有新数字样本也要看到区间尾部/元数据变化。
- 真实 Desktop 缺失数据保持空白；demo 数据仅由 demo provider 提供；关闭客户端仍停止采集。
- SQLite schema、WAL/FULL、事务迁移和现有历史保留。主计划不改 schema，不做 retention/VACUUM，不启用后台服务。
- 发布默认只生成版本化 EXE；ZIP/安装器需要明确请求；保留旧 EXE。根版本、共享包版本、官网已发布版本不必等于 Desktop 版本。

验证约定：每个代码任务跑根 `npm run typecheck`、`npm test`、`npm run build`；修改 Rust 或原生边界时另跑 `npm run check:rust`、`npm run test:rust`。T01 完成之前，完整 Rust 测试可能有已知环境失败，必须记录，不能声称全通过。后续新增的分层命令用于补充诊断/CI，不能替代对完整原生验收状态的说明。纯文档任务校对路径、命令、链接即可。

## 顺序与规模

S = 通常一个聚焦会话；M = 通常两个聚焦会话。规模仅供拆任务，不是时间承诺。先做阶段 A，再按依赖进入 B/C；阶段 D 汇总验收。普通 Agent 默认串行执行。

| ID | 阶段 / 优先级 | 任务 | 依赖 | 规模 |
| --- | --- | --- | --- | --- |
| T01 | A / P1 | 分离普通 Rust 测试与 Windows 集成测试 | 无 | M |
| T02 | A / P1 | 修复默认打包、旧产物保护和版本检查 | 无 | S |
| T03 | A / P1 | 整理当前架构与文档状态 | 无 | S |
| T04 | A / P2 | 补齐依赖方向检查 | 无 | S |
| T05 | B / P1 | 提取历史加载模块，补 Worker/竞态测试 | T01、T03 | M |
| T06 | B / P1 | 接通当前块增量查询与转换 | T05 | M |
| T07 | B / P2 | 优化概览边界 SQL | T01 | S |
| T08 | B / P1 | 修复聚合选区导出并提取纯 payload | T04、T05、T06 | M |
| T09 | C / P2 | 拆 Timeline 轨道、绘制和命中查询 | T04、T08 | M |
| T10 | C / P2 | 提取原生配置与调度状态 | T01、T03 | M |
| T11 | C / P2 | 添加 TS/Rust 契约及历史错误 code | T05、T06 | M |
| T12 | D / P1 | CI、关键用户流程和最终验收记录 | T01—T11 | M |

第一轮建议只授权 T01—T08。它们直接覆盖已经观察到的问题；T09 之后的拆分可以根据前一轮收益继续执行。后面的 O01—O04 是待决策的后续项，不是本轮隐含授权。

## T01：建立可解释的测试分层

**范围**：`crates/tracel-agent/src/{lib,extended,hardware}.rs`、`apps/desktop/src-tauri/src/` 中现有测试、根 package.json、docs/development.md；可新增明确的集成测试 feature/模块和 fake 支持。

**实施**：

1. 列出现有 Rust 测试，按是否需要交互桌面、真实服务、设备、注册表写入、Restart Manager 分类。审查报告的五个失败项是起点，不是完整环境相关测试清单。
2. 优先采用显式 Cargo feature（例如 `native-integration-tests`）控制机器测试，纯测试默认运行。为各 package 正确转发 feature；用 `cargo test --workspace --features ... --no-run` 确认入口。也可使用同等清楚且显式的测试分组，不按临时失败名称永久写 skip 黑名单。
3. 保留 `test:rust` 作为完整检查，新增 `test:rust:unit` 和 `test:rust:native`。脚本与文档应说明 feature、运行环境、是否含测试专用 HKCU 写入。native 组缺少已声明能力时明确失败并说明原因。
4. 新增或完善 fake reader/clock 测试，覆盖 source 开关、warm-up、缺失服务、采样失败及资源释放；不要为了替代 native 组重复模拟 Win32 内部实现。

**验收**：unit 入口在受限会话可重复通过；native 组可单独列出并在正常 Windows 交互会话执行，保留原断言；默认采集开关、生产条件编译、持久化均未改变。完整 `test:rust` 的环境失败仍单独报告。

**禁止**：把失败测试的 expect/unwrap 简单改成 `if let Ok`，或无说明返回通过；测试不得写真实 Windows Update/Run 配置。

## T02：落实发布规则

**范围**：`apps/desktop/scripts/package-portable.ps1`、根 package.json、Desktop README、docs/development.md；新增一个只读版本检查脚本。除非另行要求，不修改版本号本身。

**实施**：

1. 保持 `build:desktop:portable` 可用，默认只复制到 `target/portable/Tracel-<version>-windows-x64/Tracel.exe`；输出最终 EXE 路径。
2. 在写入任何发布文件前检查目的 EXE 是否已存在；存在则失败，不能 `-Force` 覆盖旧版本。明确保护已有 README、ZIP 等同版本发布文件的策略。
3. ZIP 用显式 `-Zip` 或独立 npm 命令；安装器保持显式入口。更正默认 README 文案。
4. 新增只读 `check:desktop-version`，检查 Desktop package.json、package-lock 的 workspace version、src-tauri/Cargo.toml、Cargo.lock 对应 package、tauri.conf.json 五处一致。根/shared 版本和官网 release.json 不纳入相等判断。
5. 用仓库 target 下的临时 fixture 验证脚本：首次只生成 EXE、再次拒绝覆盖、显式 ZIP 才生成 ZIP、版本不一致会失败。让脚本核心可接收测试输入路径，测试不执行真正 native release build。

**验收**：五项检查均可复现；本任务不产生真实发布产物，不改旧 `target/portable` 版本目录。报告原生发布前仍需 bump 和实际 EXE 完整性核验。

## T03：建立可信的当前状态文档

**范围**：docs/architecture.md、data-model.md、collectors.md、development.md 和 Desktop README，按需新增 docs/history-loading.md。

**实施**：

1. architecture 开头保留简短依赖方向和当前运行路径；复杂历史加载说明放单独章节/文档。
2. 以当前代码核对：跨日小时块已实现；Worker 展示 LOD 已实现；持久化 rollup 未实现；当前数字查询 cursor 固定为 0；incremental builder 存在但尚未生产接入。完成 T06 后再更新后两点。
3. 消除“跨日 deferred”“生产已增量”与当前实现的矛盾。历史描述可标明旧版本，避免无限在文档顶部追加更新。
4. 区分当前代码、官网实际发布版本与历史 handoff。保留用户自启动改动，保留 CODEX_CONTEXT.md 历史内容，不擅自提升官网 release.json。

**验收**：新 Agent 能从一个入口找到数据流、时间/缺失语义、测试入口、未实现项；代码和文档逐项对照。该任务不改业务代码。

## T04：补齐边界检查

**范围**：packages/timeline/tests、apps/desktop/tests；必要时新增可共享的小型源码 import 检查 helper。

**实施**：在现有边界测试上扩展至整个 shared src，覆盖静态 import、re-export 与 literal dynamic import；再检查 Desktop 不依赖 Next、Radar、MapLibre、Three，Web 不依赖 Tauri/native host。需要识别语法时使用已安装 TypeScript API，不新增大型 lint 工具。区分 type-only DTO 导入与原生运行时导入；共享 DTO 仍然允许使用。

**验收**：给检查 helper 构造违规代码字符串，确认每个方向能被识别；真实仓库通过；没有为了通过检查删除合法共享导出或 mock provider。

## T05：把历史加载流程变成可测试模块

**范围**：apps/desktop/src/useRecordedTimeline.ts、history.worker.ts；新增 `src/history/` 下的 tiles、readChunk、workerClient、types 等小模块及对应 tests。保持 hook 返回值和共享 `HistoryControls` 不变。

**实施**：

1. 先原样提取 `historyTiles`、递归拆块读取和 Worker 消息类型；使用 `import type`，不把 Tauri 调用带进纯模块。优先保留行为，不同时优化并发。
2. 为读取模块注入 query 函数，为 Worker client 注入 factory/clock。只让 hook 管 React 生命周期、范围和 UI 状态。
3. 每个请求必然 resolve/reject：处理正常消息、业务错误、fatal error、messageerror、postMessage 抛错、超时和 dispose；清除 pending map 与定时器。fatal 后旧 Worker 失效，可在下一次请求重建；禁止无限自动重建循环。
4. 提取或明确 generation 规则；切换范围、选择、离开页面后，旧响应不得发布。继续保留最后完整画面，直到新范围的完整快照就绪；不得回退已修复的闪烁问题。
5. 测试：半开小时边界、跨午夜、23/25 小时日、空块、超预算递归、普通错误不拆块、旧响应后到、Worker 崩溃后下一次请求、卸载和超时清理。DST 测试用独立子进程固定 TZ，不依赖开发机器时区。

**验收**：上述异步路径由 fake query/Worker/clock 可控验证；真实 Worker 构建与 Desktop/browser preview 保持可用；不改变时间转换、统计计算或 SQL。

**停止条件**：如果需要改共享 HistoryControls 或重写 capture model，先交付已完成的提取和问题说明，不继续扩大范围。

## T06：接通增量历史路径

**范围**：T05 的 history 模块、history.worker.ts、recordedTimeline.ts、archiveSnapshot.ts 及 Desktop tests；仅在已验证必要时小改 storage cursor 组合逻辑。分两次会话：先原始块合并，再增量投影。

**实施**：

1. 对相同查询覆盖范围保存 `nextCursor`；首次 cursor=0，后续传已接收 cursor。范围改变不能盲目复用 cursor，必须确认原始数据覆盖。保留 SQL 现有前后 6 秒支持数据和 50,000 响应 guard。
2. 增量数字按 row ID 去重、保持排序和已存对象引用；每次响应独立替换/复用 state intervals，即使 observations 为空。递归拆块后的 cursor 应为实际已接收 ID 的最大值，不能简单用最后一个时间子块的 cursor；覆盖乱序时间测试。
3. Worker 持有有界的原始块状态，并在同一个查询块内调用 `createRecordedCaptureBuilder`；structured clone 后的旧行不能每轮替换成新对象。用 `retainIntervals` 复用相同区间快照。
4. 追加数据用增量路径；GPU 身份/名称/引擎变化、乱序或重复时间、选项变化、范围改变等走现有完整 fallback。不同 block/range 不能共享一个不分键的 builder。缓存淘汰时同时释放 raw rows、builder 和 pending 引用；Worker 重建后重新全量初始化。
5. 当前块继续刷新；关闭的历史块继续缓存；选择统计仍从完整原始数据计算。只接通增量，不在同一次改动引入并行查询池、持久化 rollup 或额外缓存层。

**验收**：至少覆盖追加、空轮询但尾部变化、重复 ID、时间回退、跨块/跨午夜、GPU 改名及隐藏选项、拆块返回乱序 ID。每种情况与全量 converter 的 Capture/analytics 等价；fake query 能证明后续请求使用 cursor。记录无新数据/只追加一条时传输行数和 converter 路径，与 T05 基线比较；性能数据不代替等价性断言。

**停止条件**：原始块合并尚未等价就不切换生产路径；fallback 保留，不能通过丢弃区间、截断样本或修改 null/zero 语义获得速度。

## T07：避免概览边界全表扫描

**范围**：crates/tracel-storage/src/history.rs、相关 storage tests；可新增 ignored benchmark/example，不改 migration。

**实施**：

1. 用项目锁定的 rusqlite/SQLite 在临时数据库运行 EXPLAIN，确认组合 MIN/MAX 的实际计划。
2. 如果确认扫描，改为在同一只读事务中分别查询 MIN 和 MAX，或使用等效索引子查询。保留 overview 入参验证和 foreground/AFK 裁剪逻辑。
3. 使用 30/180 天、两秒 cadence 的合成数字记录，比较执行计划与耗时；基准为可单独执行的脚本/测试，不把精确毫秒阈值写进普通 CI。

**验收**：空库、单条、时间回退插入、多日 overview、采样只有系统数据/只有前台的语义保持；边界读没有引入全表扫描；native/Rust 检查通过。不自动加索引或汇总表。

## T08：修复聚合选区导出并分离 payload 构造

**范围**：packages/timeline/src/Explorer.tsx、history.ts；新增 `src/explorer/exportRange.ts`；Desktop history coordinator/worker 与对应 tests。允许给 HistoryControls 新增可选导出数据准备回调，保持普通 Web/demo 消费方式和 native save 接口兼容。

**实施**：

1. 提取纯 payload 构造函数和 export readiness 判断；旧 `RangeExport` 类型仍可从原入口导入。先用审查报告 R00 的 fixture 建立失败回归测试。
2. 为 Desktop 聚合选区导出准备匹配点击范围的原始块，并在该范围内重新进行 exact analysis 和 display compact。可复用 T06 已持有且覆盖范围完整的原始块，否则按需查询；不从已聚合 bin 猜测选区覆盖分布。
3. 通过纯 DTO 的可选 `prepareExport(range)` 回调把匹配 Capture/analysis 交给共享 Explorer；原生访问留在 host。锁定点击时的 range，准备期间禁用重复提交，取消/失败不写文件；旧请求或 Worker 重启不能混入另一范围的数据。
4. 所有被导出的 metric support 已按点击范围生成，coverage 不超过 support 时长，极值和均值来自范围内原始记录。禁止仅按新旧 span 比例缩小 coverage，禁止扩大导出时间范围或默默删除跨边界 bin。
5. 测试精确/LOD、选区落在缺口内、非均匀数据、部分 bin 选择、pending/范围不匹配、0 与缺失、分类、单位、取消/写失败。analytics 必须对应原始数据；展示样本继续保留 aggregate 标识。

**验收**：R00 最小例子导出的 CPU coverage 与 exact analytics 均为 1；缺口选择不产生观测；完整 bin/精确数据导出保持兼容；demo、受控 Desktop 和五页导航可用。除新增可选回调外，公共 props/slot/DOM class 保持。Explorer JSX 拆分留给 O04。

## T09：按职责拆 Timeline，先做低风险索引

**范围**：packages/timeline/src/Timeline.tsx；新增 `src/timeline/` 的 tracks、drawing、hitTest 等模块；相关 tests。

**实施**：

1. 原样提取轨道构建/布局函数，包括来源隐藏、group collapse、GPU engine 展开与高度覆盖。为这些分支补行为测试。
2. 为不可变 Capture 建立按 app ID 的 Map、background 分组及有序区间查询，替换绘制和 hover 中重复 filter/find。区间查询必须保留长区间重叠、同时间记录和真实缺口；不要套用只能处理不重叠区间的简单二分。
3. 原样提取绘制函数和 hit-test 坐标计算，Timeline 保留 DOM refs、pointer capture、frameQueue 和 React 生命周期。不要同时改变 Canvas 大小策略。

**验收**：同一 fixture 在拆分前后轨道序列/位置、命中结果和统计一致；人工或集成验证滚轮缩放、Shift pan、拖选末端、hover、轨道/label resize、滚动及高 DPI/界面缩放。现有 metric index 与 selection overlay 保留。

## T10：提取原生配置与采集调度

**范围**：apps/desktop/src-tauri/src/telemetry.rs，新增 settings/worker 小模块；只有必要时改 main.rs 的内部调用，Tauri command 名称/DTO 不变。

**实施**：

1. 先提取 collection.json 读取/保存和坏配置回退，保持保存成功才启用；用临时目录测试不可写、坏 JSON、旧字段默认值与保存失败。
2. 再提取采集循环的状态转移或明确的小 worker 结构，让 revision、stop、采样后接收条件能用 fake reader/clock 测试。Win32/COM/电源状态仍由原线程持有，SQLite 仍单 writer。
3. 明确共享锁边界；原生读取和 SQLite append 不在配置状态锁内。若进一步移动配置磁盘写出锁，必须保留独立 mutation 串行与保存/应用顺序；本任务优先保持原有锁语义。
4. 验证配置变更时丢弃过期样本、disable 后空闲、长间隔重置、stop 幂等、退出释放 sleep prevention；保留当前写失败只提示、不补写的行为。

**验收**：不改变采样周期、source 默认值、错误可见性、ring 上限和退出时机；fake 测试覆盖调度状态，原生组保留实际能力验收。不顺带实现后台 agent、数据库重试或新的 IPC 框架。

## T11：固定跨语言契约与历史错误类型

**范围**：platformTypes.ts、Desktop native/history adapter、tracel-core/storage 的 DTO 测试、相关 IPC command；新增少量 `tests/fixtures/contracts/` JSON。

**实施**：

1. Rust 从已存在真实 struct 序列化代表 fixture，与版本控制的 golden JSON 比较；TS 读取同一 fixture 验证必需字段、optional/null、单位与 Capture 转换。不要两端分别手写一份“看起来匹配”的 fixture。
2. 覆盖 SystemObservation、ArchivePage/state intervals、CollectionStatus 等实际穿过 IPC 的关键边界；含 Unicode、null、0、GPU engine、空区间和字段命名。使用合成信息，不采集真实个人数据。
3. 仅为 timeline 查询定义带稳定 code 的错误，如 response budget/invalid range/storage unavailable；前端根据 code 拆块。迁移期间兼容已有字符串错误，保留用户可读 message；完整覆盖非预算错误不递归。
4. 文档中明确 core 的泛型 MetricSample 与实用 SystemObservation 是语义兼容的不同结构。暂不添加 codegen，不移动所有 DTO 到新 package。

**验收**：修改 Rust serde 名称或 TS 解释会导致契约测试失败；预算错误不依赖英文措辞；正常 payload 与旧消费者兼容。更广泛的 IPC 错误统一另立任务。

## T12：建立持续验收并记录最终结果

**范围**：`.github/workflows/`、根验证 scripts、少量 UI smoke 工具/fixture、docs/development.md、验收记录。不在本任务继续拆业务代码。

**实施**：

1. CI 运行干净 npm install、typecheck、62 项以上 TS 测试、Web/Desktop 前端 build、Rust check/unit。Windows 工具链与 Node 版本按已验证环境配置；native 集成组单独提供适合交互 Windows 主机的入口与报告，不能声称托管 CI 等价于真实桌面。
2. 增加少量高价值 UI 验收：`/`、`/radar`、`/timeline` 静态路由；demo 切换五页和禁用原生操作；缩放/选择/清除/导出；注入 history adapter 的旧响应/错误/恢复。先复用项目已有测试能力；需要浏览器 runner 时再引入一个明确工具，避免重复搭建多套框架。
3. 真实 Desktop 手工验证：启动/恢复窗口、当前/历史/跨日浏览、选择统计与导出、source 开关、采样暂停和恢复、音频诊断、退出。含 DST、高 DPI 的专项结果；不可用环境明确标记“未执行”，附替代测试说明。
4. 记录体积与热路径基线：current-hour 空刷新和追加行数、30 天冷/热查询次数、Worker pending/cache 上界、关键交互耗时、主 JS 和 gzip。性能阈值来自实际测量；不使用任意机器绝对毫秒阈值。

**验收**：干净 checkout 可按文档复现自动检查；每项原生/视觉验证有通过、失败或未执行状态；没有发布、上传用户历史或覆盖旧 EXE；输出最终 diff 范围和剩余问题。

## 条件满足后再安排的任务

| ID | 进入条件 | 限定交付 | 必须保留 |
| --- | --- | --- | --- |
| O01：视口 Canvas | T09/T12 测出 bitmap 高度/清空是瓶颈 | 单独实现视口或分块 Canvas，测试坐标与滚动边界 | 指针命中、selection overlay、label 对齐、DPI/zoom、无障碍路径 |
| O02：页面体积与 Radar | 有冷启动或 bundle 分析数据 | Desktop 次级页面按需加载；Radar 先拆 GeoJSON 纯函数、复用单次 refresh 的 cityGroups，再拆图层生命周期 | 五页能力、React StrictMode 清理、地图离线 fallback、Web 静态导出；涉及 Next 先读安装版指南 |
| O03：存储恢复/独立 agent | 用户明确要求更强采集可靠性或关闭 UI 后继续采集 | 先写设计决策：有限重试/丢弃策略、已提交识别、重开 DB、单 writer/进程监督，再单独实施 | 不重复写、不能重试失败批次后跨真实断点拼接区间；保持可见丢失计数和有限内存；不能伪称 Session 0 服务解决交互采集 |
| O04：Explorer 展示拆分 | T08 导出修复已验收 | 将分析面板与 toolbar 连续 JSX 块逐个提取成 props 驱动的组件，每次提取后验证 | view/selection/follow 仍由协调层统一拥有；保留 DOM class、slot、五页导航；不添加镜像状态 effect 或全局 store |

自动 retention、数据库备份/导出管理、per-process metrics、HWND 生命周期、URL/UI Automation 等属于新产品能力，需另行定义范围；不放进“顺手重构”。不新增任务编排框架或通用 repository/service factory 层。

## 可直接交给普通 Agent 的提示词

将下面的 `Txx` 替换成上表一个任务；保留其余限制。

```text
请执行 docs/refactoring-plan.md 的 Txx，只做这一项。

先读 AGENTS.md、计划、审查报告和该任务涉及的当前代码，检查 git status/diff。
保护现有用户改动；文档基线可能已过时，以当前代码和前置任务验收记录为准。
用一句话说明本次目标，列出预计修改文件，然后直接实施，不只给建议。

按任务卡分步做；不要同时改变数据语义、公共 API、数据库 schema、发布版本或另一个子系统。
先完成最小可运行步骤，再继续；若任务过大，在能构建的状态记录剩余子步骤。
运行卡片要求和根 AGENTS.md 的检查，环境失败必须给出真实错误与未验证项。
不要用删除断言、填补缺失值、跳过未知失败来制造全绿。

结束时报告：完成目标、文件与关键行为、验证结果、剩余风险、推荐下一任务。
在验收记录追加状态；未验收不要标完成。不要自动提交、推送、构建发布 EXE 或部署。
```

## 每个任务的验收记录模板

建议在本文件末尾按完成顺序追加，或集中于 `docs/refactoring-progress.md`，保持单一记录位置。

```markdown
### Txx / 日期 / 状态：完成、部分完成或阻塞

- 起点提交与已有工作区改动：
- 本次目标与实际修改文件：
- 保持不变的公共契约与数据语义：
- 测试命令、结果、环境前置条件：
- 行为/性能对比（如适用）：
- 未完成项与剩余风险：
- 下一任务及其前置条件是否满足：
```
