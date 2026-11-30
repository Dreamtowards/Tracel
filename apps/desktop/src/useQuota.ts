import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {nativeClient} from "./native";
import {localQuotaDataset,type QuotaSnapshot,type QuotaStatus} from "@tracel/quota/local";

export const historyWindowMs = 30 * 86_400_000;
type HistoryPage = { snapshots: QuotaSnapshot[]; nextCursor: number };

export async function readQuotaHistory(since: number, through: number, after: number, until?: number, active = () => true) {
  const rows: QuotaSnapshot[] = [];
  while (after < through && active()) {
    const page = await invoke<HistoryPage>("quota_history", { since, after, through, until });
    if (page.nextCursor <= after || page.nextCursor > through) throw new Error("额度历史游标无效");
    for (const snapshot of page.snapshots) rows.push(snapshot);
    after = page.nextCursor;
  }
  return rows;
}

export function useQuota(active: boolean, loadHistory: boolean) {
  const [status,setStatus]=useState<QuotaStatus|null>(null);
  const [snapshots,setSnapshots]=useState<QuotaSnapshot[]>([]);
  const [error,setError]=useState("");
  const [now,setNow]=useState(Date.now);
  const cursor = useRef(0);
  const requestVersion = useRef(0);
  const updateStatus = useCallback((next: QuotaStatus) => {
    setStatus(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
  }, []);
  useEffect(()=>{
    if(!nativeClient || !active)return;
    let mounted=true;
    let timer:ReturnType<typeof setTimeout>;
    const poll = async () => {
      const version = requestVersion.current;
      try {
        const next = await invoke<QuotaStatus>("quota_status");
        if (!mounted) return;
        if (version === requestVersion.current) updateStatus(next);
        const since = Date.now() - historyWindowMs;
        if (loadHistory && next.historyCursor > cursor.current) {
          const snapshots = await readQuotaHistory(since, next.historyCursor, cursor.current, undefined, () => mounted);
          if (!mounted) return;
          cursor.current = next.historyCursor;
          setSnapshots(previous => [...previous, ...snapshots].filter(row => row.at >= since));
          setNow(Date.now());
        }
        if (version === requestVersion.current) setError("");
        setNow(previous => Date.now() - previous >= 30_000 ? Date.now() : previous);
      } catch (e) {
        if (mounted && version === requestVersion.current) setError(String(e));
      } finally {
        if (mounted) timer = setTimeout(poll, 1500);
      }
    };
    void poll();return()=>{mounted=false;clearTimeout(timer);};
  },[active, loadHistory, updateStatus]);
  const run=async(command:string,args:Record<string,unknown>)=>{
    const version = ++requestVersion.current;
    setError("");
    try {
      const next = await invoke<QuotaStatus>(command, args);
      if (version === requestVersion.current) {
        requestVersion.current++;
        updateStatus(next);
      }
    } catch (e) {
      if (version === requestVersion.current) {
        requestVersion.current++;
        setError(String(e));
      }
    }
  };
  const dataset = useMemo(() => localQuotaDataset(snapshots, Date.now()), [snapshots]);
  return {status,error,dataset,snapshots,liveAt:now,check:(provider:string)=>run("quota_check",{provider}),enable:(provider:string,enabled:boolean)=>run("quota_enable",{provider,enabled})};
}
