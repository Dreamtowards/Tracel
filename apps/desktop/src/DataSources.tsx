import {useState,type ReactNode} from "react";
import {CheckCircle2, CircleHelp, Copy, ExternalLink, RefreshCw, Terminal, TriangleAlert} from "lucide-react";
import {nativeClient,openAntigravityDocs} from "./native";
import type {useQuota} from "./useQuota";
import "./quota.css";

const tools=[{id:"codex",name:"Codex",description:"本地 App Server · 额度窗口 / 重置卡"},{id:"cursor",name:"Cursor",description:"本地账号会话 · 套餐额度 / 账期"},{id:"antigravity",name:"Antigravity",description:"agy CLI · /usage 只读额度 · 需 1.1.11+"}];
const date=(at:number)=>new Date(at).toLocaleString(undefined,{hour12:false});
export default function DataSources({system,quota,initialTab="system",onTabChange}:{system:ReactNode;quota:ReturnType<typeof useQuota>;initialTab?:string;onTabChange:(tab:string)=>void}){
  const [tab,setTab]=useState(initialTab);
  const [copyState,setCopyState]=useState("");
  const copy=async(value:unknown)=>{try{await navigator.clipboard.writeText(JSON.stringify(value,null,2));setCopyState("诊断信息已复制");}catch{setCopyState("无法访问剪贴板，可直接选择并复制错误详情");}};
  return <div className="data-sources">
    <header className="sources-heading"><h1>数据源</h1><div role="tablist" aria-label="数据源分类"><button role="tab" aria-selected={tab==="system"} aria-controls="sources-system" id="tab-system" onClick={()=>{setTab("system");onTabChange("system");}}>系统指标</button><button role="tab" aria-selected={tab==="ai"} aria-controls="sources-ai" id="tab-ai" onClick={()=>{setTab("ai");onTabChange("ai");}}>AI 工具</button></div></header>
    <section id="sources-system" role="tabpanel" aria-labelledby="tab-system" hidden={tab!=="system"}>{system}</section>
    <section id="sources-ai" role="tabpanel" aria-labelledby="tab-ai" hidden={tab!=="ai"} className="sources-ai">
      <div className="sources-intro"><span>连接检测</span><small>本地查询 · 每 5 分钟 · 凭据由官方工具管理</small></div>
      {!nativeClient&&<p className="settings-banner">浏览器预览无法读取本机工具；检测仅在 Windows 客户端可用。</p>}
      {(quota.error||quota.status?.storageError)&&<p role="alert" className="settings-error">{quota.error||quota.status?.storageError}</p>}
      <div className="sources-grid">{tools.map(tool=>{
        const latest=quota.status?.latest.find(s=>s.provider===tool.id);
        const busy=quota.status?.busy.includes(tool.id)??false;
        const enabled=quota.status?.enabled.includes(tool.id)??false;
        const Icon=latest?.reading?CheckCircle2:latest?.error?TriangleAlert:CircleHelp;
        return <article className="source-card" key={tool.id} aria-label={`${tool.name} 数据源`}>
          <div className="source-heading"><div><Terminal size={17}/><h2>{tool.name}</h2></div><span className={`source-state ${latest?.reading?"connected":latest?.error?"failed":""}`}><Icon size={13}/>{busy?"查询中":latest?.reading?"可获取":latest?.error?"不可获取":"未检测"}</span></div>
          <p className="source-description">{tool.description}</p>
          {tool.id==="antigravity"&&<a className="source-docs" href="https://antigravity.google/docs/getting-started?tab=cli" target="_blank" rel="noopener noreferrer" onClick={event=>{if(nativeClient){event.preventDefault();void openAntigravityDocs().catch(()=>setCopyState("无法打开浏览器，请复制链接：https://antigravity.google/docs/getting-started?tab=cli"));}}}>官方 CLI 安装与登录文档<ExternalLink size={12}/></a>}
          <dl><div><dt>工具路径</dt><dd>{latest?.executable??"—"}</dd></div><div><dt>最近检测</dt><dd>{latest?date(latest.at):"—"}{latest?` · ${latest.durationMs} ms`:""}</dd></div>
            {latest?.reading&&<><div><dt>账号</dt><dd>{latest.reading.accountName} {latest.reading.plan}</dd></div>{latest.reading.windows.map(w=><div key={w.id}><dt>{w.name}</dt><dd>{w.remaining.toFixed(1)}%{w.resetsAt?` · ${date(w.resetsAt)} 重置`:""}</dd></div>)}{latest.reading.resetCredits!==null&&<div><dt>重置卡</dt><dd>{latest.reading.resetCredits.length} 张</dd></div>}</>}
          </dl>
          {latest?.error&&<details className="source-error" open><summary>{latest.errorCode}</summary><p>{latest.error}</p></details>}
          <footer><label><input type="checkbox" checked={enabled} disabled={!nativeClient||busy} onChange={e=>void quota.enable(tool.id,e.target.checked)}/>每五分钟采集</label><div><button className="tx-icon-button" aria-label={`复制 ${tool.name} 诊断`} disabled={!latest} onClick={()=>void copy(latest)}><Copy size={14}/></button><button className="tx-button" disabled={!nativeClient||busy} onClick={()=>void (enabled?quota.check(tool.id):quota.enable(tool.id,true))}><RefreshCw size={13}/>{busy?"检测中…":enabled?"立即检测":"启用并采集"}</button></div></footer>
        </article>;
      })}</div>
      <p className="source-storage">{quota.status?.databasePath??"quota.sqlite3 · Windows 客户端本地存储"}</p><p role="status" className="source-storage">{copyState}</p>
    </section>
  </div>;
}
