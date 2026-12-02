# UI Aesthetic Guidelines (Desktop & Shared Timeline)

核心原则：**可读性第一**——结合现代 JetBrains 的克制无多余描边（控件靠色差而非框线区分）与现代 macOS 的通透浮层材质、统一排版与微妙反馈。

主样式真源位于 `packages/timeline/src/desktop/styles.css`（Desktop 与 Web `/timeline` 共享），Quota 样式在 `packages/quota/src/quota.css` 与 `apps/desktop/src/quota.css` 继承同一套 Token。

## 1. 边框取舍：保留结构分割，去掉多余控件框线
- **必要的结构分隔线必须保留**：侧边导航栏、顶部工具栏、Overview 总览条、Timeline 主视图与右侧 Inspector、底部 4 列汇总条之间，保留克制的 `1px solid var(--border-hairline)`（`rgba(255, 255, 255, 0.07)`）和微弱明暗层差，确保高信息密度界面分区清晰，不为了“切岛”人为增加圆角黑缝。
- **控件与已有色差的卡片不画多余边框**：
  - 按钮、图标按钮、分段控件、下拉触发器、日期选择、开关、导航项均不加静息边框，靠纯透明度色阶（`--fill-subtle` → `--fill-hover` → `--fill-active`）表达交互态；
  - 设置卡片、数据源卡片已通过 `--surface`（`#161619`）与页面底色 `--bg-frame`（`#111114`）形成清晰色差，不再额外描外框。
- **仅在需要强边界识别的控件上加细边**：浮层/菜单/Tooltip/弹窗（覆盖在同色内容上，需要 `1px` 微描边 + 阴影分层）与文本输入框（明确可输入边界）。

## 2. 统一 Token 与尺寸韵律
- **表面层级**：`--bg-frame: #111114`（页面底）、`--surface-subtle: #131316`（侧边栏/总览/状态栏）、`--surface: #161619`（主工作区、卡片、Canvas 底色）、`--surface-elevated: #1c1c20`（分组表头/横幅）、`--surface-overlay: rgba(28, 28, 32, 0.9)`（毛玻璃浮层）。
- **交互填充**：统一使用 `--fill-subtle` / `--fill-hover` / `--fill-active` / `--fill-selected`，禁止散落硬编码灰阶，确保任意 `--primary` 强调色下反馈一致。
- **统一尺寸与同心圆角**：工具栏控件统一高度 `--control-height: 28px`，导航项 `34px`（激活态用左侧 `2.5px` 强调色竖条 + 浅底填充）；圆角统一 `--radius-card: 10px`、`--radius-overlay: 10px`、`--radius-control: 6px`、`--radius-item: 5px`。

## 3. 排版、材质与动效
- **字体**：正文使用 `--font-ui`（`"Segoe UI Variable Text", "Segoe UI Variable", "Inter", "Segoe UI", "Microsoft YaHei UI"`）+ `-webkit-font-smoothing: antialiased`；代码与路径使用 `--font-mono`。
- **数字对齐**：所有时间、时长、百分比、硬件指标与配额读数统一启用 `font-variant-numeric: tabular-nums`。
- **浮层材质**：Popover、Select、ContextMenu、Tooltip、弹窗与通知条统一使用半透明 `--surface-overlay` + `backdrop-filter: blur(18px) saturate(140%)` + 柔和多层阴影，与灵动岛（`apps/desktop/src/island/island.css`）保持一致的质感。
- **克制动效**：状态过渡控制在 `120ms–200ms`，始终响应 `@media (prefers-reduced-motion: reduce)`；滚动条保持极细半透明样式。

## 4. 边界约束
- 共享视觉规范仅作用于 `.desktop-ui` 与 `.quota-root` 作用域，不污染 Web 首页或 Radar 样式，不向 `packages/timeline` 或 Desktop 引入 Next.js / 宿主专有依赖。
