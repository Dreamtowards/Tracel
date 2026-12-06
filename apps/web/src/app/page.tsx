import {
  ArrowDownToLine, ArrowRight, ArrowUpRight, AudioLines, CalendarDays,
  FileSearch, Github, Globe2, Gauge, LockKeyhole, Moon, Pill, RefreshCw, SquareActivity, Terminal,
} from "lucide-react";
import s from "./home.module.css";

const github = "https://github.com/Dreamtowards/Tracel";
const releases = `${github}/releases`;

type Screenshot = {
  name: string;
  width: number;
  height: number;
  alt: string;
};

const screenshots = {
  activity: { name: "activity-timeline", width: 2694, height: 1897, alt: "Activity 时间轴，显示前台应用、系统性能、音频轨道和右侧的范围统计" },
  islandBlack: { name: "island-black", width: 1236, height: 113, alt: "使用黑色背景的灵动岛" },
  islandGlass: { name: "island-glass", width: 1128, height: 108, alt: "磨砂玻璃灵动岛，收起时显示音乐、系统指标和 AI 额度" },
  islandDynamic: { name: "island-dynamic", width: 1108, height: 101, alt: "使用蓝绿色动态背景的灵动岛" },
  islandMusicGlass: { name: "island-music-glass", width: 984, height: 429, alt: "磨砂玻璃音乐面板，左侧是播放控制，右侧是同步歌词" },
  islandMusicDark: { name: "island-music-dark", width: 982, height: 428, alt: "深色音乐面板，显示专辑封面、播放进度和同步歌词" },
  islandQuota: { name: "island-quota", width: 1055, height: 378, alt: "灵动岛的 AI 额度面板，显示 Codex、Cursor、Antigravity 和 Claude 的额度环" },
  islandStatus: { name: "island-system-status", width: 1060, height: 673, alt: "灵动岛的系统资源面板，显示处理器、显卡、内存、磁盘、网络和资源占用排行" },
  worldTime: { name: "world-time", width: 2400, height: 1575, alt: "世界时间，上方对齐各城市的小时刻度，下方在昼夜地图标出城市和当地时间" },
  quota: { name: "quota-timeline", width: 2657, height: 1368, alt: "AI 额度时间轴，显示余量曲线、自动重置和重置卡到期标记" },
  calendar: { name: "calendar-display-settings", width: 3840, height: 2100, alt: "日历的多日视图和显示设置，录屏隐私已用星号遮盖日程标题" },
} satisfies Record<string, Screenshot>;

const utilities = [
  { icon: FileSearch, title: "文件占用", description: "文件删不掉？查出哪个进程正在使用它。" },
  { icon: RefreshCw, title: "Windows 更新", description: "查看自动更新策略，在受支持的 Windows 版本上可手动关闭或恢复自动更新。" },
  { icon: AudioLines, title: "音频检测", description: "查看哪些应用正在发声、声音走哪个输出设备，以及各自的电平。" },
  { icon: Moon, title: "防止自动休眠", description: "下载文件或跑长任务时，可临时阻止电脑因空闲而睡眠。" },
  { icon: Terminal, title: "开发环境检测", description: "查找本机已安装的 Python、Java 和 .NET，查看版本与安装位置。" },
];

function Download({ showSource = false }: { showSource?: boolean }) {
  return (
    <a className={s.downloadButton} href={releases}>
      <ArrowDownToLine size={17} aria-hidden="true" />
      <span>下载 Windows 版{showSource && "（GitHub）"}</span>
    </a>
  );
}

function ProductShot({ shot, priority = false }: { shot: Screenshot; priority?: boolean }) {
  const src = `/images/${shot.name}.webp`;
  return (
    <a className={s.shot} href={src} aria-label={`查看原图：${shot.alt}`}>
      <img
        src={src}
        width={shot.width}
        height={shot.height}
        alt={shot.alt}
        loading={priority ? undefined : "lazy"}
        fetchPriority={priority ? "high" : undefined}
      />
      <ArrowUpRight className={s.enlarge} size={16} aria-hidden="true" />
    </a>
  );
}

function CaptionedShot({ shot, label }: { shot: Screenshot; label: string }) {
  return (
    <figure className={s.captionedShot}>
      <figcaption>{label}</figcaption>
      <ProductShot shot={shot} />
    </figure>
  );
}

export default function Home() {
  return (
    <div className={s.site}>
      <a className={s.skip} href="#main">跳到主要内容</a>
      <header className={`${s.header} ${s.container}`}>
        <a className={s.brand} href="/" aria-label="Tracel 首页">
          <img src="/icon.svg" width={30} height={30} alt="" />Tracel
        </a>
        <nav aria-label="主导航">
          <a href="#features">功能</a>
          <a href="/timeline">在线演示</a>
          <a href={github} className={s.navGithub} aria-label="GitHub 仓库">
            <Github size={17} aria-hidden="true" /><span>GitHub</span>
          </a>
        </nav>
        <a className={s.navDownload} href="#download">下载<ArrowDownToLine size={14} aria-hidden="true" /></a>
      </header>

      <main id="main">
        <section className={`${s.hero} ${s.container}`} aria-labelledby="hero-title">
          <div className={s.heroContent}>
            <h1 id="hero-title">回看电脑活动，<br /><span>对照系统性能。</span></h1>
            <p className={s.intro}>用一条时间轴查看当时在用哪些应用，以及 CPU、显卡和网络的变化。Tracel 还提供 AI 额度、世界时间、日历和灵动岛。</p>
            <div className={s.actions}>
              <Download showSource />
              <a className={s.secondaryButton} href="/timeline">试用时间轴演示<ArrowRight size={16} aria-hidden="true" /></a>
            </div>
          </div>
          <figure className={s.heroFrame}>
            <figcaption>
              <span><SquareActivity size={16} aria-hidden="true" />Trace Your Activity 时间轴</span>
              <span>应用活动 · 系统性能 · 范围统计</span>
            </figcaption>
            <ProductShot shot={screenshots.activity} priority />
          </figure>
          <p className={s.localNote}><LockKeyhole size={15} aria-hidden="true" />活动记录保存在本机，采集默认关闭。</p>
        </section>

        <section id="features" className={`${s.section} ${s.container}`} aria-labelledby="features-title">
          <h2 id="features-title">桌面功能</h2>
          <div className={s.featureList}>
            <article className={`${s.feature} ${s.quota}`}>
              <header className={s.featureHeader}>
                <h3><Gauge size={22} aria-hidden="true" />AI 额度</h3>
                <a className={s.textLink} href="/quota">试用额度演示<ArrowUpRight size={15} aria-hidden="true" /></a>
                <p>自动检测本机的 AI 工具，在一个页面查看 Codex、Cursor 等工具还剩多少额度。</p>
                <ul className={s.featurePoints} aria-label="AI 额度功能">
                  <li>回看历史额度</li>
                  <li>查看下次自动重置时间</li>
                  <li>查看重置卡何时到期</li>
                </ul>
              </header>
              <ProductShot shot={screenshots.quota} />
            </article>

            <article className={`${s.feature} ${s.world}`}>
              <header className={s.featureHeader}>
                <h3><Globe2 size={22} aria-hidden="true" />世界时间</h3>
                <p>把多个城市的当地时间排在一起，找出大家都在上班的时段。</p>
                <ul className={s.featurePoints} aria-label="世界时间功能">
                  <li>多时区对照</li>
                  <li>可拖动的昼夜地图</li>
                  <li>标出城市与当地时间</li>
                  <li>可切换渐变昼夜分界线</li>
                </ul>
              </header>
              <ProductShot shot={screenshots.worldTime} />
            </article>

            <article className={`${s.feature} ${s.calendar}`}>
              <header className={s.featureHeader}>
                <h3><CalendarDays size={22} aria-hidden="true" />日历</h3>
                <p>按日、按周或并排查看多天的日程，可以离线使用，也可以同步 Google Calendar。</p>
                <ul className={s.featurePoints} aria-label="日历功能">
                  <li>重复日程</li>
                  <li>跨时区安排</li>
                </ul>
              </header>
              <ProductShot shot={screenshots.calendar} />
            </article>

            <article className={`${s.feature} ${s.island}`}>
              <header className={s.featureHeader}>
                <h3><Pill size={22} aria-hidden="true" />灵动岛</h3>
                <p>收起时在屏幕顶部显示正在播放的音乐、系统负载和 AI 额度。展开后可控制播放、看歌词和资源明细，也能开启专注计时。</p>
              </header>
              <div className={s.islandGallery}>
                <section aria-labelledby="island-compact-title">
                  <h4 id="island-compact-title">收起时</h4>
                  <div className={s.islandShots}>
                    <CaptionedShot shot={screenshots.islandBlack} label="黑色" />
                    <CaptionedShot shot={screenshots.islandGlass} label="磨砂玻璃" />
                    <CaptionedShot shot={screenshots.islandDynamic} label="动态背景" />
                  </div>
                </section>
                <section aria-labelledby="island-expanded-title">
                  <h4 id="island-expanded-title">展开后</h4>
                  <div className={s.islandPanels}>
                    <CaptionedShot shot={screenshots.islandMusicGlass} label="音乐 · 磨砂玻璃" />
                    <CaptionedShot shot={screenshots.islandMusicDark} label="音乐 · 深色" />
                    <CaptionedShot shot={screenshots.islandQuota} label="AI 额度" />
                    <CaptionedShot shot={screenshots.islandStatus} label="系统资源" />
                  </div>
                </section>
              </div>
            </article>
          </div>
        </section>

        <section className={`${s.section} ${s.container}`} aria-labelledby="utilities-title">
          <h2 id="utilities-title">Windows 实用工具</h2>
          <ul className={s.utilities}>
            {utilities.map(({ icon: Icon, title, description }) => (
              <li key={title}>
                <Icon size={19} aria-hidden="true" />
                <div><h3>{title}</h3><p>{description}</p></div>
              </li>
            ))}
          </ul>
        </section>

        <section id="download" className={`${s.download} ${s.container}`} aria-labelledby="download-title">
          <div>
            <h2 id="download-title">下载 Tracel</h2>
            <p>Windows x64 · 下载 ZIP，解压后双击 Tracel.exe。</p>
            <p className={s.requirement}>需要 Microsoft Edge WebView2 Runtime。<a href="https://developer.microsoft.com/en-us/microsoft-edge/webview2/">获取 WebView2</a></p>
          </div>
          <Download />
        </section>
      </main>

      <footer className={`${s.footer} ${s.container}`}>
        <a className={s.brand} href="/" aria-label="Tracel 首页">
          <img src="/icon.svg" width={24} height={24} alt="" />Tracel
        </a>
        <nav aria-label="页脚导航">
          <a href={github}><Github size={15} aria-hidden="true" />GitHub</a>
          <a href="/privacy">隐私政策</a>
          <a href="/terms">服务条款</a>
          <a href="/radar">Radar 实验</a>
        </nav>
      </footer>
    </div>
  );
}
