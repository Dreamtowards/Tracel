import {useCallback,useEffect,useState,type ReactNode} from "react";
import {BriefcaseBusiness, CheckCircle2, CircleHelp, Clock3, Copy, ExternalLink, LoaderCircle, RefreshCw, TriangleAlert} from "lucide-react";
import {quotaBalanceLabel, quotaPlanName} from "@tracel/quota/model";
import {localQuotaWindowName,type QuotaSnapshot} from "@tracel/quota/local";
import {detectQuotaTools,nativeClient,openQuotaToolDocs,type QuotaToolDetection} from "./native";
import type {useQuota} from "./useQuota";
import tools from "./quotaSources.json";
import {quotaDiagnostic} from "./quotaExport";
import "./quota.css";

const errorLabels:Record<string,string>={cli_not_found:"未找到 CLI",not_found:"未找到工具",configuration_required:"待配置",unsupported:"暂未适配",adapter_required:"暂未适配"};
const date=(at:number)=>new Date(at).toLocaleString(undefined,{hour12:false});

function DetectionCountdown({ at, retry }: {at?: number; retry: boolean}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!at) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [at]);
  const seconds = at === undefined ? 0 : Math.max(0, Math.ceil((at - now) / 1000));
  const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return <span className="source-countdown" title={at ? date(at) : undefined}>
    <Clock3 size={13} aria-hidden="true" />
    {seconds > 0 ? `下次${retry ? "重试" : "检测"} ${elapsed}` : "等待检测"}
  </span>;
}

export default function DataSources({system,io,quota,initialTab="system",onTabChange}:{system:ReactNode;io?:ReactNode;quota:ReturnType<typeof useQuota>;initialTab?:string;onTabChange:(tab:string)=>void}){
  const [tab,setTab]=useState(initialTab);
  useEffect(()=>{setTab(initialTab);},[initialTab]);
  const [copyState,setCopyState]=useState("");
  const [detected, setDetected] = useState<Record<string, QuotaToolDetection>>();
  const [detecting, setDetecting] = useState(false);
  const refreshTools = useCallback(async () => {
    setDetecting(true);
    try { setDetected(await detectQuotaTools()); }
    catch { setCopyState("无法检测本机工具"); }
    finally { setDetecting(false); }
  }, []);
  useEffect(() => { if (nativeClient && tab === "ai") void refreshTools(); }, [tab, refreshTools]);
  const copy=async(snapshot:QuotaSnapshot)=>{
    try{await navigator.clipboard.writeText(JSON.stringify(quotaDiagnostic(snapshot),null,2));setCopyState("诊断信息已复制");}
    catch{setCopyState("无法访问剪贴板，可直接选择并复制错误详情");}
  };
  const priority = (tool: typeof tools[number]) => quota.status?.enabled.includes(tool.id) ? 0
    : detected?.[tool.id]?.installed ? 1 : tool.collectsQuota ? 2 : 3;
  const primaryTools = tools.filter(tool => priority(tool) < 3).sort((left, right) => priority(left) - priority(right));
  const otherTools = tools.filter(tool => priority(tool) === 3);
  const renderCard = (tool: typeof tools[number]) => {
    const {id, name} = tool;
    const supported = tool.collectsQuota === true;
    const latest=quota.status?.latest.find(s=>s.provider===tool.id);
    const setupIssue = detected?.[id]?.setupIssue;
    const previous = quota.status?.previousReadings?.[id] ?? (setupIssue && latest?.reading
      ? { at: latest.at, reading: latest.reading }
      : undefined);
    const reading = latest?.reading ?? previous?.reading;
    const busy=quota.status?.busy.includes(tool.id)??false;
    const queued=quota.status?.queued?.includes(id)??false;
    const enabled=quota.status?.enabled.includes(tool.id)??false;
    const found = detected?.[id]?.installed;
    const installStatus = found === true ? (id === "antigravity" ? "已找到 CLI" : "已找到工具")
      : found === false ? (id === "antigravity" ? "未找到 CLI" : "未找到安装") : "未检测";
    const {Icon, label: stateLabel, color} = queued ? {Icon: Clock3, label: "等待检测", color: ""}
      : busy ? {Icon: LoaderCircle, label: "检测中", color: "busy"}
      : setupIssue || latest?.error ? {Icon: TriangleAlert, label: setupIssue ? "待配置" : errorLabels[latest?.errorCode ?? ""] ?? "查询失败", color: "failed"}
      : latest?.reading ? {Icon: CheckCircle2, label: "可获取", color: "connected"}
      : {Icon: CircleHelp, label: supported ? "未验证" : "仅检测安装", color: ""};
    const showDocs = !supported || ["antigravity", "qoder", "opencode-go"].includes(id) || found === false || latest?.errorCode === "not_found";
    const links = [
      ...(showDocs ? [{ url: tool.docsUrl, label: id === "opencode-go" ? "接入说明" : "安装与配置", usage: false }] : []),
      ...(tool.usageUrl ? [{ url: tool.usageUrl, label: "官方用量说明", usage: true }] : []),
    ];
    return <article className="source-card" key={tool.id} aria-label={`${name} 数据源`}>
      <div className="source-heading"><div>{id === "workbuddy" ? <BriefcaseBusiness size={17} aria-hidden="true" /> :
        <span className="quota-provider-icon" data-provider={id} aria-hidden="true"/>}<h2>{name}</h2></div><span role="status" className={`source-state ${color}`}><Icon size={13} aria-hidden="true"/>{stateLabel}</span></div>
      <p className="source-description">{tool.description}{id !== "opencode-go" && <> · {installStatus}</>}</p>
      {links.length > 0 && <div className="source-links">{links.map(({url, label, usage}) => <a key={url} className="source-docs" href={url} target="_blank" rel="noopener noreferrer" onClick={event=>{
        if(nativeClient){event.preventDefault();void openQuotaToolDocs(id, usage).catch(()=>setCopyState(`无法打开浏览器，请复制链接 ${url}`));}
      }}>{label}<ExternalLink size={12}/></a>)}</div>}
      {setupIssue && <p className="source-error">{setupIssue}</p>}
      {reading && <>
        {previous && <p className="source-previous-reading"><Clock3 size={13} aria-hidden="true" />上次成功 · {date(previous.at)}</p>}
        <dl aria-label={previous ? "上次成功读取的额度" : undefined}>
          {reading.plan && <div><dt>套餐</dt><dd>{quotaPlanName(reading.plan)}</dd></div>}
          {reading.windows.map(window => <div key={window.id}><dt>{localQuotaWindowName(id, window)}</dt><dd>{window.balance && <>{quotaBalanceLabel(window.balance, "withLimit")} · </>}{window.remaining.toFixed(1)}%{window.resetsAt && !previous ? ` · ${date(window.resetsAt)} 重置` : ""}</dd></div>)}
          {reading.resetCredits !== null && <div><dt>重置卡</dt><dd>{reading.resetCredits.length} 张</dd></div>}
        </dl>
      </>}
      {latest?.error && latest.error !== setupIssue && <p className="source-error">{latest.error}</p>}
      {latest&&<details className="source-diagnostics"><summary>检测详情</summary><dl>
        <div><dt>最近检测</dt><dd>{date(latest.at)} · {latest.durationMs} ms</dd></div>
        {latest.executable&&<div><dt>工具路径</dt><dd>{latest.executable}</dd></div>}
        {latest.errorCode&&<div><dt>错误代码</dt><dd>{latest.errorCode}</dd></div>}
      </dl></details>}
      {supported && <footer>
        <div className="source-schedule"><label><input type="checkbox" checked={enabled} disabled={!nativeClient} onChange={e=>void quota.enable(id,e.target.checked)}/>每五分钟采集</label>
          {enabled && !busy && <DetectionCountdown at={quota.status?.nextCheckAt?.[id]} retry={Boolean(latest?.error)}/>}
        </div>
        <div><button className="tx-icon-button" aria-label={`复制 ${name} 诊断`} disabled={!latest} onClick={()=>{ if(latest) void copy(latest); }}><Copy size={14}/></button><button className="tx-button" disabled={!nativeClient||busy} onClick={()=>void quota.check(id)}><RefreshCw size={13}/>{queued?"等待检测":busy?"检测中…":"立即检测"}</button></div>
      </footer>}
    </article>;
  };
  return <div className="data-sources">
    <header className="sources-heading" data-tauri-drag-region><h1>数据源</h1><div role="tablist" aria-label="数据源分类"><button role="tab" aria-selected={tab==="system"} aria-controls="sources-system" id="tab-system" onClick={()=>{setTab("system");onTabChange("system");}}>系统指标</button><button role="tab" aria-selected={tab==="io"} aria-controls="sources-io" id="tab-io" onClick={()=>{setTab("io");onTabChange("io");}}>I/O</button><button role="tab" aria-selected={tab==="ai"} aria-controls="sources-ai" id="tab-ai" onClick={()=>{setTab("ai");onTabChange("ai");}}>AI 工具</button></div></header>
    <section id="sources-system" role="tabpanel" aria-labelledby="tab-system" hidden={tab!=="system"}>{system}</section>
    <section id="sources-io" role="tabpanel" aria-labelledby="tab-io" hidden={tab!=="io"}>{io}</section>
    <section id="sources-ai" role="tabpanel" aria-labelledby="tab-ai" hidden={tab!=="ai"} className="sources-ai">
      <div className="sources-intro"><span>连接检测</span><button type="button" className="tx-button" disabled={!nativeClient || detecting} onClick={() => void refreshTools()}><RefreshCw size={13} />{detecting ? "查找工具中…" : "重新检测安装"}</button></div>
      {!nativeClient&&<p className="settings-banner">浏览器预览无法读取本机工具；检测仅在 Windows 客户端可用。</p>}
      {(quota.error||quota.status?.storageError)&&<p role="alert" className="settings-error">{quota.error||quota.status?.storageError}</p>}
      <div className="sources-grid">{primaryTools.map(renderCard)}</div>
      {otherTools.length > 0 && <details className="sources-other">
        <summary>其他工具（{otherTools.length}）</summary>
        <div className="sources-grid">{otherTools.map(renderCard)}</div>
      </details>}
      <p className="source-storage">{quota.status?.databasePath??"quota.sqlite3 · Windows 客户端本地存储"}</p><p role="status" className="source-storage">{copyState}</p>
    </section>
  </div>;
}
