import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  CalendarDays,
  Cpu,
  Database,
  FileSearch,
  Gauge,
  Github,
  Globe2,
  LockKeyhole,
  Moon,
  RefreshCw,
  SquareActivity,
  Terminal,
} from "lucide-react";
import s from "./home.module.css";
import { IslandShowcase } from "./_components/IslandShowcase";
import { LightboxProvider, ScreenshotFrame } from "./_components/LightboxProvider";
import { Reveal } from "./_components/Reveal";
import {
  CORE_MODULES,
  GITHUB_URL,
  RELEASES_URL,
  SCREENSHOTS,
  TRUST_PILLARS,
  UTILITIES,
  WEBVIEW2_URL,
  type CoreModule,
  type UtilityItem,
} from "./_components/homeData";

const moduleIcons: Record<CoreModule["accent"], typeof Gauge> = {
  quota: Gauge,
  world: Globe2,
  calendar: CalendarDays,
};

const utilityIcons: Record<UtilityItem["id"], typeof FileSearch> = {
  lock: FileSearch,
  update: RefreshCw,
  audio: AudioLines,
  awake: Moon,
  dev: Terminal,
};

const trustIcons = [Database, LockKeyhole, Cpu] as const;

export default function Home() {
  return (
    <div className={s.site}>
      <a className={s.skip} href="#main">
        跳到主要内容
      </a>

      <LightboxProvider>
        <div className={s.headerWrap}>
          <header className={`${s.header} ${s.container}`}>
            <a className={s.brand} href="/" aria-label="Tracel 首页">
              <img src="/icon.svg" width={28} height={28} alt="" />
              <span>Tracel</span>
            </a>
            <nav className={s.nav} aria-label="主导航">
              <a href="#island">灵动岛</a>
              <a href="#features">桌面功能</a>
              <a href="#utilities">实用工具</a>
              <a href="/timeline">在线演示</a>
              <a
                href={GITHUB_URL}
                className={s.navGithub}
                aria-label="GitHub 仓库"
              >
                <Github size={16} aria-hidden="true" />
                <span>GitHub</span>
              </a>
            </nav>
            <a className={s.navDownload} href="#download">
              <span>下载</span>
              <ArrowDownToLine size={14} aria-hidden="true" />
            </a>
          </header>
        </div>

        <main id="main">
          {/* Hero: Activity Timeline */}
          <section className={`${s.hero} ${s.container}`} aria-labelledby="hero-title">
            <div className={s.heroContent}>
              <div className={s.heroPill}>
                <span className={s.liveDot} aria-hidden="true" />
                <span>Windows 本地优先 · 活动时间轴与桌面工具</span>
              </div>
              <h1 id="hero-title">
                回看电脑活动，
                <br />
                <span>对照每一秒系统性能。</span>
              </h1>
              <p className={s.intro}>
                用一条可缩放的时间轴，把前台应用、CPU、显卡显存、网络与音频变化对齐展示。内置灵动岛、AI 额度、世界时间与本地日历。
              </p>
              <div className={s.actions}>
                <a className={s.primaryBtn} href={RELEASES_URL}>
                  <ArrowDownToLine size={17} aria-hidden="true" />
                  <span>下载 Windows 版（9 MB）</span>
                </a>
                <a className={s.secondaryBtn} href="/timeline">
                  <span>试用时间轴演示</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </a>
              </div>
            </div>

            <figure className={s.heroFrame}>
              <figcaption className={s.heroFrameCaption}>
                <span className={s.heroFrameTitle}>
                  <SquareActivity size={15} aria-hidden="true" />
                  <span>Trace Your Activity 时间轴</span>
                </span>
                <span className={s.heroFrameTags}>
                  应用焦点 · GPU / VRAM · 音频轨道 · 范围统计
                </span>
              </figcaption>
              <ScreenshotFrame shot={SCREENSHOTS.activity} priority />
            </figure>

            <ul className={s.trustStrip} aria-label="设计原则">
              {TRUST_PILLARS.map((pillar, index) => {
                const Icon = trustIcons[index];
                return (
                  <li key={pillar.title} className={s.trustItem}>
                    <Icon className={s.trustIcon} size={17} aria-hidden="true" />
                    <div>
                      <h2>{pillar.title}</h2>
                      <p>{pillar.detail}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Section 01: Dynamic Island */}
          <section
            id="island"
            className={`${s.section} ${s.container}`}
            aria-labelledby="island-title"
          >
            <Reveal>
              <header className={s.sectionHeader}>
                <p className={s.eyebrow}>01 · 桌面灵动岛</p>
                <h2 id="island-title">收起是一条胶囊，展开是桌面控制中心</h2>
                <p className={s.sectionLead}>
                  平时悬停在屏幕边缘，轻扫显示歌名频谱、硬件负载与 AI 额度环；点开即控制播放、看同步歌词、查资源排行或开启专注计时。
                </p>
              </header>
              <IslandShowcase />
            </Reveal>
          </section>

          {/* Sections 02–04: Core Desktop Modules */}
          <section
            id="features"
            className={`${s.section} ${s.container}`}
            aria-labelledby="features-title"
          >
            <Reveal>
              <header className={s.sectionHeader}>
                <p className={s.eyebrow}>02 — 04 · 效率与洞察</p>
                <h2 id="features-title">为高频开发者场景而设</h2>
                <p className={s.sectionLead}>
                  所有模块共享同一套高密度暗色界面与原生窗口体验，按需打开，不打扰手头工作。
                </p>
              </header>
            </Reveal>

            <div className={s.moduleList}>
              {CORE_MODULES.map((mod) => {
                const Icon = moduleIcons[mod.accent];
                return (
                  <Reveal key={mod.id}>
                    <article className={s.moduleCard} data-accent={mod.accent}>
                      <div className={s.moduleTop}>
                        <div>
                          <div className={s.moduleTitleRow}>
                            <span className={s.moduleIndex}>{mod.index}</span>
                            <Icon className={s.moduleIcon} size={20} aria-hidden="true" />
                            <h3>{mod.title}</h3>
                          </div>
                          <p className={s.moduleDesc}>{mod.description}</p>
                        </div>

                        <div className={s.moduleAside}>
                          {mod.demoHref && mod.demoLabel ? (
                            <a className={s.demoLink} href={mod.demoHref}>
                              <span>{mod.demoLabel}</span>
                              <ArrowUpRight size={14} aria-hidden="true" />
                            </a>
                          ) : null}
                          <ul className={s.modulePoints} aria-label={`${mod.title}特性`}>
                            {mod.points.map((point) => (
                              <li key={point}>{point}</li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      <ScreenshotFrame shot={mod.shot} />
                    </article>
                  </Reveal>
                );
              })}
            </div>
          </section>

          {/* Section 05: Windows Utilities Bento Grid */}
          <section
            id="utilities"
            className={`${s.section} ${s.container}`}
            aria-labelledby="utilities-title"
          >
            <Reveal>
              <header className={s.sectionHeader}>
                <p className={s.eyebrow}>05 · 系统工具箱</p>
                <h2 id="utilities-title">顺手的 Windows 实用工具</h2>
                <p className={s.sectionLead}>
                  把日常排查系统与开发环境的琐碎需求收进同一套工具箱，无需再装一堆一次性小软件。
                </p>
              </header>

              <ul className={s.utilitiesGrid}>
                {UTILITIES.map((item) => {
                  const Icon = utilityIcons[item.id];
                  return (
                    <li key={item.id} className={s.utilityCard}>
                      <span className={s.utilityIconWrap} aria-hidden="true">
                        <Icon size={17} />
                      </span>
                      <div>
                        <h3>{item.title}</h3>
                        <p>{item.description}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Reveal>
          </section>

          {/* Download CTA */}
          <section
            id="download"
            className={`${s.downloadSection} ${s.container}`}
            aria-labelledby="download-title"
          >
            <Reveal>
              <div className={s.downloadCard}>
                <div>
                  <h2 id="download-title">下载 Tracel</h2>
                  <p className={s.downloadMeta}>
                    Windows x64 便携版本 · 下载 ZIP 解压后双击 Tracel.exe 即可运行。
                  </p>
                  <div className={s.downloadSpecs}>
                    <span>Windows 10 / 11 x64</span>
                    <span>9 MB 便携包</span>
                    <span>本地 SQLite · 无账号</span>
                  </div>
                  <p className={s.requirement}>
                    需要 Microsoft Edge WebView2 Runtime。
                    <a href={WEBVIEW2_URL}>获取 WebView2</a>
                  </p>
                </div>

                <div className={s.downloadActions}>
                  <a className={s.primaryBtn} href={RELEASES_URL}>
                    <ArrowDownToLine size={17} aria-hidden="true" />
                    <span>下载 Windows 版（9 MB）</span>
                  </a>
                  <a className={s.secondaryBtn} href="/timeline">
                    <span>在线体验时间轴</span>
                    <ArrowRight size={16} aria-hidden="true" />
                  </a>
                </div>
              </div>
            </Reveal>
          </section>
        </main>

        <footer className={`${s.footer} ${s.container}`}>
          <a className={s.brand} href="/" aria-label="Tracel 首页">
            <img src="/icon.svg" width={22} height={22} alt="" />
            <span>Tracel</span>
          </a>
          <nav className={s.footerNav} aria-label="页脚导航">
            <a href={GITHUB_URL}>
              <Github size={14} aria-hidden="true" />
              <span>GitHub</span>
            </a>
            <a href="/timeline">在线演示</a>
            <a href="/quota">额度演示</a>
            <a href="/privacy">隐私政策</a>
            <a href="/terms">服务条款</a>
            <a href="/radar">Radar 实验</a>
          </nav>
        </footer>
      </LightboxProvider>
    </div>
  );
}
