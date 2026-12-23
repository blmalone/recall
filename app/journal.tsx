import { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Download,
  Pencil,
  ShieldCheck,
} from "lucide-react";
import { days, prettyDate, shift } from "../lib/calendar";
import {
  hasDaily,
  impactLabels,
  journalStats,
  journalTimeline,
  medication,
  moods,
  patternKeys,
  patterns,
  screenHistory,
  screenScore,
  symptoms,
  type Journal,
  type JournalEntry,
} from "../lib/journal";
import { type Model, format, groupTrend, mean } from "../lib/metrics";
import { Chart } from "./chart";
import type { Controls } from "./client";
import { Face, QuickMood } from "./mood";
import { JournalEditor, type Editing } from "./journal-editor";

function DayDetail({ e }: { e: JournalEntry }) {
  return (
    <div className="journalDetail">
      <div>
        {e.pattern && (
          <b style={{ color: patterns[e.pattern].color }}>
            {patterns[e.pattern].label}
          </b>
        )}
        {e.impact != null && <span>Impact · {impactLabels[e.impact]}</span>}
      </div>
      {!!e.symptoms?.length && (
        <p>{e.symptoms.map((k) => symptoms[k]).join(" · ")}</p>
      )}
      {e.medication && (
        <p className="journalMarker">◇ {medication[e.medication]}</p>
      )}
      {e.note && <p className="journalNote">{e.note}</p>}
    </div>
  );
}

function CalendarPlot({
  journal,
  day,
  select,
  start,
  today,
}: {
  journal: Journal;
  day: string;
  select: (day: string) => void;
  start: string;
  today: string;
}) {
  const timeline = journalTimeline(journal, start, today);
  const { groups, interval, labeled, counts, total } = timeline;
  const previous = journalStats(
    journal,
    days(shift(start, -total), shift(start, -1)),
  );
  const index = groups.findIndex((g) => g.start <= day && day <= g.end);
  const chosen = groups[index];
  const marker = chosen && journal[chosen.start]?.entry.medication;
  const dense = groups.length > 45;
  const rangeLabel = chosen
    ? prettyDate(chosen.start, "long") +
      (interval === "day" ? "" : " – " + prettyDate(chosen.end, "long"))
    : "";
  return (
    <>
      <div className="journalCounts">
        {patternKeys.map((key) => (
          <div key={key}>
            <span>
              <i style={{ background: patterns[key].color }} />
              {patterns[key].label}
            </span>
            <strong>{labeled ? counts[key] : "—"}</strong>
            {labeled > 0 && (
              <small> {Math.round((100 * counts[key]) / labeled)}%</small>
            )}
          </div>
        ))}
      </div>
      <p className="journalCaption">
        Pattern marked on {labeled} of {total} days. Percentages use marked days
        only.
      </p>
      <div className={"journalPlot" + (dense ? " dense" : "")}>
        {groups.map((g, i) => (
          <div
            key={g.start}
            className={index === i ? "period chosen" : "period"}
          >
            <div className="patternBar">
              {patternKeys.map(
                (key) =>
                  g.counts[key] > 0 && (
                    <span
                      key={key}
                      style={{
                        height: (100 * g.counts[key]) / g.total + "%",
                        background: patterns[key].color,
                      }}
                    />
                  ),
              )}
            </div>
            {g.changes.length > 0 && <i />}
          </div>
        ))}
        <input
          type="range"
          aria-label="Browse journal timeline"
          min={0}
          max={groups.length - 1}
          value={Math.max(0, index)}
          aria-valuetext={rangeLabel}
          onChange={(event) => {
            const group = groups[Number(event.target.value)];
            select(group.dates.findLast((d) => !!journal[d]) ?? group.end);
          }}
        />
      </div>
      <div className="journalPlotDates">
        <span>{prettyDate(start, "long")}</span>
        <span>{prettyDate(today, "long")}</span>
      </div>
      <div className="timelineKey">
        <span>
          {interval === "day"
            ? "One bar per day"
            : interval === "week"
              ? "Days grouped by week"
              : "Days grouped by month"}{" "}
          · Dark gaps are unmarked
        </span>
        {timeline.changes.length > 0 && <span>◇ Medication event</span>}
      </div>
      {chosen && (
        <div className="plotReadout">
          <strong>{rangeLabel}</strong>
          <span>
            {chosen.labeled
              ? patternKeys
                  .filter((k) => chosen.counts[k])
                  .map(
                    (k) =>
                      (interval === "day" ? "" : chosen.counts[k] + " × ") +
                      patterns[k].label,
                  )
                  .join(" · ")
              : "No pattern marked"}
            {chosen.changes.length > 0 &&
              (interval === "day" && marker
                ? " · " + medication[marker]
                : " · " +
                  chosen.changes.length +
                  " medication event" +
                  (chosen.changes.length === 1 ? "" : "s"))}
          </span>
        </div>
      )}
      {previous.labeled > 0 && labeled > 0 && (
        <p className="journalCompare">
          In the previous {total} days, you marked {previous.labeled} days.{" "}
          {patternKeys
            .map((k) => patterns[k].label + " " + previous.counts[k])
            .join(" · ")}
          . Missing days can affect comparisons.
        </p>
      )}
      {timeline.ratedImpact > 0 && (
        <p className="journalCompare">
          Symptoms interfered a lot or prevented usual activities on{" "}
          {timeline.affected} of {timeline.ratedImpact} days with an impact
          rating.
        </p>
      )}
    </>
  );
}

function TwoWeek({
  journal,
  today,
  edit,
  trend,
}: {
  journal: Journal;
  today: string;
  edit: (day: string) => void;
  trend: Controls["trend"];
}) {
  const { last, history, due, next } = screenHistory(journal, today);
  const result = (date: string) => {
    const pair = journal[date].entry.phq;
    return pair && screenScore(pair);
  };
  const score = last ? result(last) : undefined;
  return (
    <section className="panel twoWeek">
      <div className="row">
        <h2>Two-week check</h2>
        <span className="journalTag">PHQ-2</span>
      </div>
      {score !== undefined && last && (
        <>
          <div className="screenScore">
            <strong>
              {score}
              <small>/6</small>
            </strong>
            <span>
              Last check<small>{prettyDate(last, "long")}</small>
            </span>
          </div>
          {score >= 3 && (
            <p className="checkAdvice">
              A score of 3 or more is a reason to discuss your symptoms with a
              clinician. It doesn’t establish a diagnosis.
            </p>
          )}
        </>
      )}
      <p>
        Two questions about loss of interest and low mood over the past two
        weeks. Higher scores mean more frequent symptoms.
      </p>
      {due ? (
        <button
          className="button subtle"
          type="button"
          onClick={() => edit(today)}
        >
          Take optional check <ChevronRight />
        </button>
      ) : (
        next && <small>Next check available {prettyDate(next, "long")}</small>
      )}
      {last && (
        <div className="previousChecks">
          <button className="link" type="button" onClick={() => edit(last)}>
            Edit latest check
          </button>
          {history.length > 1 && (
            <button
              type="button"
              className="link"
              onClick={() => trend("phq2", last)}
            >
              View trend <ArrowUpRight />
            </button>
          )}
        </div>
      )}
      {history.length > 1 && (
        <details>
          <summary>All checks ({history.length})</summary>
          <div>
            {[...history].reverse().map((date) => (
              <button
                type="button"
                className="row"
                onClick={() => edit(date)}
                key={date}
              >
                {prettyDate(date, "long")}{" "}
                <span>
                  {result(date)}/6 <Pencil />
                </span>
              </button>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

/** Use the same faces as the daily check-in. A blank date is editable,
 * and never stands for a neutral rating. */
function MoodCalendar({
  dates,
  journal,
  selected,
  select,
}: {
  dates: string[];
  journal: Journal;
  selected: string;
  select: (day: string) => void;
}) {
  const offset = (new Date(dates[0]).getUTCDay() + 6) % 7;
  return (
    <fieldset className="moodCalendar" aria-label="Last four weeks">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
        <small aria-hidden="true" key={d}>
          {d}
        </small>
      ))}
      {dates.map((date, index) => {
        const entry = journal[date]?.entry;
        const mood = entry?.mood;
        const details = !!entry && hasDaily({ ...entry, mood: undefined });
        return (
          <button
            key={date}
            type="button"
            data-mood={mood}
            data-detail={details || undefined}
            style={index === 0 ? { gridColumnStart: offset + 1 } : undefined}
            aria-label={
              prettyDate(date, "full") +
              ", " +
              (mood ? moods[mood - 1] : "no mood logged") +
              (details ? ", has details" : "")
            }
            aria-current={selected === date ? "date" : undefined}
            onClick={() => select(date)}
          >
            <small>
              {prettyDate(date, date.endsWith("-01") ? "short" : "number")}
            </small>
            {mood ? <Face level={mood} /> : <span aria-hidden="true" />}
          </button>
        );
      })}
    </fieldset>
  );
}

function MoodOverview({
  model,
  start,
  trend,
  selected,
  select,
}: {
  model: Model;
  selected: string;
  select?: (day: string) => void;
  start: string;
  trend: Controls["trend"];
}) {
  const { metrics, today } = model;
  const metric = metrics.mood;
  const dates = days(start, today);
  const { n, avg } = mean(dates.map((d) => metric.values[d]));
  const previous = mean(
    days(shift(start, -dates.length), shift(start, -1)).map(
      (d) => metric.values[d],
    ),
  );
  const grouped =
    dates.length > 92
      ? groupTrend(dates, [metric], dates.length > 548 ? "month" : "week")
      : undefined;
  const anyMood = Object.keys(metric.values).length > 0;
  if (
    !anyMood &&
    (!select ||
      !dates.some(
        (d) => model.data.journal?.[d] && hasDaily(model.data.journal[d].entry),
      ))
  )
    return null;
  return (
    <section className="panel moodHistory">
      <div className="row">
        <h2>Daily mood</h2>
        {anyMood && (
          <button
            className="link"
            type="button"
            onClick={() => trend(metric.id, today)}
          >
            Compare <ArrowUpRight />
          </button>
        )}
      </div>
      {n > 0 && (
        <div className="moodMean">
          <strong>{format(metric, avg)}</strong>
          <span>
            Average · {n} of {dates.length} days
          </span>
        </div>
      )}
      {select ? (
        <>
          <MoodCalendar
            journal={model.data.journal ?? {}}
            dates={dates}
            selected={selected}
            select={select}
          />
          <small>Tap a day to view or edit. A dot marks extra details.</small>
        </>
      ) : (
        <>
          <Chart
            key={start}
            dates={grouped?.dates ?? dates}
            primary={grouped?.series[0] ?? metric}
            periods={grouped?.periods}
            small
          />
          <small>
            {grouped
              ? dates.length > 548
                ? "Monthly averages"
                : "Weekly averages"
              : "Daily values"}{" "}
            · 1 very low – 5 very good · Unlogged days excluded
          </small>
        </>
      )}
      {previous.n > 0 && (
        <p>
          Previous {dates.length} days · {format(metric, previous.avg)} on{" "}
          {previous.n} recorded days
        </p>
      )}
    </section>
  );
}

function Guidance() {
  return (
    <aside className="journalSafety">
      <ShieldCheck />
      <div>
        <h3>For reflection and appointments</h3>
        <p>
          A window is a period of relief, a wave is a flare. You choose these
          labels. They can’t distinguish withdrawal from returning symptoms or
          show when to change a dose. Plan medication changes with your
          prescriber and contact them promptly if symptoms worsen.
        </p>
        <p>
          No one monitors this journal. If you feel unsafe or might harm
          yourself, seek urgent help from local emergency services now.
        </p>
        <details>
          <summary>About the measures</summary>
          <p>
            The optional labels are personal observations.{" "}
            <a
              target="_blank"
              rel="noreferrer"
              href="https://www.nice.org.uk/guidance/ng215/evidence/d-withdrawal-symptoms-pdf-11018568641#page=77"
            >
              NICE describes windows and waves
            </a>{" "}
            as terms used by patient groups. Neither is a clinical stage.
          </p>
          <p>
            The{" "}
            <a
              target="_blank"
              rel="noreferrer"
              href="https://pubmed.ncbi.nlm.nih.gov/14583691/"
            >
              PHQ-2
            </a>{" "}
            is a studied screen for depressive symptoms. Each answer adds 0–3
            points. Any score can miss distress. Talk with a clinician about
            concerns regardless of the score.{" "}
            <a
              target="_blank"
              rel="noreferrer"
              href="https://www.nice.org.uk/guidance/ng222/chapter/Recommendations#stopping-antidepressant-medication"
            >
              NICE guidance on stopping antidepressants
            </a>
            .
          </p>
        </details>
      </div>
    </aside>
  );
}

export function MoodJournal({
  model,
  reload,
  trend,
  initial,
  recordJournal,
}: { initial?: string } & Controls) {
  const { today, data } = model;
  const journal = data.journal ?? {};
  const dates = Object.keys(journal).sort();
  const [date, setDate] = useState(initial);
  const checkIn = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState(
    initial && initial < shift(today, -27) ? 0 : 28,
  );
  const [editing, setEditing] = useState<Editing>();
  const day = date && date <= today ? date : today;
  const entry = journal[day]?.entry;
  const daily = entry && hasDaily({ ...entry, mood: undefined });
  const patternsLogged = dates.some((d) => {
    const e = journal[d].entry;
    return e.pattern || e.impact != null || e.medication;
  });
  const first = [dates[0] ?? today, day, shift(today, -27)].sort()[0];
  const start = range ? shift(today, 1 - range) : first;
  function choose(d: string) {
    setDate(d === today ? undefined : d);
    if (d < start) setRange(0);
  }
  return (
    <div className="journal">
      <a className="link journalBack" href="#overview">
        <ArrowLeft /> Overview
      </a>
      <div className="pageTitle">
        <h1>Mood history</h1>
        {dates.length > 0 && (
          <button
            type="button"
            className="button subtle"
            onClick={() => setEditing({ mode: "data", journal })}
          >
            <Download />
            Journal data
          </button>
        )}
      </div>
      <div className="journalToolbar">
        <span>
          {prettyDate(start, "long")} – {prettyDate(today, "long")}
        </span>
        <div className="journalRanges">
          {[28, 90, 365, 0].map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={range === n}
              onClick={() => {
                setRange(n);
                if (n && day < shift(today, 1 - n)) setDate(undefined);
              }}
            >
              {n === 365 ? "1Y" : n ? n + "D" : "All"}
            </button>
          ))}
        </div>
      </div>
      <div className="moodHistoryTop">
        <div ref={checkIn}>
          <QuickMood
            recordJournal={recordJournal}
            key={day}
            day={day}
            choose={choose}
            model={model}
            reload={reload}
          />
          {daily && <DayDetail e={entry} />}
        </div>
        <MoodOverview
          model={model}
          start={start}
          trend={trend}
          selected={day}
          select={
            range === 28
              ? (date) => {
                  choose(date);
                  if (
                    checkIn.current &&
                    checkIn.current.getBoundingClientRect().top < 0
                  ) {
                    checkIn.current.scrollIntoView({
                      block: "start",
                      behavior: window.matchMedia(
                        "(prefers-reduced-motion: reduce)",
                      ).matches
                        ? "instant"
                        : "smooth",
                    });
                  }
                }
              : undefined
          }
        />
      </div>
      <div className={"journalGrid" + (patternsLogged ? "" : " noContext")}>
        {patternsLogged && (
          <section className="panel journalHistory">
            <h2>Windows &amp; waves</h2>
            <CalendarPlot
              day={day}
              select={choose}
              today={today}
              start={start}
              journal={journal}
            />
          </section>
        )}
        <TwoWeek
          journal={journal}
          today={today}
          edit={(day) => setEditing({ mode: "screen", day, row: journal[day] })}
          trend={trend}
        />
      </div>
      <Guidance />
      {editing && (
        <JournalEditor
          editing={editing}
          reload={reload}
          close={() => setEditing(undefined)}
        />
      )}
    </div>
  );
}
