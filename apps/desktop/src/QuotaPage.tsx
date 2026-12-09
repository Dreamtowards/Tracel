import { useEffect, useState } from "react";
import QuotaTimeline from "@tracel/quota";
import { localQuotaDataset, type QuotaSnapshot } from "@tracel/quota/local";
import { quotaDateKey } from "@tracel/quota/time";
import type { QuotaAccount } from "@tracel/quota/model";
import { useViewerTimeZone } from "@tracel/calendar/display-time-zone";
import { localDayEndMs, localDayStartMs } from "@tracel/timeline/time-zone";
import DatePicker from "@tracel/timeline/desktop/DatePicker";
import { nativeClient, saveQuotaCsv } from "./native";
import { quotaCsv } from "./quotaExport";
import { historyWindowMs, readQuotaHistory, type useQuota } from "./useQuota";
import QuotaRefreshButton from "./QuotaRefreshButton";
import "@tracel/quota/styles.css";
import "./quota.css";

type ArchiveRequest = { day: string; through: number };
type ArchiveDay = { request: ArchiveRequest; timeZone: string; snapshots: QuotaSnapshot[]; dataset: ReturnType<typeof localQuotaDataset> };

export default function QuotaPage({quota,onSources}:{quota:ReturnType<typeof useQuota>;onSources:()=>void}) {
  const { viewerTz } = useViewerTimeZone();
  const [request, setRequest] = useState<ArchiveRequest>();
  const [archive, setArchive] = useState<ArchiveDay>();
  const [archiveError, setArchiveError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!request) return;
    let active = true;
    setArchiveError("");
    const start = localDayStartMs(request.day, viewerTz);
    const end = localDayEndMs(request.day, viewerTz);
    void readQuotaHistory(start, request.through, 0, end, () => active).then(snapshots => {
      if (!active) return;
      const dataset = localQuotaDataset(snapshots, end);
      setArchive({ request, timeZone: viewerTz, snapshots, dataset: { ...dataset, historyStartMs: start, endMs: end } });
    }).catch(error => { if (active) setArchiveError(String(error)); });
    return () => { active = false; };
  }, [request, viewerTz]);

  const openDay = (day: string) => {
    if (!quota.status) return;
    setArchiveError("");
    setExportNotice("");
    setRequest({day, through: quota.status.historyCursor});
  };
  const returnLive = () => { setRequest(undefined); setArchiveError(""); setExportNotice(""); };
  const archiveDay = archive?.request === request && archive?.timeZone === viewerTz ? archive : undefined;
  const dataset = request ? archiveDay?.dataset : quota.dataset;
  const first = quota.status?.firstObservationAt;
  const earliest = first == null ? undefined : quotaDateKey(first, viewerTz);
  const recentFrom = quotaDateKey(quota.liveAt - historyWindowMs, viewerTz);
  const today = quotaDateKey(quota.liveAt, viewerTz);
  const historyControls = first != null && earliest && (request || first < quota.liveAt - historyWindowMs) ? {
    min: earliest, max: today, day: request?.day,
    onChoose: (day: string) => {
      if (request || day <= recentFrom) { openDay(day); return true; }
      return false;
    },
    onReturn: returnLive,
  } : undefined;

  const exportSelection = async (startMs: number, endMs: number) => {
    setExporting(true);
    setExportNotice("");
    try {
      const csv = quotaCsv(request ? archiveDay?.snapshots ?? [] : quota.snapshots, startMs, endMs);
      setExportNotice(!csv ? "选区内没有采集记录" : await saveQuotaCsv(csv) ? "已导出额度选区" : "已取消导出");
    } catch {
      setExportNotice("无法保存额度 CSV");
    } finally {
      setExporting(false);
    }
  };
  const renderAccountAction = (account: QuotaAccount, name: string) => {
    const { status } = quota;
    if (!status) return null;
    const provider = account.provider;
    const latest = status.latest.find(item => item.provider === provider);
    const active = latest?.reading ?? status.previousReadings?.[provider]?.reading;
    if (!active || `${provider}:${active.accountId}` !== account.id) return null;
    return <QuotaRefreshButton name={name} refresh={() => quota.check(provider)}
      lastAttemptAt={latest?.at ?? account.lastSuccessfulAtMs} lastSuccessAt={account.lastSuccessfulAtMs}
      failed={latest?.reading === null} automatic={status.enabled.includes(provider)}
      nextAt={status.nextCheckAt?.[provider]} busy={status.busy.includes(provider)} queued={status.queued?.includes(provider) ?? false} />;
  };

  return <div className="local-quota-page">
    {(quota.error||quota.status?.storageError)&&<p className="settings-error" role="alert">{quota.error||quota.status?.storageError}</p>}
    {exportNotice && <p className="quota-export-notice" role="status">{exportNotice}</p>}
    {dataset?.tracks.length ? <QuotaTimeline key={request?.day ?? "live"} dataset={dataset}
      liveAt={request ? undefined : quota.liveAt} historyControls={historyControls} timeZone={viewerTz}
      renderAccountAction={nativeClient && !request ? renderAccountAction : undefined}
      onExportSelection={nativeClient && !exporting ? exportSelection : undefined} embedded /> :
      <div className="quota-empty"><h2>AI 额度</h2>
        {request ? <>
          {archiveError ? <p role="alert">历史读取失败。{archiveError}</p> :
            <p role="status">{archiveDay ? "这一天没有有效额度读数" : "正在读取历史记录…"}</p>}
          {historyControls && <DatePicker value={request.day} min={historyControls.min} max={historyControls.max} onChange={openDay} timeZone={viewerTz} />}
          {nativeClient && !!archiveDay?.snapshots.length && <button className="tx-button" disabled={exporting}
            onClick={() => void exportSelection(archiveDay.dataset.historyStartMs!, archiveDay.dataset.endMs)}>导出当天 CSV</button>}
          <button className="tx-button" onClick={returnLive}>返回实时</button>
        </> : <>
          <p>尚无近期额度记录</p>
          {historyControls && <DatePicker value={today} min={historyControls.min} max={historyControls.max} onChange={openDay} timeZone={viewerTz} />}
          <button className="tx-button" onClick={onSources}>检测数据源</button>
        </>}
      </div>}
  </div>;
}
