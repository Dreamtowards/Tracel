"use client";

import dynamic from "next/dynamic";

const WorldTimeWeb = dynamic(() => import("./WorldTimeWeb"), {
  ssr: false,
  loading: () => <p style={{ padding: 24 }}>正在打开世界时间…</p>,
});

export default function WorldTimeDemo() {
  return <WorldTimeWeb />;
}
