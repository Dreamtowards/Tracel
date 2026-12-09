import { useEffect, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { quotaTimeLeft } from "@tracel/quota/model";
import { quotaSampleAge } from "@tracel/quota/time";
import { InfoTip, TooltipProvider } from "@tracel/timeline/desktop/components/ui/InfoTip";

type Schedule = {
  lastAttemptAt?: number;
  lastSuccessAt?: number;
  failed: boolean;
  automatic: boolean;
  nextAt?: number;
  busy: boolean;
  queued: boolean;
};

function RefreshTiming({ lastAttemptAt, lastSuccessAt, failed, automatic, nextAt, busy, queued }: Schedule) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const next = queued ? "已排队" : busy ? "刷新中" : !automatic ? "自动刷新已关闭"
    : nextAt === undefined || nextAt <= now ? "等待自动刷新"
      : `下次自动刷新 · ${nextAt - now < 60_000 ? `${Math.ceil((nextAt - now) / 1000)}秒` : quotaTimeLeft(nextAt, now)}后`;
  return <>
    <p>{lastAttemptAt === undefined ? "尚未刷新" : `上次刷新 · ${quotaSampleAge(lastAttemptAt, now)}${failed ? " · 失败" : ""}`}</p>
    {failed && lastSuccessAt !== undefined && <p>上次成功 · {quotaSampleAge(lastSuccessAt, now)}</p>}
    <p>{next}</p>
  </>;
}

export default function QuotaRefreshButton({ name, refresh, ...schedule }: Schedule & { name: string; refresh: () => Promise<void> }) {
  const [pending, setPending] = useState(false);
  const busy = pending || schedule.busy || schedule.queued;
  const Icon = busy && !schedule.queued ? LoaderCircle : RefreshCw;
  const label = `刷新 ${name} 额度`;
  return <TooltipProvider delayDuration={150}>
    <InfoTip label={label} trigger={<button type="button" className="quota-refresh-button" aria-label={label}
      aria-disabled={busy} aria-busy={busy} onClick={async () => {
        if (busy) return;
        setPending(true);
        try { await refresh(); } finally { setPending(false); }
      }}><Icon size={13} aria-hidden="true" /></button>}>
      <RefreshTiming {...schedule} busy={busy} />
    </InfoTip>
  </TooltipProvider>;
}
