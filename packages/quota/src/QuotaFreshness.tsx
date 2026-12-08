"use client";

import { useEffect, useState } from "react";
import { quotaSampleAge } from "./time";

/** Keep the age clock local so seconds do not trigger timeline renders. */
export default function QuotaFreshness({ sampledAt, timeZone }: { sampledAt?: number; timeZone?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (sampledAt === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [sampledAt]);
  const age = sampledAt === undefined ? "暂无采样" : quotaSampleAge(sampledAt, now);
  return <time className="quota-freshness" dateTime={sampledAt === undefined ? undefined : new Date(sampledAt).toISOString()}
    title={sampledAt === undefined ? "数据源尚无采样记录" : `最近采样：${new Date(sampledAt).toLocaleString("zh-CN", { hourCycle: "h23", timeZone })}`}>({age})</time>;
}
