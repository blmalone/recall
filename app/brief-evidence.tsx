import { useMemo, useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import type { BriefReport } from "../lib/brief";
import type { overnight } from "../lib/overnight";
import type { Comparison, Fact } from "../lib/brief-facts";
import {
  describeMorning,
  matchMorning,
  type Morning,
} from "../lib/brief-pattern";
import { days, fromNoon, prettyDate, shift } from "../lib/calendar";
import { readingFor } from "../lib/focus";
import { clockLabel, format, mean, type Model } from "../lib/metrics";
import type { Controls } from "./client";

type Props = Pick<Controls, "model" | "trend">;
type Reading = NonNullable<Fact["reading"]>;

function amount(n: number, unit: string) {
  if (unit === "min from midnight") return clockLabel(n);
  const value = n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return (
    value + (!unit || unit.startsWith("/") || unit === "%" ? "" : " ") + unit
  );
}

// Rebuild the sparkline from the open dashboard. Never join missing days
// or attach a newer chart to an older brief with different statistics.
function Sparkline({
  model,
  id,
  day,
  reading,
}: {
  model: Model;
  id: string;
  day: string;
  reading: Reading;
}) {
  const m = model.metrics[id];
  const { avg, value, n, method } = reading;
  if (avg == null || m?.values[day] !== value) return null;
  const series = days(shift(day, -30), shift(day, -1)).map((date) => {
    if (method && readingFor(model.data.focus?.[date], id)?.input !== method)
      return undefined;
    const v = m.values[date];
    return m.group === "Hevy" && !v ? undefined : v;
  });
  const previous = mean(series);
  if (
    previous.n !== n ||
    previous.avg == null ||
    Math.abs(previous.avg - avg) > 1e-6
  )
    return null;
  series.push(value);
  const points = series.filter((v) => v != null);
  const min = Math.min(...points);
  const span = Math.max(...points) - min;
  const y = (v: number) => (span ? 29 - (24 * (v - min)) / span : 17);
  const path = series
    .map((v, i) =>
      v == null
        ? ""
        : `${series[i - 1] == null ? "M" : "L"}${i * 4 + 4} ${y(v)}`,
    )
    .join(" ");
  return (
    <svg className="briefSpark" viewBox="0 0 128 34" aria-hidden="true">
      <path
        d={`M2 ${y(avg)}H126`}
        stroke="var(--muted)"
        strokeOpacity=".65"
        strokeDasharray="3 3"
      />
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {series.map((v, i) =>
        v != null && series[i - 1] == null && series[i + 1] == null ? (
          <circle
            key={i}
            cx={i * 4 + 4}
            cy={y(v)}
            r="1.5"
            fill="currentColor"
          />
        ) : null,
      )}
      <circle
        cx="124"
        cy={y(value)}
        r="3.2"
        stroke="var(--panel)"
        fill="var(--green)"
      />
    </svg>
  );
}

function Observation({
  model,
  fact,
  reading,
}: {
  model: Model;
  fact: Fact;
  reading: Reading;
}) {
  const { avg, n, unit, value } = reading;
  const day = fact.through ?? shift(model.today, -(reading.ago ?? 0));
  const when =
    day === model.today
      ? "Today"
      : day === shift(model.today, -1)
        ? "Yesterday"
        : prettyDate(day);
  const m = model.metrics[fact.metric];
  const show = (v: number, delta = false) =>
    m && m.unit === unit
      ? format(m, v, delta)
      : (delta && v > 0 ? "+" : "") + amount(v, unit);
  return (
    <span className="briefReading">
      <span>
        <b>{fact.label}</b>
        <span className="briefValue">
          {show(value)}
          {avg != null && show(value) !== show(avg) && (
            <small>{show(value - avg, true)}</small>
          )}
        </span>
        <small>
          {when}
          {avg != null && (
            <>
              {" "}
              · 30-day avg {show(avg)} ({n}
              {m?.group === "Hevy" ? " logged" : ""} days)
            </>
          )}
          {reading.method && ` · ${reading.method}`}
        </small>
      </span>
      <Sparkline model={model} id={fact.metric} day={day} reading={reading} />
    </span>
  );
}

const confidence = {
  repeated: "Consistent in earlier and later records",
  mixed: "Earlier and later records differed",
  limited: "Too few days to check consistency over time",
  even: "Similar averages",
};

function Compare({
  comparison,
  window,
  current,
}: {
  comparison: Comparison;
  window?: string;
  current?: number;
}) {
  const { left, right, unit, support, note } = comparison;
  const groups = [left, right];
  if (current != null) groups.push({ label: "Today", avg: current, n: 1 });
  const max = Math.max(...groups.map((g) => g.avg));
  const bars =
    max > 0 && groups.every((g) => g.avg >= 0) && unit !== "min from midnight";
  return (
    <span className="briefCompare">
      {groups.map((group, i) => (
        <span className="briefGroup" key={group.label} data-today={i === 2}>
          <span>
            {group.label} {i !== 2 && <small>· {group.n} days</small>}
          </span>
          <b>
            {amount(group.avg, unit)}
            {i !== 2 && <small> avg</small>}
          </b>
          {bars && (
            <span className="briefTrack" aria-hidden="true">
              <span style={{ width: (group.avg / max) * 100 + "%" }} />
            </span>
          )}
        </span>
      ))}
      <small>
        {[confidence[support], window, note].filter(Boolean).join(" · ")}
      </small>
    </span>
  );
}

function MorningTimeline({
  morning,
  model,
}: {
  morning: Morning;
  model: Model;
}) {
  const { today, metrics } = model;
  const { conditions, recent } = morning;
  const rows = useMemo(
    () =>
      days(shift(today, -30), shift(today, -1)).map((day) => ({
        day,
        matched: matchMorning(conditions, metrics, day),
      })),
    [conditions, metrics, today],
  );
  const [selected, select] = useState<number>();
  // Never draw partial or re-synced records as though they were the
  // original comparison. The saved brief holds only aggregate counts.
  if (
    !recent?.total ||
    rows.filter((r) => r.matched != null).length !== recent.total ||
    rows.filter((r) => r.matched).length !== recent.similar
  )
    return null;
  const i = selected ?? 29;
  const { day, matched } = rows[i];
  const readings =
    matched == null
      ? "Gap"
      : conditions
          .map(({ metric }) => {
            const m = metrics[metric];
            return format(m, m.values[day]);
          })
          .join(" · ");
  const text = `${prettyDate(day)} · ${readings}${matched ? " · Match" : ""}`;
  const missing = 30 - recent.total;
  return (
    <div className="briefTimeline">
      <div aria-hidden="true">
        {rows.map((row, n) => (
          <i
            key={row.day}
            data-match={row.matched}
            data-current={n === selected}
          />
        ))}
      </div>
      <small>
        {selected == null ? (
          <>
            Prior 30 days ·{" "}
            <b>
              {recent.similar} {recent.similar === 1 ? "match" : "matches"}
            </b>
            {!!missing && ` · ${missing} ${missing === 1 ? "gap" : "gaps"}`}
          </>
        ) : (
          text
        )}
      </small>
      <input
        type="range"
        min="0"
        max="29"
        value={i}
        aria-label="Prior 30 mornings"
        aria-valuetext={text}
        title="Slide to inspect each morning"
        onChange={(e) => select(Number(e.target.value))}
        onFocus={() => select(i)}
        onBlur={() => select(undefined)}
        onPointerDown={() => select(i)}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.blur();
        }}
      />
    </div>
  );
}

function Similar({
  morning,
  comparison,
  model,
  metric,
}: {
  morning: Morning;
  comparison?: Comparison;
  model: Model;
  metric: string;
}) {
  const { conditions, similar, total, outcome, reactions } = morning;
  const test = readingFor(model.data.focus?.[model.today], metric);
  const comparable =
    !morning.test ||
    (test?.input === morning.test.input &&
      fromNoon(test.recorded, model.data.settings.zone) === morning.test.pm);
  const current = comparable
    ? model.metrics[metric]?.values[model.today]
    : undefined;
  return (
    <section className="briefSimilar" aria-label="Mornings like this">
      <div>
        <h4>
          Mornings like this{" "}
          <span>
            {similar} of {total}
          </span>
        </h4>
        <p>{describeMorning(conditions)}.</p>
        <MorningTimeline morning={morning} model={model} />
        <small>Up to a year · Each morning uses its own 30-day baseline.</small>
      </div>
      {comparison ? (
        <div>
          <h4>{outcome}</h4>
          <Compare comparison={comparison} current={current} />
        </div>
      ) : (
        <div>
          <h4>Reaction time</h4>
          {reactions && (
            <p>
              {reactions.similar} {reactions.similar === 1 ? "test" : "tests"}{" "}
              on similar days · {reactions.other} on other days
            </p>
          )}
          <small>
            {reactions && Math.min(reactions.similar, reactions.other) >= 7
              ? "One result could change the direction of the comparison."
              : "Needs at least 7 tests in each group with the same input and time of day."}
            {reactions?.note && (
              <span className="briefMethod">Tests · {reactions.note}</span>
            )}
          </small>
        </div>
      )}
    </section>
  );
}

function Finding({ fact, model, trend }: Props & { fact: Fact }) {
  const { metric, label, reading, comparison, period, paired } = fact;
  const window = period === "all" ? "All history" : (period ?? "90") + " days";
  const content = reading ? (
    <Observation model={model} fact={fact} reading={reading} />
  ) : (
    <span className="briefText">
      <b>{label}</b>
      {comparison ? (
        <Compare comparison={comparison} window={window} />
      ) : (
        <small>{fact.detail}</small>
      )}
    </span>
  );
  if (fact.standalone) return <div className="briefFinding">{content}</div>;
  return (
    <button
      type="button"
      className="briefFinding"
      onClick={() =>
        trend(
          metric,
          fact.through ?? shift(model.today, -(reading?.ago ?? 0)),
          {
            period: period ?? (paired ? "90" : "30"),
            overlay: fact.overlay,
          },
        )
      }
    >
      {content}
      <ArrowUpRight />
    </button>
  );
}

export function BriefEvidence({
  report,
  local,
  model,
  trend,
}: Props & {
  report?: BriefReport;
  local?: ReturnType<typeof overnight>;
}) {
  const facts = report?.evidence ?? [];
  const extra = report?.comparisons ?? [];
  const show = (fact: Fact, i: number) => (
    <Finding
      key={fact.metric + fact.label + i}
      fact={fact}
      model={model}
      trend={trend}
    />
  );
  const paired =
    extra.length ||
    local?.pattern?.paired ||
    [...facts, ...(local?.evidence ?? [])].some((f) => f.paired);
  const similar = (pattern?: Fact) =>
    pattern?.morning && (
      <Similar
        morning={pattern.morning}
        comparison={pattern.comparison}
        model={model}
        metric={pattern.metric}
      />
    );
  return (
    <div className="briefEvidence">
      {similar(facts.find((f) => f.morning))}
      <div className="briefFacts">
        {facts.filter((f) => !f.morning).map(show)}
      </div>
      {!!extra.length && (
        <details className="briefExtra">
          <summary>
            {extra.length} other{" "}
            {extra.length === 1 ? "comparison" : "comparisons"} <ChevronDown />
          </summary>
          <div className="briefFacts">{extra.map(show)}</div>
        </details>
      )}
      {local && (
        <>
          {report && <div className="briefLocal">Oura · On this device</div>}
          {similar(local.pattern)}
          <div className="briefFacts">{local.evidence.map(show)}</div>
        </>
      )}
      <footer>
        {report && (
          <span>
            GPT‑6.3 Astra ·{" "}
            {new Date(report.at).toLocaleTimeString("en-US", {
              timeZone: model.data.settings.zone,
              hour: "numeric",
              minute: "2-digit",
            })}
            {!!report.sources?.length && (
              <span className="briefSources">
                Reviewed · {report.sources.join(" · ")}
              </span>
            )}
          </span>
        )}
        <span>
          {report && "AI can make mistakes. "}
          {local && !report && "Calculated on this device. "}
          {!!paired && "Patterns don’t establish cause."}
        </span>
      </footer>
    </div>
  );
}
