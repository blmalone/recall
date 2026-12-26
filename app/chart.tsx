import { useLayoutEffect, useRef, useState, useId } from "react";
import { clarityLabels } from "../lib/journal";
import { prettyDate } from "../lib/calendar";
import {
  clockLabel,
  format,
  formatDay,
  mint,
  lilac,
  missingMeasurement,
  summary,
  trainingTotal,
  type Metric,
  type TrendPeriods,
} from "../lib/metrics";
export function secondColor(a: Metric, b: Metric) {
  return a.color === b.color ? (a.color === mint ? lilac : mint) : b.color;
}
function axis(m: Metric, dates: string[], height: number, grouped: boolean) {
  if (m.group === "Mood" || m.unit === "/5") {
    const first = m.unit === "/5" || m.id === "clarity" ? 1 : 0;
    const top = Number(m.unit.slice(1));
    const y = (v: number) => 14 + (height * (top - v)) / (top - first);
    const ticks =
      m.id === "phq2"
        ? [0, 2, 4, 6]
        : Array.from({ length: top - first + 1 }, (_, i) => i + first);
    return {
      y,
      labels: ticks.map((v) => ({
        y: y(v),
        label:
          m.id === "clarity" && !grouped ? clarityLabels[v - 1] : String(v),
      })),
    };
  }
  if (
    m.id === "workoutDays" ||
    m.id === "digitSpan" ||
    m.id === "recallAccuracy"
  ) {
    const ticks =
      m.id === "digitSpan"
        ? [0, 3, 6, 9]
        : m.unit === "%"
          ? [0, 25, 50, 75, 100]
          : [0, 1];
    const top = ticks[ticks.length - 1];
    const y = (v: number) => 14 + height * (1 - v / top);
    const labels = ticks.map((v) => ({
      y: y(v),
      label: top === 1 ? (v ? "Yes" : "No") : String(v),
    }));
    return { y, labels };
  }
  const { min = 0, max = 1 } = summary(m, dates);
  const unit = m.unit;
  const padding = Math.max(
    (max - min) * 0.12,
    unit === "min" || unit === "clock"
      ? 3
      : unit === "°C" || unit === "m/s"
        ? 0.05
        : m.bars && max > 0 && max < 1
          ? max * 0.1
          : m.group === "HabitKit"
            ? 0.1
            : 1,
  );
  const bottom = m.bars
    ? 0
    : unit === "°C" || unit === "clock"
      ? min - padding
      : Math.max(0, min - padding);
  const span = (max + padding - bottom) / 4;
  const pow = 10 ** Math.floor(Math.log10(span));
  let step =
    ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((v) => v * pow >= span) ?? 10) *
    pow;
  if (
    (m.bars || m.unit === "reps") &&
    m.unit !== "min" &&
    Number.isInteger(min) &&
    Number.isInteger(max) &&
    max >= 1
  )
    step = Math.ceil(step);
  if (unit === "min" || unit === "clock")
    step = step >= 10 ? Math.ceil(step / 15) * 15 : Math.ceil(step);
  const lower = Math.floor(bottom / step) * step;
  const count = Math.max(2, Math.ceil((max + padding - lower) / step - 1e-8));
  const top = lower + step * count;
  const y = (v: number) => 14 + (height * (top - v)) / (top - lower);
  const labels = Array.from({ length: count + 1 }, (_, i) => {
    const value = +(lower + step * i).toPrecision(8);
    return {
      y: y(value),
      label:
        unit === "clock"
          ? clockLabel(value)
          : unit === "min" && Number.isInteger(value)
            ? Math.floor(value / 60) +
              ":" +
              String(Math.round(value % 60)).padStart(2, "0")
            : value >= 10000
              ? `${+(value / 1000).toFixed(1)}k`
              : String(value),
    };
  });
  return { y, labels };
}
export function Chart({
  dates,
  primary,
  secondary,
  periods,
  small = false,
}: {
  dates: string[];
  primary: Metric;
  secondary?: Metric;
  periods?: TrendPeriods;
  small?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const [width, setWidth] = useState(660);
  const [cursor, setCursor] = useState<number>();
  const series = secondary ? [primary, secondary] : [primary];
  const noData = !series.some((m) => dates.some((d) => m.values[d] != null));
  useLayoutEffect(() => {
    if (noData || !ref.current) return;
    setWidth(Math.max(180, ref.current.clientWidth));
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(180, Math.round(entry.contentRect.width))),
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [noData]);
  const focus = cursor != null && dates[cursor] ? cursor : undefined;
  const height = small ? 164 : width < 560 ? 233 : 296;
  const axes = series.map((m) => axis(m, dates, height, !!periods));
  const inset = (i: number) =>
    Math.max(
      26,
      9 + Math.max(...axes[i].labels.map((t) => t.label.length * 6.7)),
    );
  const left = inset(0),
    right = width - (secondary ? inset(1) : 8);
  const band = Math.min(
      periods && series.some((m) => m.total) ? 64 : 24,
      (right - left) / dates.length,
    ),
    pad = series.some((m) => m.bars) ? band / 2 : 0;
  const x = (i: number) =>
    dates.length < 2
      ? (right + left) / 2
      : left + pad + ((right - left - 2 * pad) * i) / (dates.length - 1);
  const pairedBars = primary.bars && secondary?.bars;
  const barWidth = Math.max(0.5, band * (pairedBars ? 0.38 : 0.7));
  const mark = (index: number, seriesIndex: number) =>
    x(index) + (pairedBars ? (seriesIndex ? 0.22 : -0.22) * band : 0);
  const spacing = (right - left - 2 * pad) / Math.max(1, dates.length - 1);
  const stride = Math.max(1, Math.ceil((width < 560 ? 54 : 78) / spacing));
  const labelCount =
    dates.length === 1
      ? 1
      : Math.max(2, 1 + Math.floor((dates.length - 1) / stride));
  const color = (i: number) =>
    secondary && i ? secondColor(primary, secondary) : primary.color;
  const tooltip = focus != null ? dates[focus] : undefined;
  const monthTicks =
    dates.length > 370 ||
    (!!periods &&
      (dates.length > 52 ||
        (dates.length > 2 &&
          new Set(dates.map((day) => day.slice(0, 7))).size === dates.length)));
  const dateLabel = (day: string) => {
    const end = periods?.[day].end;
    if (!end || day === end) return prettyDate(day, "long");
    const sameYear = day.slice(0, 4) === end.slice(0, 4);
    return (
      prettyDate(day, sameYear ? "short" : "long") +
      " – " +
      prettyDate(end, "long")
    );
  };
  const coverage = (day: string, index: number, spoken = false) => {
    const n = periods?.[day].counts[index];
    const skipped = series[index].omitted?.[day];
    const parts: string[] = [];
    if (n != null) {
      const total = series[index].total;
      const label = spoken
        ? total
          ? "total over "
          : "average over "
        : total
          ? "Total · "
          : "Avg · ";
      parts.push(label + n + (n === 1 ? " day" : " days"));
    }
    if (skipped)
      parts.push(
        skipped + (skipped === 1 ? " session missing" : " sessions missing"),
      );
    return parts.join(spoken ? ", " : " · ");
  };
  function pointLabel(m: Metric, day: string) {
    return periods ? format(m, m.values[day]) : formatDay(m, day);
  }
  const at = (index: number) =>
    series
      .map((m, i) =>
        [m.name, pointLabel(m, dates[index]), coverage(dates[index], i, true)]
          .filter(Boolean)
          .join(" "),
      )
      .join(", ");
  const show = (clientX: number) => {
    if (!ref.current) return;
    const position = clientX - ref.current.getBoundingClientRect().left;
    const index = Math.round(
      ((position - left - pad) / Math.max(1, right - left - 2 * pad)) *
        (dates.length - 1),
    );
    setCursor(Math.max(0, Math.min(dates.length - 1, index)));
  };
  if (noData) {
    const missing = primary.omitted ? trainingTotal(primary, dates).omitted : 0;
    return (
      <div className="chartBlank" style={{ height: height + 47 }}>
        {missing && !secondary
          ? missingMeasurement(primary, missing)
          : "No readings in this range"}
      </div>
    );
  }
  return (
    <div
      ref={ref}
      className="plot"
      style={{ height: height + 47 }}
      onPointerMove={(e) => {
        if (e.pointerType !== "touch" || e.buttons) show(e.clientX);
      }}
      onPointerDown={(e) => show(e.clientX)}
      onPointerLeave={(e) => {
        if (e.pointerType !== "touch") setCursor(undefined);
      }}
    >
      <svg aria-hidden="true" width="100%" height={height + 47}>
        {axes.map(({ labels }, i) =>
          labels.map((t) => (
            <g key={`${i}-${t.label}`}>
              {!i && (
                <line
                  x1={left}
                  x2={right}
                  y1={t.y}
                  y2={t.y}
                  stroke="var(--line)"
                  strokeDasharray="3 4"
                />
              )}
              <text
                x={i ? right + 8 : left - 8}
                y={t.y + 3.5}
                textAnchor={i ? "start" : "end"}
                fill={secondary ? color(i) : "var(--muted)"}
              >
                {t.label}
              </text>
            </g>
          )),
        )}
        {Array.from({ length: labelCount }, (_, j) => {
          const i = Math.round(
            (j * (dates.length - 1)) / Math.max(1, labelCount - 1),
          );
          const label = monthTicks
            ? `${prettyDate(dates[i]).slice(0, 3)} ’${dates[i].slice(2, 4)}`
            : prettyDate(dates[i]);
          return (
            <text
              key={i}
              fill="var(--muted)"
              textAnchor="middle"
              x={Math.min(width - 26, Math.max(26, x(i)))}
              y={height + 40}
            >
              {label}
            </text>
          );
        })}
        {series.map((m, i) => {
          const y = axes[i].y;
          const c = color(i);
          const segments: number[][] = [];
          let current: number[] = [];
          const bars: string[] = [];
          const partial: string[] = [];
          for (const [index, date] of dates.entries()) {
            const value = m.values[date];
            if (value == null) {
              current = [];
              continue;
            }
            if (m.bars && value > 0) {
              const l = mark(index, i) - barWidth / 2;
              const target =
                m.total && periods?.[date].partial ? partial : bars;
              target.push(
                "M" +
                  l +
                  " " +
                  y(0) +
                  "V" +
                  y(value) +
                  "h" +
                  barWidth +
                  "V" +
                  y(0) +
                  "Z",
              );
            }
            if (!current.length) segments.push(current);
            current.push(index);
          }
          const discrete = m.id === "clarity" && !periods;
          const paths = discrete
            ? []
            : segments.map((indices) =>
                indices
                  .map(
                    (n) =>
                      `${x(n).toFixed(2)},${y(m.values[dates[n]]).toFixed(2)}`,
                  )
                  .join(" L"),
              );
          const dots = segments.flatMap((seg) =>
            m.bars
              ? seg.filter((n) => m.values[dates[n]] === 0)
              : discrete || seg.length === 1 || dates.length <= 35
                ? seg
                : [],
          );
          return (
            <g key={m.id}>
              <defs>
                {partial.length > 0 && (
                  <pattern
                    id={`${id}partial${i}`}
                    width="6"
                    height="6"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <rect width="6" height="6" fill={c} opacity=".18" />
                    <rect width="2" height="6" fill={c} opacity=".65" />
                  </pattern>
                )}
                <linearGradient id={id + i} x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor={c} stopOpacity=".21" />
                  <stop offset="1" stopColor={c} stopOpacity=".005" />
                </linearGradient>
              </defs>
              {partial.length > 0 && (
                <path d={partial.join(" ")} fill={`url(#${id}partial${i})`} />
              )}
              {m.bars ? (
                <path
                  d={bars.join(" ")}
                  fill={c}
                  opacity={secondary ? 0.56 : 0.86}
                />
              ) : (
                !discrete && (
                  <>
                    {!secondary && (
                      <path
                        d={paths
                          .map(
                            (p, j) =>
                              "M" +
                              p +
                              " V" +
                              (height + 14) +
                              " H" +
                              x(segments[j][0]) +
                              " Z",
                          )
                          .join(" ")}
                        fill={`url(#${id}${i})`}
                      />
                    )}
                    <path
                      d={paths.map((p) => `M${p}`).join(" ")}
                      stroke={c}
                      strokeWidth={dates.length > 160 ? 1.45 : 2.15}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      fill="none"
                    />
                  </>
                )
              )}
              {dots.map((n) => (
                <circle
                  key={n}
                  cx={mark(n, i)}
                  cy={y(m.values[dates[n]])}
                  r={
                    m.bars
                      ? m.values[dates[n]] === 0
                        ? 1.8
                        : 0
                      : discrete
                        ? Math.min(5, Math.max(1.8, spacing * 0.38))
                        : dates.length <= 14
                          ? 3.2
                          : 2.4
                  }
                  fill={c}
                  stroke="var(--panel)"
                  strokeWidth={m.bars || (discrete && spacing < 5) ? 0 : 1.2}
                />
              ))}
            </g>
          );
        })}
        {focus != null && (
          <g>
            <line
              x1={x(focus)}
              x2={x(focus)}
              y1="8"
              y2={height + 14}
              stroke="var(--muted)"
              strokeDasharray="3 3"
            />
            {series.map((m, i) =>
              m.values[dates[focus]] == null ? null : (
                <circle
                  key={m.id}
                  cx={mark(focus, i)}
                  cy={axes[i].y(m.values[dates[focus]])}
                  r={5}
                  fill={color(i)}
                  stroke="var(--panel)"
                  strokeWidth="2.5"
                />
              ),
            )}
          </g>
        )}
      </svg>
      <input
        aria-label="Explore chart by date"
        type="range"
        min="0"
        max={dates.length - 1}
        step="1"
        value={focus ?? dates.length - 1}
        aria-valuetext={
          dateLabel(dates[focus ?? dates.length - 1]) +
          ", " +
          at(focus ?? dates.length - 1)
        }
        onChange={(e) => setCursor(+e.target.value)}
        onFocus={() => setCursor((v) => v ?? dates.length - 1)}
        onBlur={() => setCursor(undefined)}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.blur();
        }}
        style={{ left: left + pad, width: Math.max(1, right - left - 2 * pad) }}
      />
      {tooltip && focus != null && (
        <div
          className="tip"
          style={{
            left: Math.max(
              0,
              Math.min(
                width - 209,
                x(focus) + (x(focus) > width * 0.52 ? -222 : 14),
              ),
            ),
          }}
        >
          <div>{dateLabel(tooltip)}</div>
          {series.map((m, i) => (
            <div className="row" key={m.id}>
              <span style={{ color: color(i) }}>
                {m.name}
                {(periods || m.omitted?.[tooltip]) && (
                  <small>{coverage(tooltip, i)}</small>
                )}
              </span>
              <b>{pointLabel(m, tooltip)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
