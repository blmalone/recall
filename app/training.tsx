import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Clock3,
  LoaderCircle,
  Search,
} from "lucide-react";
import { days, prettyDate, shift } from "../lib/calendar";
import { type Model, type Metric, peach, lilac } from "../lib/metrics";
import {
  type Exercise,
  type Lift,
  convertKg,
  type Weight,
  type Workout,
} from "../lib/types";
import {
  exerciseKey,
  exerciseHistory,
  type Performance,
  progression,
} from "../lib/training";
import { api, message, type Controls } from "./client";
import { Chart } from "./chart";
import { Modal } from "./shared";

function weightLabel(kg: number, unit: Weight) {
  return (
    convertKg(kg, unit).toLocaleString("en-US", { maximumFractionDigits: 2 }) +
    " " +
    unit
  );
}
function topSet(lift: Lift, unit: Weight) {
  return lift.kg
    ? weightLabel(lift.kg, unit) +
        (lift.assisted ? " assist" : "") +
        " × " +
        lift.reps
    : lift.reps + (lift.reps === 1 ? " rep" : " reps");
}
function delta(latest: Lift, previous: Lift, unit: Weight) {
  const load = latest.kg - previous.kg;
  const reps = latest.reps - previous.reps;
  return (
    [
      load &&
        (load > 0 ? "+" : "−") +
          weightLabel(Math.abs(load), unit) +
          (latest.assisted ? " assistance" : ""),
      reps &&
        (reps > 0 ? "+" : "−") +
          Math.abs(reps) +
          (Math.abs(reps) === 1 ? " rep" : " reps"),
    ]
      .filter(Boolean)
      .join(" · ") || "Same top set"
  );
}

function Progress({
  logs,
  date,
  unit,
}: {
  logs: Performance[];
  date: string;
  unit: Weight;
}) {
  const [count, setCount] = useState(8);
  const [latest, prior] = logs;
  const { best, mostReps, count: recent, daily } = progression(logs, date);
  const weighted = logs.some((row) => row.kg);
  const weight: Metric = {
    id: "load",
    name: latest.assisted ? "Assistance" : "Weight",
    unit,
    color: peach,
    group: "Hevy",
    values: Object.fromEntries(
      daily.map((row) => [row.day, convertKg(row.kg, unit)]),
    ),
  };
  const reps: Metric = {
    id: "reps",
    name: "Reps",
    unit: "reps",
    color: lilac,
    group: "Hevy",
    values: Object.fromEntries(daily.map((row) => [row.day, row.reps])),
  };
  return (
    <div className="liftHistory">
      <div className="topSet">
        <div>
          <small>Latest · {prettyDate(latest.day)}</small>
          <strong>{topSet(latest, unit)}</strong>
        </div>
        {prior && (
          <div>
            <small>Previous · {prettyDate(prior.day)}</small>
            <strong>{topSet(prior, unit)}</strong>
          </div>
        )}
      </div>
      <p className="liftDelta">
        {prior ? delta(latest, prior, unit) : "First recorded session"}
      </p>
      {daily.length > 1 && (
        <>
          <div className="liftLegend">
            {weighted && (
              <span>
                <i style={{ background: peach }} />
                {weight.name} ({unit})
              </span>
            )}
            <span>
              <i style={{ background: lilac }} />
              Reps
            </span>
          </div>
          <Chart
            dates={daily.map((row) => row.day)}
            primary={weighted ? weight : reps}
            secondary={weighted ? reps : undefined}
            small
          />
        </>
      )}
      <p className="liftNote">
        {weighted
          ? latest.assisted
            ? "Least assistance"
            : "Heaviest set"
          : "Most reps in one set"}{" "}
        per training day. {weighted && "More reps break ties. "}Warm-ups
        excluded.
      </p>
      <div className="liftBests">
        <div>
          <small>Best set</small>
          <b>{topSet(best, unit)}</b>
          <small>{prettyDate(best.day, "long")}</small>
        </div>
        <div>
          <small>Most reps</small>
          <b>{mostReps.totalReps}</b>
          <small>In one session</small>
        </div>
        <div>
          <small>Last 28 days</small>
          <b>{recent}</b>
          <small>{recent === 1 ? "Session" : "Sessions"}</small>
        </div>
      </div>
      <div className="liftTable">
        <div className="liftRow">
          <small>Session</small>
          <small>Top set</small>
          <small>Total reps</small>
        </div>
        {logs.slice(0, count).map((row) => (
          <div key={row.workout.id} className="liftRow">
            <span title={row.workout.title}>{prettyDate(row.day, "long")}</span>
            <b>{topSet(row, unit)}</b>
            <span>{row.totalReps}</span>
          </div>
        ))}
      </div>
      {logs.length > count && (
        <button
          type="button"
          className="link expand"
          onClick={() => setCount(count + 20)}
        >
          Show earlier sessions
        </button>
      )}
    </div>
  );
}

function Session({
  item,
  day,
  unit,
  history,
  select,
}: {
  item: Workout;
  day: string;
  unit: Weight;
  history: Map<string, Performance[]>;
  select: (key: string) => void;
}) {
  const [data, setData] = useState<Exercise[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api<{ exercises: Exercise[] }>(
      { op: "workout", id: item.id },
      controller.signal,
    )
      .then((v) => setData(v.exercises))
      .catch((e) => {
        if (!controller.signal.aborted) setError(message(e));
      });
    return () => controller.abort();
  }, [item.id]);
  return (
    <>
      <small>
        {prettyDate(day, "long")} · {Math.round(item.minutes)} min · {item.sets}{" "}
        sets · {item.reps} reps · {weightLabel(item.volume, unit)} lifted
      </small>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <LoaderCircle className="spin" aria-label="Loading exercises" />
      ) : !data.length ? (
        <p>No exercises recorded.</p>
      ) : (
        data.map((ex, i) => {
          const key = exerciseKey(ex.name);
          return (
            <div className="exercise" key={i}>
              {history.has(key) ? (
                <button
                  className="exerciseLink"
                  type="button"
                  onClick={() => select(key)}
                >
                  <b>{ex.name}</b>
                  <span>
                    Progress <ArrowUpRight />
                  </span>
                </button>
              ) : (
                <h3>{ex.name}</h3>
              )}
              {ex.sets.map((s, j) => (
                <div className="row" key={j}>
                  <small>
                    Set {j + 1}
                    {s.type !== "normal" ? " · " + s.type : ""}
                  </small>
                  <b>
                    {[
                      s.kg != null ? weightLabel(s.kg, unit) : "",
                      s.reps != null ? s.reps + " reps" : "",
                      s.seconds != null ? s.seconds + " s" : "",
                      s.meters != null ? s.meters + " m" : "",
                    ]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </b>
                </div>
              ))}
            </div>
          );
        })
      )}
    </>
  );
}

function LiftButton({
  logs,
  unit,
  select,
}: {
  logs: Performance[];
  unit: Weight;
  select: () => void;
}) {
  const latest = logs[0];
  const points = logs.slice(0, 12).reverse();
  const weighted = points.some((p) => p.kg);
  const values = points.map((p) => (weighted ? p.kg : p.reps));
  const max = Math.max(...values),
    min = Math.min(...values);
  const plot = values.map((v, i) => [
    2 + (66 * i) / Math.max(1, values.length - 1),
    max === min ? 13 : 22 - (18 * (v - min)) / (max - min),
  ]);
  return (
    <button type="button" className="liftButton" onClick={select}>
      <span>
        {latest.name}
        <small>
          {prettyDate(latest.day)} ·{" "}
          {logs[1] ? delta(latest, logs[1], unit) : "First session"}
        </small>
      </span>
      {values.length > 1 && (
        <svg
          viewBox="0 0 72 26"
          style={{ color: weighted ? peach : lilac }}
          role="img"
          aria-label={weighted ? "Recent working weights" : "Recent reps"}
        >
          <polyline
            points={plot.map((p) => p.join(",")).join(" ")}
            stroke="currentColor"
            fill="none"
            strokeWidth="1.6"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <circle
            cx={68}
            cy={plot[plot.length - 1][1]}
            r="2.8"
            fill="currentColor"
          />
        </svg>
      )}
      <b>{topSet(latest, unit)}</b>
      <ChevronRight />
    </button>
  );
}

function WorkoutButton({
  workout: w,
  day,
  unit,
  select,
}: {
  workout: Workout;
  day: string;
  unit: Weight;
  select: () => void;
}) {
  return (
    <button type="button" className="session" onClick={select}>
      <span className="stamp" title={prettyDate(day, "long")}>
        <small>{prettyDate(day).split(" ")[0]}</small>
        {prettyDate(day, "number")}
      </span>
      <span className="workoutTitle">
        {w.title}
        <small>
          <Clock3 />
          {Math.round(w.minutes)} min · {w.sets} sets
          {w.volume > 0 && " · " + weightLabel(w.volume, unit)}
        </small>
      </span>
      <ChevronRight />
    </button>
  );
}

export function Training({
  model,
  date,
  trend,
}: {
  model: Model;
  date: string;
  trend: Controls["trend"];
}) {
  const [list, setList] = useState<"workouts" | "exercises">();
  const [workoutId, setWorkout] = useState<string>();
  const [exercise, select] = useState<string>();
  const [search, setSearch] = useState("");
  const [count, setCount] = useState(12);
  const unit = model.data.settings.weight;
  const { workouts, history } = exerciseHistory(model.sessions, date);
  const recent = workouts[0];
  const selected = workouts.find((row) => row.workout.id === workoutId);
  const lifts = Array.from(history.entries());
  const logs = exercise ? history.get(exercise) : undefined;
  const matches = lifts
    .filter(([key]) => key.includes(exerciseKey(search)))
    .sort(([a], [b]) => a.localeCompare(b));
  const week = days(shift(date, -6), date);
  const flags = model.metrics.workoutDays?.values ?? {};
  const total = week.filter((d) => flags[d] === 1).length;
  function close() {
    setList(undefined);
    select(undefined);
    setWorkout(undefined);
    setSearch("");
    setCount(12);
  }
  const back =
    logs && selected
      ? selected.workout.title
      : list === "workouts"
        ? "Hevy workouts"
        : list === "exercises"
          ? "All exercises"
          : "";
  const title = logs?.[0].name ?? selected?.workout.title ?? back;
  return (
    <section className="panel training">
      <div className="row">
        <h2>Training</h2>
        {!!recent && (
          <button
            className="link"
            type="button"
            onClick={() => setList("workouts")}
          >
            Hevy history <ArrowUpRight />
          </button>
        )}
      </div>
      {model.metrics.workoutDays && (
        <button
          className="trainingWeek"
          type="button"
          onClick={() => trend("workoutDays", date)}
        >
          <span>
            <b>
              {week.some((d) => flags[d] != null)
                ? total + (total === 1 ? " day logged" : " days logged")
                : "No recent data"}
            </b>
            <small>Last 7 days</small>
          </span>
          <span className="weekDays">
            {week.map((d) => (
              <span
                key={d}
                role="img"
                data-state={flags[d] ?? "unknown"}
                aria-label={
                  prettyDate(d) +
                  (flags[d] === 1
                    ? " workout logged"
                    : flags[d] === 0
                      ? " no workout logged"
                      : " unknown")
                }
              >
                {prettyDate(d, "weekday")[0]}
              </span>
            ))}
          </span>
        </button>
      )}
      {recent ? (
        <WorkoutButton
          {...recent}
          unit={unit}
          select={() => setWorkout(recent.workout.id)}
        />
      ) : (
        <p>No Hevy workouts through {prettyDate(date, "long")}.</p>
      )}
      {!!lifts.length && (
        <>
          <div className="row liftHeader">
            <h3>Exercise progress</h3>
            <button
              className="link"
              type="button"
              onClick={() => setList("exercises")}
            >
              All exercises <ArrowUpRight />
            </button>
          </div>
          {lifts.slice(0, 2).map(([key, rows]) => (
            <LiftButton
              key={key}
              logs={rows}
              unit={unit}
              select={() => select(key)}
            />
          ))}
        </>
      )}
      {title && (
        <Modal key={title} title={title} close={close}>
          {(logs || selected) && back && (
            <button
              type="button"
              className="link trainingBack"
              onClick={() => (logs ? select(undefined) : setWorkout(undefined))}
            >
              <ArrowLeft />
              {back}
            </button>
          )}
          {logs ? (
            <Progress logs={logs} date={date} unit={unit} />
          ) : selected ? (
            <Session
              key={model.data.sources.hevy?.revision}
              item={selected.workout}
              day={selected.day}
              unit={unit}
              history={history}
              select={select}
            />
          ) : list === "exercises" ? (
            <>
              <label className="exerciseSearch">
                <Search />
                <input
                  type="search"
                  placeholder="Find an exercise"
                  aria-label="Find an exercise"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              {matches.map(([key, rows]) => (
                <LiftButton
                  key={key}
                  logs={rows}
                  unit={unit}
                  select={() => select(key)}
                />
              ))}
              {!matches.length && <p>No matching exercises.</p>}
            </>
          ) : (
            <>
              <button
                className="link"
                type="button"
                onClick={() => {
                  close();
                  trend("volume", date);
                }}
              >
                Weight lifted over time <ArrowUpRight />
              </button>
              {workouts.slice(0, count).map((row) => (
                <WorkoutButton
                  key={row.workout.id}
                  {...row}
                  unit={unit}
                  select={() => setWorkout(row.workout.id)}
                />
              ))}
              {workouts.length > count && (
                <button
                  type="button"
                  className="link expand"
                  onClick={() => setCount(count + 20)}
                >
                  Show earlier workouts
                </button>
              )}
            </>
          )}
        </Modal>
      )}
    </section>
  );
}
