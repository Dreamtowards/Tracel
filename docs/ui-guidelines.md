# UI Aesthetic Guidelines (Desktop & Shared Timeline)

核心审美方向：**JetBrains Islands 的极简克制**（表面分层、去边框、高信息密度不杂乱）+ **现代 macOS 的材质质感与微妙反馈**。

主样式真源位于 `packages/timeline/src/desktop/styles.css`（Desktop 与 Web `/timeline` 共享），Quota 样式在 `packages/quota/src/quota.css` 与 `apps/desktop/src/quota.css` 继承同一套 Token。

## 1. 表面层级与去边框原则
- **用层级与留白替代 1px 实线**：禁止在模块之间堆叠不透明的实色边框（如 `#27272a`）。主工作区模块（导航、工具栏、总览、时间轴、Inspector、汇总条、卡片）以圆角浮岛形式落在更深一阶的底座上，彼此用 `8px` 间隙自然分隔。
- **四层表面 Token**：
  - `--bg-frame: #0e0e10`：窗口底座与无边框侧边栏背景。
  - `--surface: #161619`：主浮岛面板、卡片、Timeline / Quota Canvas 底色（Canvas 调色板须与此保持一致）。
  - `--surface-elevated: #1c1c20`：分组标题行、提示横幅、抬升区块。
  - `--surface-overlay: rgba(28, 28, 32, 0.9)`：Popover、Select、ContextMenu、Tooltip、弹窗与通知条。
- **光学微描边**：浮岛与卡片边缘使用 `--island-shadow`（`1px` 极淡内描边 `rgba(255,255,255,0.06)` + 顶部微高光 `inset 0 1px 0 rgba(255,255,255,0.045)`）；内部行分隔统一用 `--border-hairline`。

## 2. 控件与 Token 统一
- **禁止硬编码散落灰阶**：交互态一律复用透明度 Token——`--fill-subtle`（静息底色）、`--fill-hover`（悬停）、`--fill-active`（按压/分段激活）、`--fill-selected`（强调色选中），保证不同背景层和任意自定义 `--primary` 下反馈一致。
- **统一尺寸**：工具栏按钮、Select、DatePicker、Segmented Control 统一高度 `--control-height: 28px`；侧边导航项高度 `34px`，激活态使用左侧 `2.5px` 强调色竖条 + 浅底填充。
- **同心圆角韵律**：`--radius-island: 10px`（浮岛/卡片/浮层）→ `--radius-control: 6px`（按钮/输入/触发器）→ `--radius-item: 5px`（菜单项/分段项/日历格）。

## 3. 排版、材质与动效
- **字体**：正文使用 `--font-ui`（优先 `"Segoe UI Variable Text", "Segoe UI Variable", "Inter", "Segoe UI", "Microsoft YaHei UI"`）并开启 `-webkit-font-smoothing: antialiased`；代码/路径使用 `--font-mono`。
- **数字对齐**：所有时间、时长、百分比、硬件指标与配额读数必须启用 `font-variant-numeric: tabular-nums`。
- **浮层材质**：所有浮层与弹窗统一使用半透明 `--surface-overlay` + `backdrop-filter: blur(18px) saturate(140%)` + 柔和多层阴影，视觉上与桌面灵动岛（`apps/desktop/src/island/island.css`）保持同一设计语言。
- **克制动效**：状态过渡控制在 `120ms–200ms`，所有过渡与动画必须响应 `@media (prefers-reduced-motion: reduce)`；滚动条保持极细半透明静默样式。

## 4. 边界约束
- 共享视觉规范仅作用于 `.desktop-ui` 与 `.quota-root` 作用域，不污染 Web 首页或 Radar 样式，不向 `packages/timeline` 或 Desktop 引入 Next.js / 宿主专有依赖。
