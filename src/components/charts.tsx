import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { WEEK_SECONDS, foldActivity, monthLabel, weekLabel } from "../activity";
import { formatCount, plural } from "../format";
import { heatLevel, heatThresholds } from "../library";
import { cx } from "./ui";

/** Tiny per-row activity trend: two-week columns, the last month in the accent. */
export const Sparkline = memo(function Sparkline({
  weeks,
  width = 52,
  height = 14,
}: {
  weeks: number[];
  width?: number;
  height?: number;
}) {
  const columns = foldActivity(weeks, 26);
  const max = Math.max(...columns);
  const total = weeks.reduce((sum, value) => sum + value, 0);
  const step = width / columns.length;
  const barWidth = Math.max(1, step - 0.7);
  return (
    <svg
      className="sparkline"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${plural(total, "commit")} in the last year`}
    >
      <title>{`${plural(total, "commit")} in the last year`}</title>
      {columns.map((value, index) => {
        const recent = index >= columns.length - 2;
        if (value === 0) {
          return (
            <rect
              key={index}
              x={index * step}
              y={height - 1}
              width={barWidth}
              height={1}
              className="spark-zero"
            />
          );
        }
        const barHeight = Math.max(2, Math.sqrt(value / max) * height);
        return (
          <rect
            key={index}
            x={index * step}
            y={height - barHeight}
            width={barWidth}
            height={barHeight}
            rx={0.6}
            className={recent ? "spark-recent" : "spark-bar"}
          />
        );
      })}
    </svg>
  );
});

/** Tracks an element's rendered width. */
function useWidth(ref: React.RefObject<HTMLElement | null>, fallback: number): number {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.floor(entries[0]?.contentRect.width ?? fallback);
      if (next > 0) setWidth(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [fallback, ref]);
  return width;
}

interface TooltipState {
  x: number;
  y: number;
  content: ReactNode;
}

function ChartTooltip({ state }: { state: TooltipState | null }) {
  if (!state) return null;
  return (
    <div className="chart-tooltip" style={{ left: state.x, top: state.y }}>
      {state.content}
    </div>
  );
}

/** Weekly commit columns with month ticks and a hover readout. */
export function ActivityChart({
  weeks,
  endWeek,
  height = 56,
  label = "Commits per week",
}: {
  weeks: number[];
  endWeek: number;
  height?: number;
  label?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const max = Math.max(1, ...weeks);
  const width = useWidth(container, 320);
  const step = width / weeks.length;
  const barWidth = Math.max(2, step - 2);
  const start = endWeek - (weeks.length - 1) * WEEK_SECONDS;
  const ticks = useMemo(() => {
    const result: { index: number; label: string }[] = [];
    let previous = "";
    weeks.forEach((_, index) => {
      const label = monthLabel(start + index * WEEK_SECONDS);
      if (label !== previous) {
        if (index > 0) result.push({ index, label });
        previous = label;
      }
    });
    const every = width < 360 ? 3 : width < 560 ? 2 : 1;
    return result.filter((_, index) => index % every === 0);
  }, [start, weeks, width]);

  function track(event: React.MouseEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const index = Math.max(
      0,
      Math.min(weeks.length - 1, Math.floor(((event.clientX - rect.left) / rect.width) * weeks.length)),
    );
    setHover(index);
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    setTooltip({
      x: event.clientX - box.left,
      y: rect.top - box.top - 6,
      content: (
        <>
          <strong>{plural(weeks[index], "commit")}</strong>
          <span>{weekLabel(start + index * WEEK_SECONDS)}</span>
        </>
      ),
    });
  }

  return (
    <div className="activity-chart" ref={container}>
      <svg
        width={width}
        height={height + 16}
        role="img"
        aria-label={`${label}: ${plural(weeks.reduce((sum, value) => sum + value, 0), "commit")} in the last year`}
        onMouseMove={track}
        onMouseLeave={() => {
          setHover(null);
          setTooltip(null);
        }}
      >
        <line x1={0} x2={width} y1={height + 0.5} y2={height + 0.5} className="chart-baseline" />
        {weeks.map((value, index) => {
          const barHeight = value === 0 ? 0 : Math.max(2, (value / max) * (height - 4));
          return (
            <g key={index}>
              <rect
                x={index * step}
                y={0}
                width={step}
                height={height}
                className={cx("chart-hit", hover === index && "hover")}
              />
              {barHeight > 0 && (
                <rect
                  x={index * step + (step - barWidth) / 2}
                  y={height - barHeight}
                  width={barWidth}
                  height={barHeight}
                  rx={1.5}
                  className={cx("chart-bar", index >= weeks.length - 4 && "recent")}
                />
              )}
            </g>
          );
        })}
        {ticks.map((tick) => (
          <text key={tick.index} x={tick.index * step} y={height + 13} className="chart-tick">
            {tick.label}
          </text>
        ))}
      </svg>
      <ChartTooltip state={tooltip} />
    </div>
  );
}

export interface PulseRow {
  id: string;
  label: string;
  weeks: number[];
  total: number;
  /** Leading weeks that were never counted (history over the scan limit). */
  uncounted?: number;
}

/** Rows of weekly activity cells: the library's year at a glance. */
export function PulseHeatmap({
  rows,
  endWeek,
  onSelect,
}: {
  rows: PulseRow[];
  endWeek: number;
  onSelect: (id: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const weeksCount = rows[0]?.weeks.length ?? 52;
  const start = endWeek - (weeksCount - 1) * WEEK_SECONDS;
  const thresholds = useMemo(() => heatThresholds(rows.flatMap((row) => row.weeks)), [rows]);
  const months = useMemo(() => {
    const result: { index: number; label: string }[] = [];
    let previous = "";
    for (let index = 0; index < weeksCount; index += 1) {
      const label = monthLabel(start + index * WEEK_SECONDS);
      if (label !== previous) {
        if (index > 1) result.push({ index, label });
        previous = label;
      }
    }
    return result;
  }, [start, weeksCount]);

  function showTooltip(event: React.MouseEvent<HTMLDivElement>) {
    const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-week]");
    const box = container.current?.getBoundingClientRect();
    if (!cell || !box) {
      setTooltip(null);
      return;
    }
    const rect = cell.getBoundingClientRect();
    const row = rows[Number(cell.dataset.row)];
    const week = Number(cell.dataset.week);
    if (!row) return;
    const uncounted = week < (row.uncounted ?? 0);
    setTooltip({
      x: rect.left - box.left + rect.width / 2,
      y: rect.top - box.top - 6,
      content: (
        <>
          <strong>
            {row.label} · {uncounted ? "not counted" : plural(row.weeks[week], "commit")}
          </strong>
          <span>
            {uncounted ? "History is longer than the scan counts" : weekLabel(start + week * WEEK_SECONDS)}
          </span>
        </>
      ),
    });
  }

  return (
    <div
      className="pulse"
      ref={container}
      style={{ ["--weeks" as string]: weeksCount }}
      onMouseOver={showTooltip}
      onMouseLeave={() => setTooltip(null)}
    >
      <div className="pulse-months" aria-hidden>
        {months.map((month) => (
          <span key={month.index} style={{ gridColumn: month.index + 2 }}>
            {month.label}
          </span>
        ))}
      </div>
      {rows.map((row, rowIndex) => (
        <div className="pulse-row" key={row.id}>
          <button type="button" className="pulse-label" onClick={() => onSelect(row.id)} title={row.label}>
            {row.label}
          </button>
          {row.weeks.map((value, week) => (
            <span
              key={week}
              className={week < (row.uncounted ?? 0) ? "pulse-cell uncounted" : `pulse-cell level-${heatLevel(value, thresholds)}`}
              data-row={rowIndex}
              data-week={week}
            />
          ))}
          <span className="pulse-total">
            {formatCount(row.total)}
            {row.uncounted ? "+" : ""}
          </span>
        </div>
      ))}
      <div className="pulse-legend" aria-hidden>
        <span>Fewer</span>
        {[0, 1, 2, 3, 4].map((value) => (
          <span key={value} className={`pulse-cell level-${value}`} />
        ))}
        <span>More commits</span>
      </div>
      <ChartTooltip state={tooltip} />
    </div>
  );
}

/** A thin bar split into parts, such as a repository's languages. */
export function SegmentedBar({
  parts,
  height = 6,
}: {
  parts: { name: string; value: number; color: string }[];
  height?: number;
}) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (total === 0) return null;
  return (
    <div className="segmented-bar" style={{ height }} role="img" aria-label={parts.map((part) => `${part.name} ${Math.round((part.value / total) * 100)}%`).join(", ")}>
      {parts
        .filter((part) => part.value > 0)
        .map((part) => (
          <span
            key={part.name}
            style={{ flexGrow: part.value, backgroundColor: part.color }}
            title={`${part.name} ${((part.value / total) * 100).toFixed(1)}%`}
          />
        ))}
    </div>
  );
}

/** Ranked counts with proportional bars; each row is a button. */
export function CountBars({
  items,
  onSelect,
  selected = [],
  limit = 8,
}: {
  items: { name: string; count: number; color?: string }[];
  onSelect?: (name: string) => void;
  selected?: string[];
  limit?: number;
}) {
  const visible = items.slice(0, limit);
  const max = Math.max(1, ...visible.map((item) => item.count));
  return (
    <div className="count-bars">
      {visible.map((item) => (
        <button
          type="button"
          key={item.name}
          className={cx("count-bar", selected.includes(item.name) && "selected")}
          onClick={() => onSelect?.(item.name)}
          disabled={!onSelect}
        >
          <span className="count-bar-label">
            {item.color && <span className="language-dot" style={{ backgroundColor: item.color }} />}
            {item.name}
          </span>
          <span className="count-bar-value">{formatCount(item.count)}</span>
          <span className="count-bar-track">
            <span
              style={{
                width: `${(item.count / max) * 100}%`,
                backgroundColor: item.color,
              }}
            />
          </span>
        </button>
      ))}
    </div>
  );
}
