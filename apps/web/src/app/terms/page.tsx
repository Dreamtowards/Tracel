import type { Metadata } from "next";
import LegalPage from "../_components/LegalPage";

export const metadata: Metadata = {
  title: "服务条款 · Tracel",
  description: "Tracel 网站与 Windows 桌面应用的使用条件、第三方连接及数据责任说明。",
  alternates: { canonical: "https://tracel.org/terms" },
};

export default function Terms() {
  return <LegalPage title="服务条款" subtitle="TERMS OF SERVICE">
    <p>本条款适用于 Tracel 官方网站（tracel.org）和 Windows 桌面应用，由 Tracel 项目维护者 Dreamtowards 提供。使用相关服务前，请阅读本条款及 <a href="/privacy">隐私政策</a>。如有疑问，请联系 <a href="mailto:x@elytra.dev">x@elytra.dev</a>。</p>

    <section><h2>服务内容与使用资格</h2>
      <p>Tracel 提供本机活动与系统状态时间轴、AI 额度展示、桌面灵动岛及日历等功能。部分功能需要适合的 Windows 环境、第三方软件或账号授权；功能可随版本调整。请仅在你有权使用和管理的设备、账号及日历上操作，并遵守适用法律和第三方服务规则。</p>
      <p>若你尚不能独立同意本条款，应在监护人或合法授权人的指导和同意下使用。</p>
    </section>

    <section><h2>本地记录与设备责任</h2>
      <p>你决定启用哪些数据来源，并对设备上记录、导入或保存的内容负责。窗口标题、剪贴板和日程可能包含个人或工作信息；请取得必要的授权，避免未经同意记录他人信息。</p>
      <p>请自行保护设备、账号、凭据和备份。Tracel 的本地优先设计不替代备份：软件更新、系统故障、设备损坏或误操作可能造成数据丢失。</p>
    </section>

    <section><h2>Google Calendar 与其他第三方服务</h2>
      <p>Google Calendar 连接为可选功能。授权后，Tracel 可以在所获权限范围内读取并同步日历及日程；你在应用中执行的创建、编辑和删除可能同步至 Google，并影响共享日历。操作前请核对目标账号、日历和重复日程的作用范围。</p>
      <p>断开连接会移除该账号的本地数据和令牌，但不删除 Google 端的日程，也不自动撤销 Google 端授权。你可在 <a href="https://myaccount.google.com/connections">Google 账号的第三方连接页面</a>撤销访问。具体的数据处理及删除方式见 <a href="/privacy">隐私政策</a>。</p>
      <p>第三方服务的可用性、配额、权限和收费由相应提供方决定，并适用其条款。Tracel 并非 Google 的官方产品，也不代表 Google 或其他第三方供应商。</p>
    </section>

    <section><h2>允许的使用与限制</h2>
      <p>请勿使用 Tracel 从事违法活动、未经授权的监控、凭据窃取、绕过访问限制或干扰第三方服务。不要上传或发送你无权处理的数据。涉及源码、依赖和分发时，请遵守对应仓库及各组件中适用的许可和版权声明；本条款不替代或限制开源许可证已授予的权利。</p>
    </section>

    <section><h2>准确性、可用性与责任</h2>
      <p>Tracel 处于持续开发中。指标受采样、硬件、驱动和第三方接口影响，额度及重置时间可能延迟或属于估算；日历同步可能受断网、权限变更和冲突影响。请在重要操作前核对原始服务中的数据，不要将显示结果作为唯一依据。</p>
      <p>在适用法律允许的范围内，软件按现状及可用状态提供，维护者不保证其持续可用、完全无误或适合特定用途，也不对法律允许排除的间接损失承担责任。本条款不排除适用法律规定不得排除的责任、保证或消费者权利。</p>
    </section>

    <section><h2>停止使用与条款更新</h2>
      <p>你可以随时停止使用、关闭采集、断开第三方账号或移除应用。本地数据不会因删除 EXE 自动清除，请按隐私政策中的说明管理数据与备份。</p>
      <p>维护者可能修改、暂停或停止部分功能，或因第三方接口变化调整连接方式。条款更新将公布于本页并更新日期；重大变化会以适当方式提示，依法需要同意时会取得你的同意。</p>
    </section>

    <section lang="en"><h2>English summary</h2>
      <p>Tracel is a locally focused Windows application maintained by Dreamtowards. Use it only with devices, accounts and data you are authorized to access. Google Calendar is optional; changes and deletions you make may synchronize to Google and affect shared calendars. Third-party services have their own terms and availability limits.</p>
      <p>Keep your own backups and verify important information with its original provider. The application is provided as available, subject to mandatory rights and liabilities under applicable law. These terms do not override applicable open-source licenses. You may stop using Tracel at any time. For questions, contact <a href="mailto:x@elytra.dev">x@elytra.dev</a>.</p>
    </section>
  </LegalPage>;
}
