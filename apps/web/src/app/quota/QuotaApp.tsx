"use client";
import { useEffect, useState } from "react";
import type { Capture } from "@tracel/timeline";
import { useDesktopTheme } from "@tracel/timeline/desktop/DesktopExplorer";
import QuotaTimeline from "@tracel/quota";
import { quotaDemoSource } from "../../quota/demo";
import { quotaCapture, type QuotaDataset, type QuotaDataSource } from "@tracel/quota/model";
import "@tracel/quota/styles.css";

export default function QuotaApp({ source = quotaDemoSource }: { source?: QuotaDataSource }) {
  const [loaded, setLoaded] = useState<{ dataset: QuotaDataset; capture: Capture } | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    source.load().then(dataset => { if (!cancelled) { setLoaded({ dataset, capture: quotaCapture(dataset) }); setError(""); } })
      .catch(() => { if (!cancelled) setError("额度历史读取失败，请重试。"); });
    return () => { cancelled = true; };
  }, [source, attempt]);
  if (!loaded) return <div className="quota-loading"><h1>Quota</h1><p role="status">{error || "正在加载…"}</p>{error && <button onClick={() => { setError(""); setAttempt(value => value + 1); }}>重新读取</button>}</div>;
  return <WebQuota key={attempt} dataset={loaded.dataset} />;
}


function WebQuota({dataset}: {dataset: QuotaDataset}) {
  useDesktopTheme("#d4d4d8", 100, "zh-CN");
  return <QuotaTimeline dataset={dataset} />;
}
