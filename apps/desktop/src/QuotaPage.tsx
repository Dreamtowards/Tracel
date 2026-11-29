import QuotaTimeline from "@tracel/quota";
import type {useQuota} from "./useQuota";
import "@tracel/quota/styles.css";
import "./quota.css";

export default function QuotaPage({quota,onSources}:{quota:ReturnType<typeof useQuota>;onSources:()=>void}) {
  return <div className="local-quota-page">
    {(quota.error||quota.status?.storageError)&&<p className="settings-error" role="alert">{quota.error||quota.status?.storageError}</p>}
    {!quota.dataset.tracks.length ? <div className="quota-empty"><h2>AI 额度</h2><p>尚无本地额度记录</p><p>检测本机 Agent 工具，或开启每五分钟采集。</p><button className="tx-button" onClick={onSources}>检测数据源</button></div>
      : <QuotaTimeline dataset={quota.dataset} embedded/>}
  </div>;
}
