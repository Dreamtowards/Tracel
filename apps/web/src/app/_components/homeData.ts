export type Screenshot = {
  name: string;
  width: number;
  height: number;
  alt: string;
};

export const GITHUB_URL = "https://github.com/Dreamtowards/Tracel";
export const RELEASES_URL = `${GITHUB_URL}/releases`;
export const WEBVIEW2_URL = "https://developer.microsoft.com/en-us/microsoft-edge/webview2/";

export const SCREENSHOTS = {
  activity: {
    name: "activity-timeline",
    width: 2694,
    height: 1897,
    alt: "Activity 时间轴，显示前台应用、系统性能、音频轨道和右侧的范围统计",
  },
  islandBlack: {
    name: "island-black",
    width: 1236,
    height: 113,
    alt: "使用纯黑背景的灵动岛，收起时显示音乐、系统指标和 AI 额度",
  },
  islandGlass: {
    name: "island-glass",
    width: 1128,
    height: 108,
    alt: "磨砂玻璃灵动岛，收起时显示音乐、系统指标和 AI 额度",
  },
  islandDynamic: {
    name: "island-dynamic",
    width: 1108,
    height: 101,
    alt: "使用蓝绿色动态极光背景的灵动岛",
  },
  islandMusicGlass: {
    name: "island-music-glass",
    width: 984,
    height: 429,
    alt: "磨砂玻璃音乐面板，左侧是播放控制，右侧是同步歌词",
  },
  islandMusicDark: {
    name: "island-music-dark",
    width: 982,
    height: 428,
    alt: "深色音乐面板，显示专辑封面、播放进度和同步歌词",
  },
  islandQuota: {
    name: "island-quota",
    width: 1055,
    height: 378,
    alt: "灵动岛的 AI 额度面板，显示 ChatGPT、Cursor、Antigravity 和 Claude 的额度环",
  },
  islandStatus: {
    name: "island-system-status",
    width: 1060,
    height: 673,
    alt: "灵动岛的系统资源面板，显示处理器、显卡、内存、磁盘、网络和资源占用排行",
  },
  worldTime: {
    name: "world-time",
    width: 2400,
    height: 1575,
    alt: "世界时间，上方对齐各城市的小时刻度，下方在昼夜地图标出城市和当地时间",
  },
  quota: {
    name: "quota-timeline",
    width: 2657,
    height: 1368,
    alt: "AI 额度时间轴，显示余量曲线、自动重置和重置卡到期标记",
  },
  calendar: {
    name: "calendar-display-settings",
    width: 3840,
    height: 2100,
    alt: "日历的多日视图和显示设置，录屏隐私已用星号遮盖日程标题",
  },
} satisfies Record<string, Screenshot>;

export type IslandCompactVariant = {
  id: string;
  label: string;
  caption: string;
  tone: "black" | "glass" | "dynamic";
  shot: Screenshot;
};

export const ISLAND_COMPACT_VARIANTS: IslandCompactVariant[] = [
  {
    id: "black",
    label: "纯黑",
    caption: "深邃高对比胶囊，几乎隐入屏幕顶栏，音乐频谱与资源环一目了然。",
    tone: "black",
    shot: SCREENSHOTS.islandBlack,
  },
  {
    id: "glass",
    label: "磨砂玻璃",
    caption: "原生 Windows Composition 裁切磨砂材质，通透贴合桌面壁纸。",
    tone: "glass",
    shot: SCREENSHOTS.islandGlass,
  },
  {
    id: "dynamic",
    label: "动态极光",
    caption: "流光动态渐变背景，兼顾视觉呼吸感与克制的可读性。",
    tone: "dynamic",
    shot: SCREENSHOTS.islandDynamic,
  },
];

export type IslandExpandedPanel = {
  id: "music-glass" | "music-dark" | "quota" | "status";
  label: string;
  title: string;
  description: string;
  shot: Screenshot;
};

export const ISLAND_EXPANDED_PANELS: IslandExpandedPanel[] = [
  {
    id: "music-glass",
    label: "音乐 · 玻璃",
    title: "播放控制与实时双语歌词",
    description: "自动接管系统媒体会话，左侧切歌与调音，右侧同步滚动歌词。",
    shot: SCREENSHOTS.islandMusicGlass,
  },
  {
    id: "music-dark",
    label: "音乐 · 深色",
    title: "沉浸式暗色播放器",
    description: "不透明深色表面聚焦专辑封面与歌词排版，适配任意桌面背景。",
    shot: SCREENSHOTS.islandMusicDark,
  },
  {
    id: "quota",
    label: "AI 额度",
    title: "多工具额度环形总览",
    description: "同屏掌握 ChatGPT、Cursor、Antigravity 与 Claude 的 5 小时及周额度余量。",
    shot: SCREENSHOTS.islandQuota,
  },
  {
    id: "status",
    label: "系统资源",
    title: "实时负载与占用排行",
    description: "查看 CPU 逻辑核心、显卡显存、内存分配、磁盘网络速率及最高占用进程。",
    shot: SCREENSHOTS.islandStatus,
  },
];

export const TRUST_PILLARS = [
  {
    title: "本地 SQLite 存储",
    detail: "所有时间轴与日程数据只留在你自己的硬盘，无账号体系，不上传云端。",
  },
  {
    title: "采集默认关闭",
    detail: "每一个监控数据源都需你手动开启，退出软件即彻底停止采集。",
  },
  {
    title: "仅 9 MB · 绿色单文件",
    detail: "解压即用，不常驻多余系统服务，不往系统目录注入冗余组件。",
  },
];

export type CoreModule = {
  id: string;
  index: string;
  title: string;
  description: string;
  points: string[];
  accent: "quota" | "world" | "calendar";
  demoHref?: string;
  demoLabel?: string;
  shot: Screenshot;
};

export const CORE_MODULES: CoreModule[] = [
  {
    id: "quota",
    index: "02",
    title: "AI 额度时间轴",
    accent: "quota",
    demoHref: "/quota",
    demoLabel: "试用额度演示",
    description: "自动识别本机 AI 编程工具，在一张时间轴上追踪额度消耗节奏、自动重置时刻与重置卡到期日。",
    points: ["支持 Codex / Cursor / Antigravity / Claude", "历史余量曲线回溯", "自动重置与到期标记"],
    shot: SCREENSHOTS.quota,
  },
  {
    id: "world",
    index: "03",
    title: "世界时间与昼夜地图",
    accent: "world",
    description: "将跨国团队所在城市的小时刻度对齐排列，配合可拖动的实时昼夜地图，一眼找到共同工作时段。",
    points: ["多城市时刻度对齐", "实时太阳晨昏线", "工作时段高亮对照"],
    shot: SCREENSHOTS.worldTime,
  },
  {
    id: "calendar",
    index: "04",
    title: "本地优先日历",
    accent: "calendar",
    description: "支持按日、按周或自定义多日视图管理日程，离线可用也可双向同步 Google Calendar，并内置录屏隐私一键星号遮罩。",
    points: ["离线优先 / Google 双向同步", "跨时区与复杂重复日程", "录屏隐私一键星号遮罩"],
    shot: SCREENSHOTS.calendar,
  },
];

export type UtilityItem = {
  id: "lock" | "update" | "audio" | "awake" | "dev";
  title: string;
  description: string;
};

export const UTILITIES: UtilityItem[] = [
  {
    id: "lock",
    title: "文件占用排查",
    description: "文件删不掉或无法移动？立刻定位是哪个进程锁住了它。",
  },
  {
    id: "update",
    title: "Windows 更新策略",
    description: "查看当前自动更新策略，在受支持的系统上手动暂停或恢复更新。",
  },
  {
    id: "audio",
    title: "音频流与电平检测",
    description: "实时看清哪些应用正在发声、走哪个输出设备，以及各自的即时电平。",
  },
  {
    id: "awake",
    title: "防止自动休眠",
    description: "跑长任务、构建或远程桌面连接时，一键保持屏幕与系统唤醒。",
  },
  {
    id: "dev",
    title: "开发环境检测",
    description: "自动扫描本机已安装的语言、CLI 工具、版本号与实际安装路径。",
  },
];
