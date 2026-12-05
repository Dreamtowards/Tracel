import type { ReactNode } from "react";
import styles from "./legal.module.css";

export default function LegalPage({ title, subtitle, children }: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return <div className={styles.page}>
    <header className={styles.header}>
      <a className={styles.brand} href="/">Tracel</a>
      <nav aria-label="网站导航"><a href="/">首页</a><a href="/privacy">隐私政策</a><a href="/terms">服务条款</a></nav>
    </header>
    <main className={styles.document} id="main">
      <p className={styles.eyebrow}>TRACEL · {subtitle}</p>
      <h1>{title}</h1>
      <p className={styles.date}>生效及更新日期：2026 年 12 月 5 日</p>
      {children}
    </main>
    <footer className={styles.footer}>
      <span>Tracel · 本地优先的 Windows 桌面工具</span>
      <a href="mailto:x@elytra.dev">x@elytra.dev</a>
    </footer>
  </div>;
}
