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
    alt: "使用蓝绿色动态背景的灵动岛",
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
  tone: "black" | "glass" | "dynamic";
  shot: Screenshot;
};

export const ISLAND_COMPACT_VARIANTS: IslandCompactVariant[] = [
  {
    id: "black",
    label: "纯黑",
    tone: "black",
    shot: SCREENSHOTS.islandBlack,
  },
  {
    id: "glass",
    label: "磨砂玻璃",
    tone: "glass",
    shot: SCREENSHOTS.islandGlass,
  },
  {
    id: "dynamic",
    label: "动态背景",
    tone: "dynamic",
    shot: SCREENSHOTS.islandDynamic,
  },
];

export type IslandPanelShot = {
  id: string;
  label: string;
  hint: string;
  shot: Screenshot;
};

export const ISLAND_LEFT_PANELS: IslandPanelShot[] = [
  {
    id: "music-glass",
    label: "音乐 · 磨砂玻璃",
    hint: "播放控制与同步歌词",
    shot: SCREENSHOTS.islandMusicGlass,
  },
  {
    id: "music-dark",
    label: "音乐 · 深色",
    hint: "深色播放器与歌词",
    shot: SCREENSHOTS.islandMusicDark,
  },
];

export const ISLAND_RIGHT_PANELS: IslandPanelShot[] = [
  {
    id: "quota",
    label: "AI 额度",
    hint: "多款 AI 工具余量环",
    shot: SCREENSHOTS.islandQuota,
  },
  {
    id: "status",
    label: "系统资源",
    hint: "CPU / 显卡 / 内存与进程排行",
    shot: SCREENSHOTS.islandStatus,
  },
];

export const TRUST_PILLARS = [
  {
    title: "数据只存本机",
    detail: "保存在本地 SQLite，不上传云端。",
  },
  {
    title: "采集默认关闭",
    detail: "每一项数据源都由你手动开启。",
  },
  {
    title: "9 MB 单文件",
    detail: "解压即用，关掉软件就停止采集。",
  },
];

export type CoreModule = {
  id: "quota" | "world" | "calendar";
  title: string;
  description: string;
  points: string[];
  demoHref?: string;
  demoLabel?: string;
  shot: Screenshot;
};

export const CORE_MODULES: CoreModule[] = [
  {
    id: "quota",
    title: "AI 额度",
    demoHref: "/quota",
    demoLabel: "在线试用演示",
    description:
      "自动识别本机的 Codex、Cursor、Antigravity 等工具，在一个时间轴里看余量曲线、下次自动重置时间和重置卡到期日。",
    points: ["自动检测本机工具", "历史余量曲线", "重置与到期标记"],
    shot: SCREENSHOTS.quota,
  },
  {
    id: "world",
    title: "世界时间",
    demoHref: "/timezone",
    demoLabel: "在线试用演示",
    description:
      "把多个城市的小时刻度上下对齐，拖动底部的昼夜地图，快速找出大家都在上班的时段。",
    points: ["多城市刻度对齐", "可拖动昼夜地图", "渐变晨昏分界线"],
    shot: SCREENSHOTS.worldTime,
  },
  {
    id: "calendar",
    title: "日历",
    description:
      "按日、按周或并排看多天日程，支持跨时区和重复日程，可离线使用也可同步 Google Calendar。录屏或投屏时，能一键把标题遮成星号。",
    points: ["离线可用 · 同步 Google", "1–16 天自由视图", "录屏隐私星号遮罩"],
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
    title: "文件占用",
    description: "文件删不掉？查出哪个进程正在占用它。",
  },
  {
    id: "update",
    title: "Windows 更新",
    description: "查看更新策略，在受支持的系统上手动关闭或恢复自动更新。",
  },
  {
    id: "audio",
    title: "音频检测",
    description: "看哪些应用正在发声、走哪个输出设备，以及实时电平。",
  },
  {
    id: "awake",
    title: "防止自动休眠",
    description: "跑长任务或远程控制时，让电脑保持唤醒。",
  },
  {
    id: "dev",
    title: "开发环境检测",
    description: "列出本机已安装的开发工具、版本号和安装路径。",
  },
];
