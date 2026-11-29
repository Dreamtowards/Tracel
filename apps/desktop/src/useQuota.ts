import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {nativeClient} from "./native";
import {localQuotaDataset,type QuotaSnapshot,type QuotaStatus} from "@tracel/quota/local";

export function useQuota(active: boolean) {
  const [status,setStatus]=useState<QuotaStatus|null>(null);
  const [snapshots,setSnapshots]=useState<QuotaSnapshot[]>([]);
  const [error,setError]=useState("");
  const [now,setNow]=useState(Date.now);
  const revision=useRef(-1);
  const reload=useCallback(async()=>{
    const next=await invoke<QuotaStatus>("quota_status");
    setStatus(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    if(next.revision!==revision.current){
      const rows=await invoke<QuotaSnapshot[]>("quota_history",{since:Date.now()-30*86400000});
      setSnapshots(rows); revision.current=next.revision;
    }
    setError("");setNow(previous => Date.now()-previous >= 30000 ? Date.now() : previous);
  },[]);
  useEffect(()=>{
    if(!nativeClient || !active)return;
    let mounted=true;
    let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{try{await reload();}catch(e){if(mounted)setError(String(e));}finally{if(mounted)timer=setTimeout(poll,1500);}};
    void poll();return()=>{mounted=false;clearTimeout(timer);};
  },[reload,active]);
  const run=async(command:string,args:Record<string,unknown>)=>{
    setError("");try{setStatus(await invoke<QuotaStatus>(command,args));}catch(e){setError(String(e));}
  };
  const dataset=useMemo(()=>localQuotaDataset(snapshots,now),[snapshots,now]);
  return {status,error,dataset,check:(provider:string)=>run("quota_check",{provider}),enable:(provider:string,enabled:boolean)=>run("quota_enable",{provider,enabled})};
}
