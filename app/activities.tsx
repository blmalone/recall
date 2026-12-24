import { useState, type ReactNode } from "react";
import {
  Activity,
  ArrowUpRight,
  Bike,
  Footprints,
  Mountain,
  Dumbbell,
  Waves,
  PersonStanding,
  ChevronDown,
  Leaf,
  Timer,
} from "lucide-react";
import { prettyDate } from "../lib/calendar";
import type { RingActivity, Weight } from "../lib/types";
import type { Controls } from "./client";
import { Picker } from "./shared";

function glyph(type: string) {
  if (/cycl|ride|bik/i.test(type)) return Bike;
  if (/running|^run\b|jog|trailrun/i.test(type)) return Timer;
  if (/hiking|hike|climb/i.test(type)) return Mountain;
  if (/walk|step/i.test(type)) return Footprints;
  if (/swim|surf|row|paddl/i.test(type)) return Waves;
  if (/strength|weight|lift/i.test(type)) return Dumbbell;
  if (/pilates|yoga|stretch/i.test(type)) return Leaf;
  if (/dance|sport|training/i.test(type)) return PersonStanding;
  return Activity;
}

export function duration(seconds: number) {
  if (seconds < 60) return Math.round(seconds) + " sec";
  const m = Math.round(seconds / 60);
  return m >= 60
    ? Math.floor(m / 60) + "h" + (m % 60 ? " " + (m % 60) + "m" : "")
    : m + " min";
}
type Entry = Pick<
  RingActivity,
  "sport" | "elapsed" | "meters" | "day" | "time"
>;
export function ActivityRow({
  entry,
  unit,
  children,
}: {
  entry: Entry;
  unit: Weight;
  children: ReactNode;
}) {
  const Icon = glyph(entry.sport);
  const miles = unit === "lb";
  const distance =
    entry.meters && entry.meters > 0
      ? (entry.meters / (miles ? 1609.344 : 1000)).toLocaleString("en-US", {
          maximumFractionDigits: 2,
        }) + (miles ? " mi" : " km")
      : "";
  const hour = Number(entry.time?.slice(0, 2));
  const clock =
    entry.time &&
    (hour % 12 || 12) + entry.time.slice(2) + (hour < 12 ? " AM" : " PM");
  return (
    <details className="activityRow">
      <summary>
        <span className="activityGlyph">
          <Icon aria-hidden="true" />
        </span>
        <span className="activityName">
          <b>{entry.sport}</b>
          <small>
            {prettyDate(entry.day, "long")}
            {clock && " · " + clock}
          </small>
        </span>
        <span className="activityFacts">
          {entry.elapsed != null && <b>{duration(entry.elapsed)}</b>}
          {distance && <small>{distance}</small>}
        </span>
        <ChevronDown aria-hidden="true" />
      </summary>
      <div className="activityExtra">{children}</div>
    </details>
  );
}

export function OuraActivities({
  date,
  controls,
}: {
  date: string;
  controls: Controls;
}) {
  const { model, trend, sync, busy } = controls;
  const source = model.data.sources.oura;
  const [sport, setSport] = useState("");
  const [count, setCount] = useState(3);
  const through = (source?.activities ?? []).filter((a) => a.day <= date);
  if (!through.length) return null;
  const options = [...new Set(through.map((a) => a.sport))].sort();
  const active = options.includes(sport) ? sport : "";
  const rows = active ? through.filter((a) => a.sport === active) : through;
  const current = rows.filter((a) => a.day === date).length;
  const visible = Math.max(current, count);
  return (
    <section className="panel activityFeed" aria-label="Oura activities">
      <div className="row">
        <h2>Oura activities</h2>
        {options.length > 1 && (
          <Picker
            label="Activity type"
            value={active}
            change={(k) => {
              setSport(k);
              setCount(3);
            }}
          >
            <option value="">All types</option>
            {options.map((type) => (
              <option key={type}>{type}</option>
            ))}
          </Picker>
        )}
      </div>
      {source?.unavailable?.includes("Workouts") && (
        <small role="status">
          Last available activities. Refresh to try again.
        </small>
      )}
      {rows.slice(0, visible).map((a, i) => {
        const facts = [
          a.effort && a.effort[0].toUpperCase() + a.effort.slice(1),
          a.kcal != null && Math.round(a.kcal) + " kcal",
          a.source,
        ].filter(Boolean);
        const metric =
          a.sport === "Activity" ? "ringWorkouts" : "activity:" + a.sport;
        return (
          <ActivityRow
            entry={a}
            unit={model.data.settings.weight}
            key={[a.day, a.time, a.sport, i].join("/")}
          >
            {facts.length > 0 && <small>{facts.join(" · ")}</small>}
            <button
              className="link"
              type="button"
              onClick={() => trend(metric, date)}
            >
              View trend <ArrowUpRight />
            </button>
          </ActivityRow>
        );
      })}
      <div className="row activityNav">
        {visible < rows.length ? (
          <button
            type="button"
            className="link"
            onClick={() => setCount(visible + 10)}
          >
            Show more <ChevronDown />
          </button>
        ) : (
          source?.connected &&
          !source.full && (
            <button
              type="button"
              className="link"
              disabled={!!busy}
              onClick={() => sync("oura", true)}
            >
              Load full history
            </button>
          )
        )}
        {count > 3 && (
          <button
            type="button"
            className="link secondary"
            onClick={() => setCount(3)}
          >
            Show less
          </button>
        )}
      </div>
    </section>
  );
}
