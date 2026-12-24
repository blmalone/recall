import { useMemo, useState } from "react";
import { HeartPulse } from "lucide-react";
import type { PulseTrace } from "../lib/types";

// Time, rather than the sample index, determines horizontal position. Break
// the line when the ring went quiet. Scrubbing selects only real samples.
export function TodayPulse({
  trace,
  zone,
}: {
  trace: PulseTrace;
  zone: string;
}) {
  const [at, setAt] = useState<number>();
  const { points } = trace;
  const latest = points.length - 1;
  const index = at == null ? latest : Math.min(at, latest);
  const [time, bpm] = points[index];
  const [start] = points[0];
  const span = points[latest][0] - start;
  const label = new Date(time).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
  });
  const { coords, path, dots } = useMemo(() => {
    const values = points.map(([, v]) => v);
    const min = Math.min(...values),
      max = Math.max(...values);
    const coords = points.map(([t, v]) => ({
      x: span ? ((t - start) / span) * 100 : 100,
      y: min === max ? 50 : 88 - ((v - min) / (max - min)) * 76,
    }));
    const gap = (i: number) =>
      !i || i >= points.length || points[i][0] - points[i - 1][0] > 15 * 60000;
    const path = coords
      .map(
        ({ x, y }, i) =>
          `${(gap(i) ? "M" : "L") + x.toFixed(3)} ${y.toFixed(2)}`,
      )
      .join(" ");
    const dots = coords.filter((_, i) => gap(i) && gap(i + 1));
    return { coords, path, dots };
  }, [points, span, start]);
  const pick = (position: number) => {
    const target = start + position * span;
    let left = 0,
      right = latest;
    while (left < right) {
      const mid = Math.floor((left + right) / 2);
      if (points[mid][0] < target) left = mid + 1;
      else right = mid;
    }
    setAt(
      left && target - points[left - 1][0] < points[left][0] - target
        ? left - 1
        : left,
    );
  };
  return (
    <section className="panel pulseStrip" aria-label="Today’s heart rate">
      <div className="pulseText">
        <HeartPulse aria-hidden="true" />
        <div>
          <h2>Heart rate</h2>
          <small>
            {index === latest ? "Latest" : "Sample"} ·{" "}
            <time dateTime={new Date(time).toISOString()}>{label}</time>
          </small>
        </div>
      </div>
      <div
        className="pulsePlot"
        role="slider"
        tabIndex={0}
        aria-label="Oura heart rate readings today"
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={index + 1}
        aria-valuetext={`${bpm} bpm at ${label}`}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse" && !e.buttons) return;
          const box = e.currentTarget.getBoundingClientRect();
          pick((e.clientX - box.left) / box.width);
        }}
        onPointerDown={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
          pick((e.clientX - box.left) / box.width);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") setAt(undefined);
        }}
        onPointerCancel={() => setAt(undefined)}
        onBlur={() => setAt(undefined)}
        onKeyDown={(e) => {
          switch (e.key) {
            case "ArrowLeft":
            case "ArrowDown":
              setAt(Math.max(0, index - 1));
              break;
            case "ArrowRight":
            case "ArrowUp":
              setAt(Math.min(latest, index + 1));
              break;
            case "Home":
              setAt(0);
              break;
            case "End":
            case "Escape":
              setAt(undefined);
              break;
            default:
              return;
          }
          e.preventDefault();
        }}
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {dots.map(({ x, y }) => (
          <i key={`${x}-${y}`} style={{ left: `${x}%`, top: `${y}%` }} />
        ))}
        <i
          className="pulseSelected"
          style={{ left: `${coords[index].x}%`, top: `${coords[index].y}%` }}
        />
      </div>
      <div className="pulseReading">
        {bpm} <small>bpm</small>
      </div>
    </section>
  );
}
