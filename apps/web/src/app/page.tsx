import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Cpu,
  Database,
  Github,
  LockKeyhole,
} from "lucide-react";
import s from "./home.module.css";
import { HeroStage } from "./_components/HeroStage";
import { IslandGallery } from "./_components/IslandGallery";
import { LightboxProvider, ScreenshotFrame } from "./_components/LightboxProvider";
import { Reveal } from "./_components/Reveal";
import { UtilitiesGrid } from "./_components/UtilitiesGrid";
import {
  CORE_MODULES,
  GITHUB_URL,
  RELEASES_URL,
  TRUST_PILLARS,
  WEBVIEW2_URL,
} from "./_components/homeData";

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
              <a href="#quota">AI 额度</a>
              <a href="#world">世界时间</a>
              <a href="#calendar">日历</a>
              <a href="#utilities">小工具</a>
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
                在同一条可缩放的时间轴上，把前台应用、CPU、显卡显存、网络与音频变化对齐展示。还自带灵动岛、AI 额度、世界时间和日历。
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

            <HeroStage />

            <ul className={s.trustStrip} aria-label="基本原则">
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

          {/* Dynamic Island: Borderless multi-image showcase */}
          <section
            id="island"
            className={`${s.section} ${s.container}`}
            aria-labelledby="island-title"
          >
            <Reveal>
              <IslandGallery />
            </Reveal>
          </section>

          {/* Core Modules: AI Quota, World Time, Calendar */}
          <section
            className={`${s.section} ${s.container}`}
            aria-label="桌面核心功能"
          >
            <div className={s.featureStack}>
              {CORE_MODULES.map((mod) => (
                <Reveal key={mod.id}>
                  <article
                    id={mod.id}
                    className={`${s.featureBlock} ${s.sectionDivider}`}
                    data-accent={mod.id}
                  >
                    <header className={s.featureHeader}>
                      <div>
                        <h2>{mod.title}</h2>
                        <p className={s.featureDesc}>{mod.description}</p>
                      </div>

                      <div className={s.featureAside}>
                        {mod.demoHref && mod.demoLabel ? (
                          <a className={s.demoLink} href={mod.demoHref}>
                            <span>{mod.demoLabel}</span>
                            <ArrowUpRight size={14} aria-hidden="true" />
                          </a>
                        ) : null}
                        <ul className={s.featurePoints} aria-label={`${mod.title}特性`}>
                          {mod.points.map((point) => (
                            <li key={point}>{point}</li>
                          ))}
                        </ul>
                      </div>
                    </header>

                    <div className={s.featureVisual}>
                      <ScreenshotFrame shot={mod.shot} className={s.floatingShot} />
                    </div>
                  </article>
                </Reveal>
              ))}
            </div>
          </section>

          {/* Windows Utilities Bento Grid */}
          <section
            id="utilities"
            className={`${s.section} ${s.container}`}
            aria-labelledby="utilities-title"
          >
            <Reveal>
              <div className={s.sectionDivider}>
                <header className={s.utilitiesHead}>
                  <h2 id="utilities-title">自带 5 个 Windows 小工具</h2>
                  <p>把排查文件和系统状态时常用的功能收在一起，不用再东拼西凑找小软件。</p>
                </header>
                <UtilitiesGrid />
              </div>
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
                    Windows x64 便携包 · 下载 ZIP 解压后双击 Tracel.exe 就能用。
                  </p>
                  <div className={s.downloadSpecs}>
                    <span>Windows 10 / 11 x64</span>
                    <span>9 MB</span>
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
            <a href="/timezone">世界时间</a>
            <a href="/privacy">隐私政策</a>
            <a href="/terms">服务条款</a>
            <a href="/radar">Radar 实验</a>
          </nav>
        </footer>
      </LightboxProvider>
    </div>
  );
}
