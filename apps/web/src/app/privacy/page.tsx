import type { Metadata } from "next";
import LegalPage from "../_components/LegalPage";

export const metadata: Metadata = {
  title: "隐私政策 · Tracel",
  description: "了解 Tracel 如何访问、使用、存储和删除桌面活动及 Google Calendar 数据。",
  alternates: { canonical: "https://tracel.org/privacy" },
};

export default function Privacy() {
  return <LegalPage title="隐私政策" subtitle="PRIVACY POLICY">
    <p>本政策适用于 Tracel 官方网站（tracel.org）及 Windows 桌面应用，由 Tracel 项目维护者 Dreamtowards 提供。隐私或数据处理问题请联系 <a href="mailto:x@elytra.dev">x@elytra.dev</a>。</p>
    <aside><p>Tracel 采用本地优先的设计。桌面活动记录与日历缓存保存在你的设备上。Google Calendar 连接为可选功能；启用后，客户端会与 Google 交换完成授权和同步所需的数据。</p></aside>

    <section><h2>我们访问哪些数据</h2>
      <ul>
        <li><strong>桌面活动与系统状态：</strong>在你启用相应来源后，可记录前台应用、可执行文件路径、窗口标题、空闲时段、系统性能、电池、媒体信息以及音频电平等。窗口标题可能包含文档名称；音频电平和频谱功能处理信号指标，不保存音频录音。</li>
        <li><strong>AI 额度：</strong>启用相关数据源后，客户端读取相应服务的账号标识、额度、余额、重置时间及查询状态，用于本机额度展示和历史记录。</li>
        <li><strong>文件与剪贴板：</strong>使用文件暂存或启用剪贴板历史时，应用会在本机保存对应条目。请避免将密码等敏感内容保留在剪贴板历史中。</li>
        <li><strong>Google 账号：</strong>连接后读取邮箱地址及显示名称，用于区分日历账号；保存 OAuth 访问令牌、刷新令牌和有效期，用于持续同步。应用不读取你的 Google 密码。</li>
        <li><strong>Google 日历：</strong>读取日历名称、标识、颜色、时区及访问权限，以及日程标题、描述、地点、开始与结束时间、全天状态、重复规则、例外和同步状态等。</li>
        <li><strong>支持沟通：</strong>你主动发送邮件或提交问题时，维护者会收到你提供的联系信息、问题内容和附件。请不要发送访问令牌或完整的私人日历数据库。</li>
      </ul>
    </section>

    <section><h2>Google 权限与数据用途</h2>
      <p>Tracel 当前请求 <code>openid</code>、<code>email</code>、<code>profile</code> 和 <code>https://www.googleapis.com/auth/calendar</code>。账号信息用于识别连接；日历权限用于展示你的日历，以及创建、修改和删除你有权编辑的日程，并在本机与 Google Calendar 之间同步。</p>
      <p>你对 Google 日历的编辑或删除会在同步时发送给 Google，并可能影响共享日历中的其他参与者。隐藏日历只改变显示，不代表撤销授权或停止同步。本地日历可以在不连接 Google 的情况下使用。</p>
      <p>Google 用户数据仅用于提供这些面向用户的功能。我们不出售 Google 用户数据，不将其用于广告、用户画像、信用评估或训练通用 AI／机器学习模型，也不允许维护者常规人工查看这些数据。只有在你主动提供支持材料并同意处理、为调查安全问题或履行适用法律要求时，才在必要范围内处理相关内容。</p>
      <p>Tracel 对从 Google API 获得的信息的使用和向其他应用的转移遵守 <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>，包括其中的 Limited Use 要求。</p>
    </section>

    <section><h2>数据保存在哪里、如何保护</h2>
      <p>桌面应用将活动、额度及日历数据保存在本机应用数据目录。日历数据库为 <code>calendar.sqlite3</code>。Google OAuth 令牌和自定义 OAuth 配置在 Windows 上使用 DPAPI 保护后保存；这不表示整个数据库都已加密，日程内容仍依赖设备、Windows 账号与文件系统的访问保护。</p>
      <p>Google 授权与同步通过 HTTPS 进行，客户端直接连接 Google 服务。Tracel 当前没有由维护者运营的 Google 日历数据中转或云端存档服务，也不会把 Google 日历数据上传到 Tracel 官网。请保护你的设备、账号和本机备份。</p>
    </section>

    <section><h2>外部服务与信息共享</h2>
      <p>启用 Google 同步时，Google 会接收授权、同步请求及你提交的日历修改；其数据处理同时适用 <a href="https://policies.google.com/privacy">Google 隐私政策</a>。启用 AI 额度查询时，相应供应商会接收必要的请求；使用在线歌词查询时，歌词服务会接收歌名、艺人等查询信息。网络服务也可能看到你的 IP 地址和常规请求信息。</p>
      <p>官网由 Cloudflare 托管，托管服务可能为内容分发、安全和故障诊断处理 IP 地址、请求时间和浏览器信息。首页及本政策页面无需登录，不请求 Google 日历权限；在线演示不要求上传桌面活动数据库。第三方服务依其自身政策处理其收到的数据。</p>
    </section>

    <section><h2>保存期限、断开连接与删除</h2>
      <ul>
        <li>本地活动、额度及日历数据通常会保留，直到你删除相应数据、断开日历账号或清理本机应用数据；退出或更新 EXE 不会自动清除历史。</li>
        <li>在日历侧栏的 Google 账号旁选择“断开连接”，可删除该账号在本机数据库中的账号记录、日历、日程、待同步操作及保存的授权令牌；已经发出的网络请求可能仍会完成。</li>
        <li>断开连接不会删除 Google 服务器上的日历或日程，也不等同于撤销 Google 授权。要撤销访问，请到 <a href="https://myaccount.google.com/connections">Google 账号的第三方连接页面</a>移除 Tracel。撤销授权本身不会删除已保存的本机副本。</li>
        <li>如需清除全部本机数据，先退出 Tracel，再按需移除应用数据目录中的对应数据库及其附属文件。请先备份仍需保留的内容；磁盘残留、系统备份和你自行导出的副本不会因应用内删除而自动清除。</li>
        <li>维护者无法远程读取或清除你的设备。对于你主动发送给维护者的支持材料，可邮件申请查询、更正或删除；依法必须保留的内容除外。</li>
      </ul>
    </section>

    <section><h2>你的选择与政策更新</h2>
      <p>你可以选择不开启采集、不连接 Google、关闭相关来源或停止使用相应功能。我们会在本页公布政策更新及日期；如 Google 数据用途发生实质变化，会在采用新用途前告知并取得必要的同意。涉及未成年人数据时，请遵守所在地关于监护人同意和使用资格的要求。</p>
    </section>

    <section lang="en"><h2>Google user data · English summary</h2>
      <p>Tracel is maintained by Dreamtowards. Contact: <a href="mailto:x@elytra.dev">x@elytra.dev</a>. Google Calendar integration is optional. Tracel accesses your email and display name to identify connected accounts, OAuth tokens to maintain authorization, and calendar/event data to display and synchronize calendars and changes you make, including creation, editing and deletion.</p>
      <p>Calendar data is stored locally in SQLite on your device. Windows OAuth credentials are protected using DPAPI; the entire calendar database is not encrypted by Tracel. The desktop client communicates directly with Google over HTTPS. Google Calendar data is not uploaded to Tracel-operated servers, sold, used for advertising, or used to train general-purpose AI models.</p>
      <p>Local data is retained until you remove it. Disconnecting a Google account removes its local records and tokens, but does not delete Google-hosted events or revoke Google-side access. You can separately revoke access at <a href="https://myaccount.google.com/connections">Google Account connections</a>. Previously sent requests and independent backups may remain. Contact us to request deletion of support materials you voluntarily provided.</p>
      <p>Tracel&apos;s use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
    </section>
    <p>另请阅读 <a href="/terms">服务条款</a>。</p>
  </LegalPage>;
}
