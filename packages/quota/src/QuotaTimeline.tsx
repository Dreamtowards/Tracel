"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowRight, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Clock3, CreditCard, Download, Eraser, Focus, Hand, Info, MousePointer2, PanelRightOpen, Pencil, Radio, RefreshCw, RotateCcw, TriangleAlert, X, ZoomIn } from "lucide-react";
import { I18nProvider, MetricOverview, Timeline, clampRange, constrainOverviewRange, metricSampleAt, type Capture, type MetricKey, type MetricSample, type Range } from "@tracel/timeline/core";
import DatePicker from "@tracel/timeline/desktop/DatePicker";
import { ContextMenu, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator, ContextMenuTrigger } from "@tracel/timeline/desktop/components/ui/ContextMenu";
import { InfoTip, TooltipProvider } from "@tracel/timeline/desktop/components/ui/InfoTip";
import { accountStatus, quotaBalanceLabel, quotaCapture, quotaCreditExpiryHue, quotaKey, quotaPlanName, quotaResetUrgency, quotaTimeLeft, quotaTrackName, quotaTrackTitle, quotaValue, type QuotaAccount, type QuotaDataset, type QuotaTrack } from "./model";
import { quotaStatistics } from "./statistics";
import { quotaAccountNotice, quotaDateKey, quotaDayRange, quotaDuration, quotaRangeLabel, quotaResetCreditDescription } from "./time";
import QuotaFreshness from "./QuotaFreshness";
import { QuotaDisplaySettings, type QuotaDisplayToggle } from "./QuotaDisplaySettings";
import { QUOTA_ACCOUNT_ORDER_KEY, QUOTA_LANE_ORDER_KEY, applyQuotaOrder, readAccountOrder, readLaneOrder } from "./order";
import {quotaDisplayFrame,quotaDisplayMetrics,quotaOverviewMarkers,quotaNavigationBounds,quotaPreviousResets,quotaViewport,type QuotaEstimateCount,type QuotaInterpolation} from "./display";
import { addDaysToDateKey } from "@tracel/timeline/time-zone";
import "@tracel/timeline/styles.css";
import "@tracel/timeline/desktop.css";
import "./quota.css";

const palette = { background: "#161619", grid: "#222227", divider: "#232328", group: "#1c1c20", focus: "#d4d4d814", selection: "#d4d4d8", text: "#ededf0", muted: "#8b8b96" };
const appearance = { padding: 3, backgroundHeight: 16, contextOpacity: 72, durationLabels: true, currentTime: false };
const presets = [{ label: "1 小时", seconds: 3600 }, { label: "1 天", seconds: 86400 }, { label: "7 天", seconds: 7 * 86400 }, { label: "30 天", seconds: 30 * 86400 }];
const messages = { "Sample": "采样", "TRACKS": "额度轨道", "Capture date": "日期", "Choose capture date": "选择日期", "Overview time range": "总览时间范围", "Scroll to zoom overview; Shift-scroll to pan": "滚轮缩放总览跨度；Shift + 滚轮或中键拖动平移总览" };
const noFocus = () => {};
const fillDirectionKey = "quota.lane-fill-direction";
const markerCaptionMaxSpan = 7 * 86400;
const accountDisplayKey = "quota.account-display";
const TRACK_COLOR_PRESETS = ["#aebfff", "#7da2f7", "#9ad5b5", "#f2c98a", "#f5a6a6", "#c4b5fd", "#7dd3fc", "#e4e4e7"];
export type QuotaAccountDisplay = { name?: string; showIdentity?: boolean };
export type QuotaTrackDisplay = { name?: string; color?: string };
export type QuotaHistoryControls = { min: string; max: string; day?: string; onChoose: (day: string) => boolean; onReturn: () => void };
export type QuotaTimelineOptions = {
  embedded?: boolean;
  /** Show the top-right display settings button. Defaults to `embedded`. */
  showDisplaySettings?: boolean;
  /** Emit Tauri `data-tauri-drag-region` attributes on the toolbar. Defaults to `true`. */
  dragRegion?: boolean;
  historyControls?: QuotaHistoryControls;
  timeZone?: string;
  /** Optional host controls placed in the top-right toolbar area (left of info/modes/settings). */
  headerEndExtra?: ReactNode;
  /** Optional custom empty state when `dataset.tracks` is empty. */
  renderEmpty?: () => ReactNode;
  onExportSelection?: (startMs: number, endMs: number) => void;
  renderAccountAction?: (account: QuotaAccount, name: string) => ReactNode;
  /** Controlled account display overrides keyed by account ID. Disables localStorage fallback when set. */
  accountDisplay?: Readonly<Record<string, QuotaAccountDisplay>>;
  /** Callback for host-persisted account display edits (e.g. backend PATCH). Disables localStorage fallback when set. */
  onUpdateAccountDisplay?: (accountId: string, change: QuotaAccountDisplay) => void | Promise<void>;
  /** Controlled track display overrides (name/color) keyed by track ID. */
  trackDisplay?: Readonly<Record<string, QuotaTrackDisplay>>;
  /** Callback for host-persisted track display edits (e.g. backend PATCH). Enables track rename context menu when set. */
  onUpdateTrackDisplay?: (trackId: string, change: QuotaTrackDisplay) => void | Promise<void>;
  /** Controlled account order (account IDs). Disables localStorage fallback when set with `onReorderAccounts`. */
  accountOrder?: readonly string[];
  /** Callback for host-persisted account reordering (e.g. backend PATCH sortOrder). */
  onReorderAccounts?: (accountIds: string[]) => void | Promise<void>;
  /** Controlled lane order keyed by account ID. Disables localStorage fallback when set with `onReorderLanes`. */
  laneOrder?: Readonly<Record<string, readonly string[]>>;
  /** Callback for host-persisted lane reordering within an account. */
  onReorderLanes?: (accountId: string, trackIds: string[]) => void | Promise<void>;
  /** Disable drag-to-reorder (e.g. read-only shared view). Defaults to `true`. */
  reorderable?: boolean;
  /** Optional manual refresh callback; renders a refresh button beside "跟随". */
  onRefresh?: () => void | Promise<void>;
  /** Spins and disables the toolbar refresh button while loading. */
  refreshing?: boolean;
  /** Controlled left track rail width (px). */
  labelWidth?: number;
  /** Called when the user finishes resizing the left track rail. */
  onLabelWidthChange?: (width: number) => void | Promise<void>;
};

type RenameTarget =
  | { kind: "account"; item: QuotaAccount; baseName: string }
  | { kind: "track"; item: QuotaTrack; baseName: string };

function readAccountDisplay(): Map<string, QuotaAccountDisplay> {
  try {
    const parsed: Record<string, QuotaAccountDisplay> = JSON.parse(localStorage.getItem(accountDisplayKey) ?? "{}");
    return new Map(Object.entries(parsed).flatMap(([id, value]) => {
      if (!value || typeof value !== "object") return [];
      return [[id, {
        name: typeof value.name === "string" ? value.name.slice(0, 80) : undefined,
        showIdentity: value.showIdentity === true,
      }]];
    }));
  } catch { return new Map(); }
}
function useDisplayOption(key: string, initial: boolean) {
  const [value,setValue]=useState(()=>{try {const saved=localStorage.getItem(key);return saved===null?initial:saved==="true";}catch{return initial;}});
  useEffect(()=>{try{localStorage.setItem(key,String(value));}catch{/* Optional preference storage. */}},[key,value]);
  return [value,setValue] as const;
}

export default function QuotaTimeline({
  dataset, liveAt = dataset.endMs, renderEmpty, trackDisplay,
  accountOrder: controlledAccountOrder, onReorderAccounts: onReorderAccountsProp,
  laneOrder: controlledLaneOrder, onReorderLanes: onReorderLanesProp,
  reorderable = true,
  ...options
}: { dataset: QuotaDataset; liveAt?: number } & QuotaTimelineOptions) {
  const isAccountOrderControlled = controlledAccountOrder !== undefined || onReorderAccountsProp !== undefined;
  const isLaneOrderControlled = controlledLaneOrder !== undefined || onReorderLanesProp !== undefined;
  const [localAccountOrder, setLocalAccountOrder] = useState<string[]>(() => (isAccountOrderControlled ? [] : readAccountOrder()));
  const [localLaneOrder, setLocalLaneOrder] = useState<Record<string, string[]>>(() => (isLaneOrderControlled ? {} : readLaneOrder()));
  const effectiveAccountOrder = isAccountOrderControlled ? (controlledAccountOrder ?? []) : localAccountOrder;
  const effectiveLaneOrder = isLaneOrderControlled ? (controlledLaneOrder ?? {}) : localLaneOrder;
  useEffect(() => {
    if (isAccountOrderControlled) return;
    try { localStorage.setItem(QUOTA_ACCOUNT_ORDER_KEY, JSON.stringify(localAccountOrder)); }
    catch { /* Optional preference storage. */ }
  }, [isAccountOrderControlled, localAccountOrder]);
  useEffect(() => {
    if (isLaneOrderControlled) return;
    try { localStorage.setItem(QUOTA_LANE_ORDER_KEY, JSON.stringify(localLaneOrder)); }
    catch { /* Optional preference storage. */ }
  }, [isLaneOrderControlled, localLaneOrder]);
  const baseTrackNames = useMemo(
    () => new Map(dataset.tracks.map(track => [track.id, track.name])),
    [dataset.tracks],
  );
  const orderedDataset = useMemo(() => {
    const ordered = applyQuotaOrder(dataset, effectiveAccountOrder, effectiveLaneOrder);
    if (!trackDisplay) return ordered;
    let changed = false;
    const tracks = ordered.tracks.map(track => {
      const override = trackDisplay[track.id];
      if (!override) return track;
      const name = override.name ? override.name : track.name;
      const color = override.color ? override.color : track.color;
      if (name === track.name && color === track.color) return track;
      changed = true;
      return { ...track, name, color };
    });
    return changed ? { ...ordered, tracks } : ordered;
  }, [dataset, effectiveAccountOrder, effectiveLaneOrder, trackDisplay]);
  const onReorderAccounts = useCallback((groupIds: string[]) => {
    const nextIds = groupIds.map((id) => (id.startsWith("account:") ? id.slice("account:".length) : id));
    if (onReorderAccountsProp) {
      void onReorderAccountsProp(nextIds);
      return;
    }
    if (controlledAccountOrder !== undefined) return;
    setLocalAccountOrder(nextIds);
  }, [onReorderAccountsProp, controlledAccountOrder]);
  const onReorderLanes = useCallback((groupId: string, trackIds: string[]) => {
    const accountId = groupId.startsWith("account:") ? groupId.slice("account:".length) : groupId;
    if (onReorderLanesProp) {
      void onReorderLanesProp(accountId, trackIds);
      return;
    }
    if (controlledLaneOrder !== undefined) return;
    setLocalLaneOrder((previous) => ({ ...previous, [accountId]: trackIds }));
  }, [onReorderLanesProp, controlledLaneOrder]);
  const recorded = useMemo(() => quotaCapture(orderedDataset), [orderedDataset]);
  const capture = useMemo(() => {
    const end = Math.max(recorded.bounds.start + 1, (liveAt - orderedDataset.startMs) / 1000);
    if (end === recorded.bounds.end) return recorded;
    return { ...recorded, bounds: { ...recorded.bounds, end },
      initialView: { start: Math.max(recorded.bounds.start, end - 86400), end } };
  }, [orderedDataset.startMs, liveAt, recorded]);
  if (!orderedDataset.tracks.length) {
    return renderEmpty
      ? <>{renderEmpty()}</>
      : <div className="quota-empty"><h2>AI 额度</h2><p>尚无额度记录。可在数据源的 AI 工具分类中立即检测，或开启每五分钟采集。</p></div>;
  }
  return <I18nProvider locale="zh-CN" messages={messages}><QuotaExplorer dataset={orderedDataset} capture={capture} recorded={recorded} baseTrackNames={baseTrackNames} trackDisplay={trackDisplay} onReorderAccounts={reorderable ? onReorderAccounts : undefined} onReorderLanes={reorderable ? onReorderLanes : undefined} {...options} /></I18nProvider>;
}

function QuotaExplorer({
  dataset, capture, recorded, embedded = false, showDisplaySettings, dragRegion = true,
  historyControls, headerEndExtra, onExportSelection, timeZone, renderAccountAction,
  accountDisplay, onUpdateAccountDisplay, trackDisplay, onUpdateTrackDisplay, baseTrackNames,
  onReorderAccounts, onReorderLanes, onRefresh, refreshing = false,
  labelWidth, onLabelWidthChange,
}: {
  dataset: QuotaDataset;
  capture: Capture;
  recorded: Capture;
  baseTrackNames: ReadonlyMap<string, string>;
  onReorderAccounts?: (groupIds: string[]) => void;
  onReorderLanes?: (groupId: string, trackIds: string[]) => void;
} & Omit<QuotaTimelineOptions, "renderEmpty">) {
  const isAccountDisplayControlled = accountDisplay !== undefined || onUpdateAccountDisplay !== undefined;
  const [localAccountDisplay, setLocalAccountDisplay] = useState<Map<string, QuotaAccountDisplay>>(
    () => (isAccountDisplayControlled ? new Map() : readAccountDisplay()),
  );
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [draftName, setDraftName] = useState("");
  const renameDialog = useRef<HTMLDialogElement>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  const effectiveAccountDisplay = useMemo(() => {
    if (accountDisplay !== undefined) return new Map(Object.entries(accountDisplay));
    if (onUpdateAccountDisplay !== undefined) return new Map<string, QuotaAccountDisplay>();
    return localAccountDisplay;
  }, [accountDisplay, onUpdateAccountDisplay, localAccountDisplay]);
  const updateAccount = useCallback((id: string, change: QuotaAccountDisplay) => {
    if (onUpdateAccountDisplay) {
      void onUpdateAccountDisplay(id, change);
      return;
    }
    if (accountDisplay !== undefined) return;
    setLocalAccountDisplay(previous => new Map(previous).set(id, { ...previous.get(id), ...change }));
  }, [onUpdateAccountDisplay, accountDisplay]);
  useEffect(() => {
    if (isAccountDisplayControlled) return;
    try { localStorage.setItem(accountDisplayKey, JSON.stringify(Object.fromEntries(localAccountDisplay))); }
    catch { /* Session-only when storage is unavailable. */ }
  }, [isAccountDisplayControlled, localAccountDisplay]);
  useEffect(() => {
    if (renameTarget && !renameDialog.current?.open) {
      renameDialog.current?.showModal();
      renameInput.current?.select();
    }
  }, [renameTarget]);
  const displayName = (account: QuotaAccount) => {
    const options = effectiveAccountDisplay.get(account.id);
    const name = options?.name || account.name;
    return options?.showIdentity === true && account.identity ? `${name} · ${account.identity}` : name;
  };
  const fullName = (account: QuotaAccount) => [displayName(account), quotaPlanName(account.plan)].filter(Boolean).join(" ");
  const showSettingsButton = showDisplaySettings ?? embedded;
  const dragAttr = dragRegion ? "" : undefined;
  const historical = Boolean(historyControls?.day);
  const [futurePreference,setShowFuture]=useDisplayOption("quota.show-future-resets",true);
  const showFuture = futurePreference && !historical;
  const [estimateCount, setEstimateCount] = useState<QuotaEstimateCount>(() => {
    try {
      const saved = localStorage.getItem("quota.five-hour-estimate-count");
      if (saved === "0" || (saved === null && localStorage.getItem("quota.show-five-hour-estimates") === "false")) return 0;
      if (saved === "1") return 1;
    } catch { /* Available for this session when storage fails. */ }
    return 6;
  });
  useEffect(() => {
    try { localStorage.setItem("quota.five-hour-estimate-count", String(estimateCount)); }
    catch { /* Available for this session when storage fails. */ }
  }, [estimateCount]);
  const [connectGaps,setConnectGaps]=useDisplayOption("quota.connect-gaps",false);
  const [showPeriodBadges, setShowPeriodBadges] = useDisplayOption("quota.show-track-period-badges", true);
  const [showWeekDividers, setShowWeekDividers] = useDisplayOption("quota.show-week-dividers", true);
  const [showAxisWeekdays, setShowAxisWeekdays] = useDisplayOption("quota.show-axis-weekdays", false);
  const displayToggles: QuotaDisplayToggle[] = [
    { label: "显示未来重置", checked: showFuture, onChange: setShowFuture, disabled: historical },
    { label: "显示周一分隔线", checked: showWeekDividers, onChange: setShowWeekDividers },
    { label: "在日期刻度上显示星期", checked: showAxisWeekdays, onChange: setShowAxisWeekdays },
    { label: "显示周期徽章", checked: showPeriodBadges, onChange: setShowPeriodBadges },
  ];
  const [interpolation,setInterpolation]=useState<QuotaInterpolation>(()=>{try{const saved=localStorage.getItem("quota.interpolation");return saved==="step"||saved==="smooth"?saved:"linear";}catch{return "linear";}});
  useEffect(()=>{try{localStorage.setItem("quota.interpolation",interpolation);}catch{/* Optional preference storage. */}},[interpolation]);
  const plot = useMemo(() => quotaDisplayMetrics(dataset, recorded, connectGaps, interpolation), [dataset, recorded, connectGaps, interpolation]);
  const frame = useMemo(() => quotaDisplayFrame(dataset, capture, showFuture, plot, estimateCount), [dataset, capture, showFuture, plot, estimateCount]);
  const [following, setFollowing] = useState(!historical);
  const [requestedView, setRequestedView] = useState(historical ? capture.bounds : capture.initialView ?? capture.bounds);
  const [requestedOverview, setRequestedOverview] = useState<Range>();
  const bounds = useMemo(() => quotaNavigationBounds(frame.bounds, showFuture, following ? undefined : requestedView, requestedOverview),
    [frame.bounds, showFuture, following, requestedView, requestedOverview]);
  const timelineData = useMemo(() => bounds === frame.bounds ? frame : { ...frame, bounds }, [frame, bounds]);
  const view = useMemo(() => quotaViewport(requestedView, bounds, capture.bounds.end, following, showFuture),
    [requestedView, bounds, capture.bounds.end, following, showFuture]);
  const [initialOverview] = useState(frame.bounds);
  const overviewRange = requestedOverview ?? initialOverview;
  const overviewBounds = useMemo(() => constrainOverviewRange(overviewRange, view, bounds), [overviewRange, view, bounds]);
  const [inspector, setInspector] = useState(false);
  const [selection, setSelection] = useState<Range | null>(null);
  const [selectedMetric, setMetric] = useState<MetricKey>(quotaKey(dataset.tracks[0].id));
  const track = dataset.tracks.find(item => quotaKey(item.id) === selectedMetric) ?? dataset.tracks[0];
  const metric = quotaKey(track.id);
  const overviewMarkers = useMemo(() => quotaOverviewMarkers(dataset, timelineData, metric), [dataset, timelineData, metric]);
  const [mode, setMode] = useState<"select" | "pan">("pan");
  const [fillDirection, setFillDirection] = useState<"horizontal" | "vertical">(() => {
    try { return localStorage.getItem(fillDirectionKey) === "vertical" ? "vertical" : "horizontal"; }
    catch { return "horizontal"; }
  });
  useEffect(() => {
    try { localStorage.setItem(fillDirectionKey, fillDirection); }
    catch { /* The setting still works when browser storage is unavailable. */ }
  }, [fillDirection]);
  const timelineAppearance=useMemo(()=>({...appearance,currentTime:showFuture}),[showFuture]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const historyDays = Math.round((capture.bounds.end - capture.bounds.start) / 86400);
  const sourceSampledAt = useMemo(() => dataset.latestSuccessMs ?? dataset.samples.reduce<number | undefined>((latest, sample) =>
    Number.isFinite(sample.at) && (latest === undefined || sample.at > latest) ? sample.at : latest, undefined), [dataset.samples, dataset.latestSuccessMs]);
  const account = dataset.accounts.find(item => item.id === track.accountId)!;
  const range = selection ?? view;
  // Settle statistics separately so drawing stays responsive during continuous zoom.
  const [statsRange, setStatsRange] = useState(range);
  useEffect(() => { const timer = setTimeout(() => setStatsRange(range), 100); return () => clearTimeout(timer); }, [range]);
  const stats = useMemo(() => quotaStatistics(capture, metric, statsRange), [capture, metric, statsRange]);
  // Current balances stay tied to the source's latest reading while browsing history.
  const currentReadings = useMemo(() => new Map(dataset.tracks.map(item => [item.id,
    metricSampleAt(capture, capture.bounds.end - .001, quotaKey(item.id)),
  ])), [capture, dataset.tracks]);
  const currentTrackReading = currentReadings.get(track.id);
  const latest = useMemo(() => {
    for (let index = capture.metrics.length - 1; index >= 0; index--)
      if (capture.metrics[index].values?.[metric] != null) return capture.metrics[index];
    return null;
  }, [capture, metric]);
  const effectiveEndMs = dataset.startMs + capture.bounds.end * 1000;
  const previousResets = useMemo(() => quotaPreviousResets(dataset), [dataset]);
  const currentResets = useMemo(() => new Map(dataset.resets.filter(reset => reset.kind === "projected").map(reset => [reset.trackId, reset])), [dataset.resets]);
  const dateFormatter = useMemo(() => new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone,
  }), [timeZone]);
  const originMs = Date.parse(capture.epoch);
  const date = useCallback((seconds: number) => dateFormatter.format(originMs + seconds * 1000), [dateFormatter, originMs]);
  const formatSample = useCallback((key: MetricKey, sample: MetricSample | null) => {
    const item = dataset.tracks.find(track => quotaKey(track.id) === key)!;
    const value = sample?.values?.[key] ?? null;
    const estimateLabel = sample?.gapEstimate ? "缺采估算 · " : sample?.estimated ? "插值估算 · " : "";
    return `${value === null ? "缺采 · 此时没有有效读数" : `${estimateLabel}剩余 ${quotaValue(value, item)}`}${value !== null && item.capacity ? `\n${Math.round(value / 100 * item.capacity).toLocaleString("zh-CN")} / ${item.capacity.toLocaleString("zh-CN")} ${item.capacityUnit}` : ""}`;
  }, [dataset.tracks]);
  const changeView = useCallback((next: Range) => { setFollowing(false); setRequestedView(clampRange(next, bounds)); }, [bounds]);
  const preset = (seconds: number) => { changeView({ start: view.end - seconds, end: view.end }); setSelection(null); };
  const dateValue = historyControls?.day ?? quotaDateKey(originMs + view.start * 1000, timeZone);
  const firstDate = historyControls?.min ?? quotaDateKey(originMs + bounds.start * 1000, timeZone);
  const viewLastDate = quotaDateKey(originMs + bounds.end * 1000 - 1, timeZone);
  const lastDate = historical ? historyControls!.max : viewLastDate;
  const chooseDate = (value: string) => {
    if (historyControls?.onChoose(value)) return;
    changeView(quotaDayRange(value, capture.epoch, bounds, timeZone));
    setSelection(null);
  };
  const shiftDate = (offset: number) => chooseDate(addDaysToDateKey(dateValue, offset));
  const span = view.end - view.start;
  const delta = stats.change === null ? "—" : `${stats.change > 0 ? "+" : ""}${stats.change.toFixed(1)} ${track.unit === "%" ? "个百分点" : track.unit}`;
  const missingSeconds = stats.elapsedSeconds * (1 - stats.coverage);
  const futureSeconds=Math.max(0,statsRange.end-Math.max(statsRange.start,capture.bounds.end));
  const exportSelected = selection && onExportSelection ? () => onExportSelection(
    Math.round(originMs + selection.start * 1000),
    Math.round(originMs + Math.min(selection.end, capture.bounds.end) * 1000),
  ) : undefined;
  const resetBadge = (track: QuotaTrack) => {
    if (historical) return null;
    const previous = previousResets.get(track.id);
    const reset = previous ?? currentResets.get(track.id);
    if (!reset || (!previous && reset.at < effectiveEndMs)) return null;
    const remaining = reset.at > now ? quotaTimeLeft(reset.at, now) : undefined;
    const resetTime = date((reset.at - originMs) / 1000);
    const label = previous ? `上次 · ${remaining ?? resetTime}` : remaining ?? "待重置";
    const description = previous ? `上次报告的重置时间 ${resetTime} · 采样于 ${date((previous.sampledAt - originMs) / 1000)} · 等待新读数确认`
      : `预计重置 ${resetTime}${remaining ? ` · 剩余 ${remaining}` : " · 等待新读数确认"}`;
    const urgency = previous ? 0 : quotaResetUrgency(reset.at, now, track.cycleMs);
    return <span className="quota-badge quota-reset-badge quota-deadline-muted"
      style={urgency > 0 ? { "--quota-urgency": `${Math.round(urgency * 100)}%`, "--quota-reset-hue": 34 - 31 * urgency } as CSSProperties : undefined}
      title={description} aria-label={description}><RotateCcw size={10} />{label}</span>;
  };
  const selectedResetBadge = inspector ? resetBadge(track) : null;
  const resetCreditsBadge = (item: QuotaAccount) => {
    if (historical) return null;
    if (item.resetsRemaining === undefined) return null;
    const expiresAt = item.resetsRemaining > 0 ? item.resetExpiresAtMs : undefined;
    const remaining = expiresAt === undefined ? null : expiresAt > now ? quotaTimeLeft(expiresAt, now) : "已过期";
    const description = quotaResetCreditDescription(item, at => date((at - dataset.startMs) / 1000));
    return <span className={`quota-badge quota-reset-count ${expiresAt === undefined ? "quota-deadline-muted" : "quota-credit-expiring"}`}
      style={expiresAt === undefined ? undefined : { "--quota-credit-hue": quotaCreditExpiryHue(expiresAt, now) } as CSSProperties}
      title={description} aria-label={description}><CreditCard size={10} />{item.resetsRemaining}{remaining && <span className="quota-expiry-time">· {remaining}</span>}</span>;
  };
  const statusBadge = (item: QuotaAccount) => item.status === "enabled" ? null
    : <span className={`quota-badge quota-status quota-status-${item.status}`}>{accountStatus[item.status]}</span>;
  const freshnessBadge = (item: QuotaAccount) => {
    if (historical) return null;
    const notice = quotaAccountNotice(item, dataset.samplePeriodSeconds, Math.max(now, effectiveEndMs));
    if (!notice) return null;
    const timestamp = new Date(notice.at);
    const title = `${notice.failed ? "最近一次检测失败" : "额度采样已过期"} · 上次采样 ${timestamp.toLocaleString("zh-CN", { hourCycle: "h23", timeZone })}`;
    const Icon = notice.failed ? TriangleAlert : Clock3;
    return <time className="quota-badge quota-account-age" dateTime={timestamp.toISOString()} title={title} aria-label={title}>
      <Icon size={10} aria-hidden="true" />{notice.label}
    </time>;
  };
  const informationTip = <div className="quota-info">
    <button className="tx-icon-button" aria-label="页面信息" aria-describedby="quota-info-content"><Info size={15} /></button>
    <div className="quota-info-content" id="quota-info-content" role="tooltip">
      <p>{dataset.mode === "demo" ? "所有账号、套餐和读数均为模拟，未连接真实账号。" : dataset.label}</p>
      <p>{historyDays} 天历史 · 每 {dataset.samplePeriodSeconds / 60} 分钟采样 · {dataset.accounts.length} 个账号 · {dataset.tracks.length} 条额度</p>
      <p>默认拖动平移；滚轮缩放，切换选区图标后拖动选择，Esc 清除。</p>
      <p>在总览上滚轮缩放总览跨度，Shift + 滚轮或中键拖动平移；主图选中的时段保持不变。</p>
      <p>“跟随”使时间轴停留在最新记录；手动浏览历史时暂停。</p>
      <p>循环箭头标记自动重置，卡片标记重置卡到期。悬停查看具体时间。</p>
      <p>留空表示缺采。折线图底部的红色小竖线表示采集失败，悬停查看原因。{sourceSampledAt === undefined ? "暂无采样" : `最近采样于 ${date((sourceSampledAt - originMs) / 1000)}`}。</p>
      <p>浅色短虚线标出已知重置后各五小时窗口的结束时间。按同组的周剩余比例计算并向上取整，最多推估到本周重置前。满周按经验估算：Codex 约 6 个满载窗口，Antigravity 的 Gemini 组约 4 个、Claude／GPT 组约 2 个。{showSettingsButton ? "可在右上角显示设置中调整。" : "可在时间轴右键菜单中调整。"}</p>
      <p>插值仅用于显示，悬停标注估算；不改变剩余余额、范围统计或数据库。</p>
    </div>
  </div>;
  const renderTrackAction = useMemo(() => {
    if (!renderAccountAction || historical) return undefined;
    return (row: { id: string; kind: string }) => {
      const item = row.kind === "group" && dataset.accounts.find(account => `account:${account.id}` === row.id);
      return item ? renderAccountAction(item, displayName(item)) : null;
    };
  }, [renderAccountAction, historical, dataset.accounts, effectiveAccountDisplay]);
  const renderTrackLabel = useCallback((row: { id: string; kind: string }) => {
    const item = row.kind === "group" ? dataset.accounts.find(account => `account:${account.id}` === row.id) : undefined;
    if (item) {
      const plan = quotaPlanName(item.plan);
      return <ContextMenu><ContextMenuTrigger asChild><span className="quota-account-label" onContextMenu={event => event.stopPropagation()}>
        <span className="quota-provider-icon" data-provider={item.provider.toLowerCase()} aria-hidden="true" />
        <span className="quota-account-name" title={displayName(item)}>{displayName(item)}</span>
        {plan && <span className="quota-badge quota-plan-badge" title={plan}>{plan}</span>}
        {statusBadge(item)}{freshnessBadge(item)}{resetCreditsBadge(item)}
      </span></ContextMenuTrigger>
      <ContextMenuContent className="quota-context-menu quota-account-menu" onClick={event => event.stopPropagation()}>
        <ContextMenuItem onSelect={() => {
          setDraftName(effectiveAccountDisplay.get(item.id)?.name ?? item.name);
          setRenameTarget({ kind: "account", item, baseName: item.name });
        }}><Pencil size={14} />重命名账号</ContextMenuItem>
        {item.identity && <ContextMenuCheckboxItem checked={effectiveAccountDisplay.get(item.id)?.showIdentity === true}
          onCheckedChange={showIdentity => updateAccount(item.id, { showIdentity })}>显示账号身份</ContextMenuCheckboxItem>}
      </ContextMenuContent></ContextMenu>;
    }
    const lane = dataset.tracks.find(item => item.id === row.id)!;
    const reading = currentReadings.get(row.id);
    const recent = reading?.values?.[quotaKey(row.id)] ?? null;
    const previous = recent === null ? lane.lastReading : undefined;
    const value = previous?.remaining ?? recent;
    const sampledAt = reading ? Math.round(originMs + reading.time * 1_000) : undefined;
    const amount = previous?.balance ?? (lane.lastReading?.at === sampledAt ? lane.lastReading?.balance : undefined);
    const fill = recent !== null && lane.unit === "%" ? Math.max(0, Math.min(100, recent)) : 0;
    const readingTitle = previous ? `上次剩余 ${quotaValue(value, lane)} · 采样于 ${date((previous.at - originMs) / 1000)}`
      : value === null ? "暂无有效读数" : `剩余 ${quotaValue(value, lane)} · 采样于 ${date(reading!.time)}`;
    const title = showPeriodBadges ? quotaTrackTitle(lane) : { name: quotaTrackName(lane), badge: undefined };
    const laneContent = <span className="quota-lane-label" onContextMenu={onUpdateTrackDisplay ? event => event.stopPropagation() : undefined}>
      {fill > 0 && <span className={`quota-lane-fill quota-lane-fill-${fillDirection}`} aria-hidden="true" style={{ "--quota-fill": `${fill}%`, backgroundColor: lane.color } as CSSProperties} />}
      <span className="quota-lane-title" title={quotaTrackName(lane)}>
        <span className="quota-lane-name">{title.name}</span>
        {title.badge && <span className="quota-badge quota-period-badge">{title.badge}</span>}
      </span>{resetBadge(lane)}
      <span className={`quota-lane-current${recent === null ? " quota-lane-missing" : ""}`} title={amount ? `${readingTitle} · ${quotaBalanceLabel(amount, "withLimit")}` : readingTitle}>
        <span>{previous ? "上次剩余" : "剩余"}</span>
        <strong>{value === null ? "暂无读数" : <>{lane.unit === "%" ? value.toFixed(1) : value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}<span className="quota-lane-unit">{lane.unit}</span></>}</strong>
        {amount && <span className="quota-credit-amount">· {quotaBalanceLabel(amount)}</span>}
      </span>
    </span>;
    if (!onUpdateTrackDisplay) return laneContent;
    const baseName = baseTrackNames.get(lane.id) ?? lane.name;
    return <ContextMenu><ContextMenuTrigger asChild>{laneContent}</ContextMenuTrigger>
      <ContextMenuContent className="quota-context-menu quota-account-menu" onClick={event => event.stopPropagation()}>
        <ContextMenuItem onSelect={() => {
          setDraftName(trackDisplay?.[lane.id]?.name ?? baseName);
          setRenameTarget({ kind: "track", item: lane, baseName });
        }}><Pencil size={14} />重命名轨道</ContextMenuItem>
        <ContextMenuSeparator className="ui-context-separator" />
        <ContextMenuLabel className="ui-context-label">轨道颜色</ContextMenuLabel>
        <div className="quota-color-swatches">
          {TRACK_COLOR_PRESETS.map(color => (
            <button
              key={color}
              type="button"
              className="quota-color-swatch"
              style={{ backgroundColor: color }}
              aria-label={`设为 ${color}`}
              aria-pressed={lane.color.toLowerCase() === color.toLowerCase()}
              onClick={() => { void onUpdateTrackDisplay(lane.id, { color }); }}
            />
          ))}
          <input
            type="color"
            className="quota-color-custom"
            aria-label="自定义颜色"
            title="自定义颜色"
            value={/^#[0-9a-f]{6}$/i.test(lane.color) ? lane.color : "#aebfff"}
            onChange={event => { void onUpdateTrackDisplay(lane.id, { color: event.target.value }); }}
          />
        </div>
      </ContextMenuContent></ContextMenu>;
  }, [dataset.accounts, dataset.tracks, dataset.samplePeriodSeconds, dataset.startMs, effectiveAccountDisplay, updateAccount, trackDisplay, onUpdateTrackDisplay, baseTrackNames, historical, currentReadings, previousResets, currentResets, effectiveEndMs, now, originMs, date, timeZone, showPeriodBadges, fillDirection]);
  const handleSelect = useCallback((next: Range | null) => {
    setSelection(next);
    if (next && following) changeView(view);
  }, [following, changeView, view]);
  return <div className={`${embedded ? "quota-embedded" : "desktop-ui"} quota-root`}>
    <div className="tx-app quota-app">
      <main className="tx-main tx-main-timeline quota-main">
        <header className="tx-toolbar quota-toolbar" aria-label="时间轴工具栏" data-tauri-drag-region={dragAttr}>
          <div className="quota-toolbar-actions" data-tauri-drag-region={dragAttr}>
          <div className="tx-date-controls"><button className="tx-icon-button" aria-label="前一天" title="前一天" disabled={dateValue <= firstDate} onClick={() => shiftDate(-1)}><ChevronLeft size={15} /></button><DatePicker value={dateValue} min={firstDate} max={lastDate} onChange={chooseDate} /><button className="tx-icon-button" aria-label="后一天" title="后一天" disabled={dateValue >= lastDate} onClick={() => shiftDate(1)}><ChevronRight size={15} /></button></div>
          <div className="tx-separator" />
          <div className="tx-segmented">{presets.map(item => <button key={item.label} className={Math.abs(span - item.seconds) < 1 ? "active" : ""} aria-pressed={Math.abs(span - item.seconds) < 1} onClick={() => preset(item.seconds)}>{item.label}</button>)}</div>
          <div className="tx-separator" />
          <div className="quota-follow-controls">{historical
            ? <button className="tx-text-button quota-follow" onClick={historyControls?.onReturn}><Radio size={14} />返回实时</button>
            : <><button className="tx-text-button quota-follow" aria-label="跟随最新记录" aria-pressed={following} title={following ? "暂停跟随最新记录" : "定位最新记录并跟随数据更新"} onClick={() => { setSelection(null); if (following) changeView(view); else setFollowing(true); }}><Radio size={14} opacity={following ? 1 : .35} />跟随</button>{onRefresh && <button className="tx-icon-button quota-refresh" aria-label="刷新数据" title="手动刷新" disabled={refreshing} onClick={() => { void onRefresh(); }}><RefreshCw size={13} data-spinning={refreshing ? "true" : undefined} /></button>}<QuotaFreshness sampledAt={sourceSampledAt} timeZone={timeZone} /></>}</div>
          </div>
          <div className="quota-header-end">
          {headerEndExtra}
          {informationTip}
          <div className="tx-segmented quota-modes"><button className={mode === "select" ? "active" : ""} aria-label="选区模式" title="选择时间范围" aria-pressed={mode === "select"} onClick={() => setMode("select")}><MousePointer2 size={14} /></button><button className={mode === "pan" ? "active" : ""} aria-label="平移模式" title="平移时间轴" aria-pressed={mode === "pan"} onClick={() => setMode("pan")}><Hand size={14} /></button></div>
          {showSettingsButton && <QuotaDisplaySettings
            connectGaps={connectGaps} onConnectGapsChange={setConnectGaps}
            interpolation={interpolation} onInterpolationChange={setInterpolation}
            toggles={displayToggles} showFuture={showFuture}
            estimateCount={estimateCount} onEstimateCountChange={setEstimateCount}
            fillDirection={fillDirection} onFillDirectionChange={setFillDirection}
          />}
          </div>
        </header>
        <section className="tx-overview" aria-label="额度总览">
          <div className="tx-overview-heading"><label className="quota-overview-select">总览<select aria-label="总览额度轨道" value={metric} onChange={event => setMetric(event.target.value as MetricKey)}>{dataset.tracks.map(item => <option key={item.id} value={quotaKey(item.id)}>{fullName(dataset.accounts.find(account => account.id === item.accountId)!)} · {quotaTrackName(item)}</option>)}</select><ChevronDown size={13} /></label><span data-quota-overview-range>{quotaRangeLabel(capture.epoch, overviewBounds, timeZone)} <b>{quotaDuration(overviewBounds.end - overviewBounds.start)}</b></span></div>
          <MetricOverview data={timelineData} metric={metric} bounds={overviewBounds} onBoundsChange={setRequestedOverview} view={view} onView={changeView} markers={overviewMarkers} timeZone={timeZone} calendar />
        </section>
        <div className="tx-content">
          <ContextMenu><ContextMenuTrigger asChild><section className="tx-timeline-panel" aria-label="额度主时间轴">
            <div className="tx-timeline-heading"><span><small data-quota-view>{quotaRangeLabel(capture.epoch, view, timeZone)}</small><span className="quota-range-duration">{quotaDuration(span)}</span></span>{!inspector && <button className="tx-icon-button" aria-label="打开范围详情" title="打开范围详情" aria-expanded={false} aria-controls="quota-inspector" onClick={() => setInspector(true)}><PanelRightOpen size={16} /></button>}</div>
            <Timeline data={timelineData} view={view} selection={selection} mode={mode} focus={null} appearance={timelineAppearance} palette={palette} onView={changeView} onSelect={handleSelect} onFocus={noFocus} activeMetric={metric} onMetricFocus={setMetric} formatMetricSample={formatSample} compactMarkerLabels={span > markerCaptionMaxSpan} timeZone={timeZone} calendarAxis showWeekDividers={showWeekDividers} showAxisWeekdays={showAxisWeekdays} relativeTime onReorderMetricGroups={onReorderAccounts} onReorderMetricTracks={onReorderLanes} initialLabelWidth={280} labelWidth={labelWidth} onLabelWidthChange={onLabelWidthChange}
              renderTrackAction={renderTrackAction}
              renderTrackLabel={renderTrackLabel} />
          </section></ContextMenuTrigger>
            <ContextMenuContent aria-label="额度时间轴设置" className="quota-context-menu">
              <ContextMenuLabel className="ui-context-label">时间轴显示</ContextMenuLabel>
              {displayToggles.map(({ label, checked, disabled, onChange }) =>
                <ContextMenuCheckboxItem key={label} checked={checked} disabled={disabled} onCheckedChange={onChange}>{label}</ContextMenuCheckboxItem>)}
              {exportSelected && <ContextMenuItem onSelect={exportSelected}><Download size={14} />导出选区 CSV</ContextMenuItem>}
              <ContextMenuCheckboxItem checked={connectGaps} onCheckedChange={value=>setConnectGaps(value===true)}>连接缺采区间（估算）</ContextMenuCheckboxItem>
              <ContextMenuLabel className="ui-context-label">五小时重置推估</ContextMenuLabel>
              <ContextMenuRadioGroup value={String(estimateCount)} onValueChange={value => {
                if (value === "0" || value === "1" || value === "6") setEstimateCount(value === "0" ? 0 : value === "1" ? 1 : 6);
              }}>
                <ContextMenuRadioItem value="0" disabled={!showFuture}>仅显示已知重置</ContextMenuRadioItem>
                <ContextMenuRadioItem value="1" disabled={!showFuture}>最多显示 1 条推估线</ContextMenuRadioItem>
                <ContextMenuRadioItem value="6" disabled={!showFuture}>按周剩余额度推估</ContextMenuRadioItem>
              </ContextMenuRadioGroup>
              <ContextMenuLabel className="ui-context-label">全部轨道 · 读数连接</ContextMenuLabel>
              <ContextMenuRadioGroup value={interpolation} onValueChange={value=>{if(value==="step"||value==="linear"||value==="smooth")setInterpolation(value);}}>
                <ContextMenuRadioItem value="step">阶梯（直接变化）</ContextMenuRadioItem>
                <ContextMenuRadioItem value="linear">线性插值</ContextMenuRadioItem>
                <ContextMenuRadioItem value="smooth">平滑曲线（估算）</ContextMenuRadioItem>
              </ContextMenuRadioGroup>
              <ContextMenuSeparator className="ui-context-separator" />
              <ContextMenuLabel className="ui-context-label">全部轨道 · 余额背景</ContextMenuLabel>
              <ContextMenuRadioGroup value={fillDirection} onValueChange={value=>{if(value==="horizontal"||value==="vertical")setFillDirection(value);}}>
                <ContextMenuRadioItem value="horizontal"><ArrowRight className="quota-fill-option-icon" aria-hidden="true"/>横向填充</ContextMenuRadioItem>
                <ContextMenuRadioItem value="vertical"><ArrowUp className="quota-fill-option-icon" aria-hidden="true"/>竖向填充</ContextMenuRadioItem>
              </ContextMenuRadioGroup>
            </ContextMenuContent>
          </ContextMenu>
          {inspector && <aside id="quota-inspector" className="tx-inspector quota-inspector" aria-label="额度详情">
            <div className="tx-inspector-title"><span><Focus size={15} />{selection ? "选区详情" : "范围详情"}</span><div className="quota-inspector-actions">{selection && <button className="tx-icon-button" aria-label="清除选区" title="清除选区" onClick={() => setSelection(null)}><Eraser size={14} /></button>}<button className="tx-icon-button" aria-label="关闭范围详情" title="关闭范围详情" onClick={() => setInspector(false)}><X size={14} /></button></div></div>
            <div className="quota-inspector-scroll">
              <section className="quota-account-info">
                <h2>{fullName(account)}{statusBadge(account)}</h2>
                <h3 style={{ color: track.color }}>{quotaTrackName(track)}</h3>
                <div className="quota-summary-reading">
                  <span><span className="quota-kicker">{!currentTrackReading && latest ? "上次有效" : "剩余"}</span> <strong>{quotaValue(latest?.values?.[metric] ?? null, track)}</strong></span>
                  {latest && <time title={`最后有效采样 ${date(latest.time)}`}>采样 {date(latest.time)}</time>}
                </div>
                {!latest && <p>尚无有效采样</p>}
                {latest && !currentTrackReading && <p className="quota-stale">最新采样缺失</p>}
                {(selectedResetBadge || (account.resetsRemaining ?? 0) > 0) && <div className="quota-summary-resets">{selectedResetBadge}{(account.resetsRemaining ?? 0) > 0 && resetCreditsBadge(account)}</div>}
              </section>
              <section className="quota-range-info" aria-busy={range.start !== statsRange.start || range.end !== statsRange.end}>
                <div className="quota-range-heading"><span className="quota-kicker">{selection ? "选中时段" : "可见时段"}</span><span className="quota-range-heading-end"><span>{quotaDuration(statsRange.end - statsRange.start)}</span><TooltipProvider delayDuration={150}><InfoTip label="范围统计说明"><div className="quota-stat-help-copy"><p>起始和结束余额取时段内首末有效采样；缺采时可能不在时段边界。</p><p>净变化包含周期重置，不能直接当作消耗。0% 表示已用尽，缺采不按零计算。</p></div></InfoTip></TooltipProvider></span></div>
                <p className="quota-range-dates">{quotaRangeLabel(capture.epoch, statsRange, timeZone)}</p>
                {selection && <button className="tx-button" onClick={() => { changeView(selection); setSelection(null); }}><ZoomIn size={13} />放大到选区</button>}
                {exportSelected && <button className="tx-button" onClick={exportSelected}><Download size={13} />导出 CSV</button>}
                <div className="quota-balance-comparison"><div><span>起始余额</span><strong>{quotaValue(stats.first, track)}</strong></div><ArrowRight size={14} aria-hidden="true" /><div><span>结束余额</span><strong>{quotaValue(stats.last, track)}</strong></div></div>
                <dl><div><dt>净变化</dt><dd>{delta}</dd></div><div><dt>最低剩余</dt><dd>{quotaValue(stats.minimum, track)}</dd></div></dl>
                {stats.elapsedSeconds>0 && stats.coverage < .999999 && <div className="quota-coverage-notice" role="note"><span>缺采 {quotaDuration(missingSeconds)}</span><span>有效覆盖 {(stats.coverage * 100).toFixed(1)}%</span></div>}
                {futureSeconds>0 && <p>含未来 {quotaDuration(futureSeconds)}，不计入统计</p>}
              </section>
            </div>
          </aside>}
        </div>
      </main>
    </div>
    <dialog className="quota-rename-dialog" ref={renameDialog} onClose={() => setRenameTarget(null)} aria-labelledby="quota-rename-title">
      <form onSubmit={event => {
        event.preventDefault();
        if (renameTarget) {
          const nextName = draftName.trim() || undefined;
          if (renameTarget.kind === "account") updateAccount(renameTarget.item.id, { name: nextName });
          else void onUpdateTrackDisplay?.(renameTarget.item.id, { name: nextName });
        }
        renameDialog.current?.close();
      }}>
        <h2 id="quota-rename-title">{renameTarget?.kind === "track" ? "重命名轨道" : "重命名账号"}</h2>
        <label htmlFor="quota-account-alias">显示名称</label>
        <input id="quota-account-alias" ref={renameInput} maxLength={80} value={draftName}
          placeholder={renameTarget?.baseName} onChange={event => setDraftName(event.target.value)} />
        <div className="quota-rename-actions">
          <button type="button" className="tx-button" onClick={() => renameDialog.current?.close()}>取消</button>
          <button type="submit" className="tx-button">保存</button>
        </div>
      </form>
    </dialog>
  </div>;
}
