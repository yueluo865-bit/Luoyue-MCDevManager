"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, LineChart, type LucideIcon } from "lucide-react";
import { analysisLineColors, type AnalysisMetric, type ModuleAnalysisItem, type StatusTileProps } from "../mcdev/types";
import {
  formatAnalysisMetricValue,
  getAnalysisDayValue,
  getAnalysisItemKey,
  getAnalysisMetricOption,
  isMetricAllowedForItem,
} from "../mcdev/formatters";

const LIQUID_GLASS_SELECTOR = [
  ".sidebar",
  ".utility-brand",
  ".utility-context",
  ".topbar-actions",
  ".panel-action-group",
  ".panel-tool",
  ".period-source-filter",
  ".community-view-switch",
  ".analysis-source-tabs",
  ".auth-theme-toggle",
  ".nav-button.is-active",
].join(",");

export function LiquidGlassEffects() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let activeEl: HTMLElement | null = null;
    const onPointerMove = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>(LIQUID_GLASS_SELECTOR) : null;
      if (activeEl && activeEl !== target) {
        activeEl.style.removeProperty("--lg-active");
      }
      activeEl = target;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      target.style.setProperty("--lg-x", `${(event.clientX - rect.left).toFixed(1)}px`);
      target.style.setProperty("--lg-y", `${(event.clientY - rect.top).toFixed(1)}px`);
      target.style.setProperty("--lg-active", "1");
    };
    const onPointerLeave = () => {
      if (activeEl) {
        activeEl.style.removeProperty("--lg-active");
        activeEl = null;
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  return null;
}

export function EditablePlatformName() {
  const storageKey = "luoyue-platform-name";
  const defaultName = "🌙 RUAN DEV🌙";
  const [name, setName] = useState(defaultName);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [marquee, setMarquee] = useState<{ active: boolean; durationSec: number }>({
    active: false,
    durationSec: 6,
  });
  const skipBlurSave = useRef(false);
  const viewportRef = useRef<HTMLSpanElement | null>(null);
  const measureRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey)?.trim();
      if (saved) setName(saved.slice(0, 60));
    } catch {
      // Storage may be disabled by the browser's privacy settings.
    }
  }, []);

  useEffect(() => {
    if (editing) return;
    const viewport = viewportRef.current;
    const measure = measureRef.current;
    if (!viewport || !measure) return;

    const recalc = () => {
      const available = viewport.clientWidth;
      const content = Math.max(measure.scrollWidth, Math.ceil(measure.getBoundingClientRect().width));
      const overflows = available > 0 && content > available + 2;
      const durationSec = overflows ? Math.max(4.5, (content + 36) / 34) : 6;
      setMarquee((prev) =>
        prev.active === overflows && Math.abs(prev.durationSec - durationSec) < 0.05
          ? prev
          : { active: overflows, durationSec },
      );
    };

    recalc();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(recalc) : null;
    ro?.observe(viewport);
    ro?.observe(measure);
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(recalc);
    }
    return () => {
      ro?.disconnect();
    };
  }, [name, editing]);

  function saveName() {
    const trimmed = draft.trim().slice(0, 60);
    const nextName = trimmed || defaultName;
    try {
      if (trimmed) {
        window.localStorage.setItem(storageKey, nextName);
      } else {
        window.localStorage.removeItem(storageKey);
      }
      setName(nextName);
      setEditing(false);
      setSaveError("");
    } catch {
      setSaveError("浏览器未允许保存，请启用本地存储后重试。");
    }
  }

  return (
    <div className="utility-brand">
      {editing ? (
        <input
          className="platform-name-input"
          aria-label="平台名称"
          aria-invalid={Boolean(saveError)}
          value={draft}
          maxLength={60}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (!skipBlurSave.current) saveName();
            skipBlurSave.current = false;
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              skipBlurSave.current = true;
              saveName();
            } else if (event.key === "Escape") {
              skipBlurSave.current = true;
              setEditing(false);
              setSaveError("");
            }
          }}
        />
      ) : (
        <button
          className={`platform-name-display ${marquee.active ? "is-marquee" : ""}`}
          type="button"
          title={`编辑平台名称：${name}`}
          aria-label="编辑平台名称"
          onClick={() => {
            skipBlurSave.current = false;
            setDraft(name);
            setEditing(true);
          }}
        >
          <span className="platform-name-measure" ref={measureRef} aria-hidden="true">
            {name}
          </span>
          <span
            className={`platform-name-viewport ${marquee.active ? "is-marquee" : ""}`}
            ref={viewportRef}
          >
            {marquee.active ? (
              <span
                className="platform-name-marquee-track"
                style={{ animationDuration: `${marquee.durationSec.toFixed(2)}s` }}
              >
                <span className="platform-name-marquee-item">{name}</span>
                <span className="platform-name-marquee-item" aria-hidden="true">
                  {name}
                </span>
              </span>
            ) : (
              <span className="platform-name-static">{name}</span>
            )}
          </span>
        </button>
      )}
      {saveError ? <span className="platform-name-error" role="alert">{saveError}</span> : null}
    </div>
  );
}


export function AnalysisLineChart({
  items,
  days,
  metric,
}: {
  items: ModuleAnalysisItem[];
  days: string[];
  metric: AnalysisMetric;
}) {
  const allowedItems = items.filter((item) => isMetricAllowedForItem(item, metric));
  const displayedItems = allowedItems.slice(0, 8);
  const width = 960;
  const height = 330;
  const padding = { top: 26, right: 34, bottom: 42, left: 68 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;

  const itemSeries = displayedItems.map((item) => {
    const byDate = new Map(item.days.map((day) => [day.date, day]));
    return days.map((date) => getAnalysisDayValue(byDate.get(date), metric));
  });
  const peerSeries = days.map((date) => {
    const peerValues = allowedItems
      .filter((item) => item.source === "resource")
      .map((item) => getAnalysisDayValue(item.days.find((day) => day.date === date), metric, true))
      .filter((value) => value > 0);
    if (!peerValues.length) return 0;
    return peerValues.reduce((sum, value) => sum + value, 0) / peerValues.length;
  });
  const hasPeerSeries = peerSeries.some((value) => value > 0);
  const allValues = [...itemSeries.flat(), ...peerSeries].filter((value) => Number.isFinite(value));
  const maxValue = Math.max(1, ...allValues);
  const yMax = maxValue * 1.16;
  const xFor = (index: number) =>
    padding.left + (days.length <= 1 ? chartWidth / 2 : (chartWidth * index) / Math.max(1, days.length - 1));
  const yFor = (value: number) => padding.top + chartHeight - (Math.max(0, value) / yMax) * chartHeight;
  const gridTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => yMax * ratio);
  const tickStep = Math.max(1, Math.ceil(days.length / 6));

  if (!days.length || !allowedItems.length) {
    return (
      <div className="analysis-chart-empty">
        <LineChart size={24} aria-hidden="true" />
        <strong>暂无可绘制数据</strong>
        <span>选择模组并同步后会生成折线图。</span>
      </div>
    );
  }

  return (
    <div className="analysis-chart-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${getAnalysisMetricOption(metric).label}趋势图`}>
        <rect x="0" y="0" width={width} height={height} rx="18" fill="var(--chart-surface)" />
        {gridTicks.map((tick) => {
          const y = yFor(tick);
          return (
            <g key={`grid-${tick}`}>
              <line
                x1={padding.left}
                x2={width - padding.right}
                y1={y}
                y2={y}
                stroke="var(--chart-grid)"
                strokeDasharray="5 7"
              />
              <text x="14" y={y + 4} fill="var(--chart-label)" fontSize="12">
                {formatAnalysisMetricValue(metric, tick)}
              </text>
            </g>
          );
        })}
        {days.map((date, index) =>
          index % tickStep === 0 || index === days.length - 1 ? (
            <text key={date} x={xFor(index)} y={height - 13} textAnchor="middle" fill="var(--chart-label)" fontSize="12">
              {date.slice(5).replace("-", "/")}
            </text>
          ) : null,
        )}
        {hasPeerSeries ? (
          <polyline
            points={peerSeries.map((value, index) => `${xFor(index)},${yFor(value)}`).join(" ")}
            fill="none"
            stroke="#9ca2aa"
            strokeDasharray="7 7"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2.4"
          />
        ) : null}
        {itemSeries.map((values, index) => {
          const color = `var(--chart-series-${index % analysisLineColors.length}, ${analysisLineColors[index % analysisLineColors.length]})`;
          return (
            <g key={getAnalysisItemKey(displayedItems[index])}>
              <polyline
                points={values.map((value, dayIndex) => `${xFor(dayIndex)},${yFor(value)}`).join(" ")}
                fill="none"
                stroke={color}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="3"
              />
              {values.map((value, dayIndex) => (
                <circle
                  cx={xFor(dayIndex)}
                  cy={yFor(value)}
                  fill="var(--panel)"
                  key={`${displayedItems[index].itemId}-${dayIndex}`}
                  r="3.6"
                  stroke={color}
                  strokeWidth="2"
                />
              ))}
            </g>
          );
        })}
      </svg>
      <div className="analysis-chart-legend">
        {displayedItems.map((item, index) => (
          <span key={getAnalysisItemKey(item)}>
            <i style={{ backgroundColor: `var(--chart-series-${index % analysisLineColors.length}, ${analysisLineColors[index % analysisLineColors.length]})` }} />
            {item.itemName}
          </span>
        ))}
        {hasPeerSeries ? (
          <span>
            <i className="is-peer" />
            同类均值
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function StatusTile({ icon: Icon, title, text }: StatusTileProps) {
  return (
    <article className="status-tile">
      <Icon size={19} aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        <span>{text}</span>
      </div>
    </article>
  );
}

export type MetricBreakdownItem = {
  label: string;
  value: string;
  dot?: "official" | "lobby" | "neutral";
};

export type CompositionSegment = {
  key: string;
  label: string;
  value: number;
  displayValue: string;
  tone: "official" | "lobby" | "teal" | "purple" | "green" | "coral";
};

export function CompositionBar({
  segments,
  ariaLabel,
  emptyLabel = "暂无可拆分的收益构成",
  hideLegend = false,
  legendMode,
}: {
  segments: CompositionSegment[];
  ariaLabel: string;
  emptyLabel?: string;
  hideLegend?: boolean;
  legendMode?: "full" | "ratio" | "split" | "none";
}) {
  const positiveSegments = segments.filter((segment) => Number.isFinite(segment.value) && segment.value > 0);
  const total = positiveSegments.reduce((sum, segment) => sum + segment.value, 0);
  const resolvedLegendMode = legendMode ?? (hideLegend ? "none" : "full");

  if (total <= 0) {
    return (
      <div className="composition-bar-wrap is-empty" aria-label={ariaLabel}>
        <div className="composition-track" aria-hidden="true" />
        <span className="composition-empty-text">{emptyLabel}</span>
      </div>
    );
  }

  return (
    <div className="composition-bar-wrap" aria-label={ariaLabel}>
      <div className="composition-track" role="img" aria-label={ariaLabel}>
        {positiveSegments.map((segment) => {
          const pct = (segment.value / total) * 100;
          return (
            <span
              key={segment.key}
              className={`composition-segment tone-${segment.tone}`}
              style={{ width: `${Math.max(pct, 1.5)}%` }}
              title={`${segment.label}：${segment.displayValue} (${pct.toFixed(1)}%)`}
            />
          );
        })}
      </div>
      {resolvedLegendMode === "none" ? null : resolvedLegendMode === "split" ? (
        <div className="composition-split-legend">
          {segments.map((segment, index) => {
            const safeVal = Number.isFinite(segment.value) && segment.value > 0 ? segment.value : 0;
            const pct = total > 0 ? (safeVal / total) * 100 : 0;
            const isTrailing = index === segments.length - 1 && segments.length === 2;
            return (
              <span
                className={`composition-split-item ${isTrailing ? "is-trailing" : ""}`}
                key={segment.key}
              >
                <i className={`composition-dot tone-${segment.tone}`} aria-hidden="true" />
                <span className="composition-legend-label">{segment.label}</span>
                <em className={`composition-pct-pill tone-${segment.tone}`}>{pct.toFixed(1)}%</em>
              </span>
            );
          })}
        </div>
      ) : resolvedLegendMode === "ratio" ? (
        <div className="composition-legend is-ratio">
          {positiveSegments.map((segment) => {
            const pct = (segment.value / total) * 100;
            return (
              <span className="composition-legend-item" key={segment.key}>
                <i className={`composition-dot tone-${segment.tone}`} aria-hidden="true" />
                <span className="composition-legend-label">{segment.label}</span>
                <em className={`composition-pct-pill tone-${segment.tone}`}>{pct.toFixed(1)}%</em>
              </span>
            );
          })}
        </div>
      ) : (
        <div className="composition-legend">
          {positiveSegments.map((segment) => {
            const pct = (segment.value / total) * 100;
            return (
              <span className="composition-legend-item" key={segment.key}>
                <i className={`composition-dot tone-${segment.tone}`} aria-hidden="true" />
                <span className="composition-legend-label">{segment.label}</span>
                <strong>{segment.displayValue}</strong>
                <em className={`composition-pct-pill tone-${segment.tone}`}>{pct.toFixed(1)}%</em>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MetricCard({
  icon: Icon,
  label,
  value,
  valueExtra,
  note,
  breakdown,
  share,
  trend,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  valueExtra?: ReactNode;
  note: string;
  breakdown?: MetricBreakdownItem[];
  share?: { official: number; lobby: number; officialLabel?: string; lobbyLabel?: string };
  trend?: ReactNode;
  tone: "green" | "amber" | "cyan" | "coral";
}) {
  const shareOfficial = Math.max(0, share?.official ?? 0);
  const shareLobby = Math.max(0, share?.lobby ?? 0);
  const shareTotal = shareOfficial + shareLobby;
  const officialPct = shareTotal > 0 ? (shareOfficial / shareTotal) * 100 : 0;
  const lobbyPct = shareTotal > 0 ? 100 - officialPct : 0;

  return (
    <article className={`metric-card tone-${tone}`}>
      <Icon size={20} aria-hidden="true" />
      <div className="metric-card-body">
        <div className="metric-label-line">
          <div className="metric-title-group">
            <span className={`metric-icon-badge tone-${tone}`} aria-hidden="true">
              <Icon size={15} />
            </span>
            <span>{label}</span>
          </div>
          {valueExtra ? <b>{valueExtra}</b> : null}
        </div>
        <div className="metric-hero-row">
          <strong>{value}</strong>
          {trend}
        </div>
        {share && shareTotal > 0 ? (
          <div
            className="metric-share-wrap"
            title={`${share.officialLabel ?? "常规"} ${officialPct.toFixed(1)}% · ${share.lobbyLabel ?? "联大"} ${lobbyPct.toFixed(1)}%`}
          >
            <div className="metric-share-track" aria-hidden="true">
              {officialPct > 0 ? (
                <span className="metric-share-official" style={{ width: `${officialPct}%` }} />
              ) : null}
              {lobbyPct > 0 ? (
                <span className="metric-share-lobby" style={{ width: `${lobbyPct}%` }} />
              ) : null}
            </div>
            <div className="metric-share-caption">
              <span>{share.officialLabel ?? "常规"} {officialPct.toFixed(0)}%</span>
              <span>{share.lobbyLabel ?? "联大"} {lobbyPct.toFixed(0)}%</span>
            </div>
          </div>
        ) : null}
        {breakdown?.length ? (
          <dl className="metric-breakdown" aria-label={`${label}明细`}>
            {breakdown.map((item) => (
              <div className="metric-breakdown-item" key={item.label}>
                <dt>
                  {item.dot ? <i className={`metric-dot is-${item.dot}`} aria-hidden="true" /> : null}
                  {item.label}
                </dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        ) : note ? (
          <small>{note}</small>
        ) : null}
      </div>
    </article>
  );
}

export function MiscGroupCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <section className="misc-group-card">
      <header className="misc-group-head">
        <h3>{title}</h3>
        {subtitle ? <span>{subtitle}</span> : null}
      </header>
      <div className="misc-group-list">{children}</div>
    </section>
  );
}

export function TrendBadge({
  value,
  average,
  label,
}: {
  value: number | null;
  average: number | null;
  label: string;
}) {
  const hasAverage = typeof average === "number" && Number.isFinite(average) && average > 0;
  const hasValue = typeof value === "number" && Number.isFinite(value);
  if (!hasAverage || !hasValue) {
    return <small className="trend-badge is-empty">{label} --</small>;
  }

  const diff = hasAverage ? value - average : 0;
  const percent = hasAverage ? (diff / average) * 100 : 0;
  const isUp = diff >= 0;
  const Icon = isUp ? ArrowUpRight : ArrowDownRight;

  return (
    <small className={`trend-badge ${isUp ? "is-up" : "is-down"}`}>
      <Icon size={13} aria-hidden="true" />
      {`${isUp ? "高于" : "低于"}${label} ${Math.abs(percent).toFixed(1)}%`}
    </small>
  );
}

export function DataRow({
  icon: Icon,
  label,
  value,
  dotTone,
  className = "",
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  dotTone?: "official" | "lobby" | "teal" | "purple" | "green" | "coral";
  className?: string;
}) {
  return (
    <div className={`analysis-metric ${className}`}>
      <Icon size={16} aria-hidden="true" />
      <div>
        <span>
          {dotTone ? <i className={`composition-dot tone-${dotTone}`} aria-hidden="true" /> : null}
          {label}
        </span>
        <strong>{value}</strong>
      </div>
    </div>
  );
}

export function StageCard({
  icon: Icon,
  title,
  value,
  note,
}: {
  icon: LucideIcon;
  title: string;
  value: string;
  note: string;
}) {
  return (
    <div className="stage-card">
      <span className="stage-card-icon" aria-hidden="true">
        <Icon size={17} />
      </span>
      <div>
        <span>{title}</span>
        <strong>{value}</strong>
        {note ? <small>{note}</small> : null}
      </div>
    </div>
  );
}

export function StatusBadge({ label }: { label: string }) {
  const isGood = /online|success|上架|可|热销|已/.test(label);
  const isWarm = /review|审核|待|fail|拒/.test(label);

  return (
    <span className={`status-badge ${isGood ? "is-good" : ""} ${isWarm ? "is-warm" : ""}`}>
      {label}
    </span>
  );
}

export function Panel({
  id,
  hidden,
  eyebrow,
  title,
  titleNote,
  action,
  className = "",
  children,
}: {
  id?: string;
  hidden?: boolean;
  eyebrow: string;
  title: string;
  titleNote?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`panel ${className}`} hidden={hidden} id={id}>
      <header className="panel-header">
        <div>
          <span>{eyebrow}</span>
          <div className="panel-title-row">
            <h2>{title}</h2>
            {titleNote ? <small className="panel-title-note">{titleNote}</small> : null}
          </div>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
