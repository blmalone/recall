import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  RefreshCw,
  Settings2,
  Sunrise,
} from "lucide-react";
import type { BriefView } from "../lib/brief";
import type { Fact } from "../lib/brief-facts";
import type { Dashboard } from "../lib/types";
import { Problem } from "../lib/types";
import type { overnight } from "../lib/overnight";
import { api, type Controls, message } from "./client";
import { Modal } from "./shared";

type Status = NonNullable<Dashboard["dailyBrief"]>;
export function BriefSettings({
  status,
  reload,
  compact = false,
}: {
  status: Status;
  reload: Controls["reload"];
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { enabled } = status;
  async function change() {
    setSaving(true);
    setError("");
    try {
      await api({ op: "briefPreference", enabled: !enabled });
      if (!(await reload())) throw new Error();
      setOpen(false);
    } catch (e) {
      if (e instanceof Problem && [401, 409].includes(e.status)) await reload();
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className={
          compact
            ? enabled
              ? "icon briefConfig"
              : "link briefOpt"
            : "panel prefs row focusPrefs"
        }
        aria-label={compact && enabled ? "Daily brief settings" : undefined}
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        {compact ? (
          enabled ? (
            <Settings2 />
          ) : (
            <>
              Enable AI <ChevronRight />
            </>
          )
        ) : (
          <>
            <span>
              Daily brief
              <small>
                {enabled ? "GPT‑6.3 Astra · On" : "AI summaries off"}
              </small>
            </span>
            <ChevronRight />
          </>
        )}
      </button>
      {open && (
        <Modal
          title="Daily brief"
          close={() => {
            if (!saving) setOpen(false);
          }}
        >
          <div className="briefConsent">
            <p>
              GPT‑6.3 Astra writes one brief a day when you open Overview.
              Update it once if new data arrives.
            </p>
            <p>
              OpenAI receives summaries of up to 90 days of Hevy workouts, habit
              counts, mood, work ratings and focus tests.
            </p>
            <p>
              Oura data, names, notes, symptoms and medication details stay out.
            </p>
            <small>
              OpenAI may retain requests for up to 30 days for safety. Turning
              this off clears your saved brief.{" "}
              <a href="/privacy" target="_blank" rel="noreferrer">
                Privacy <ArrowUpRight />
              </a>
            </small>
            {error && <p role="alert">{error}</p>}
            <button
              type="button"
              className={"button" + (enabled ? " subtle" : "")}
              onClick={change}
              disabled={saving}
            >
              {saving
                ? "Saving…"
                : enabled
                  ? "Turn off and clear brief"
                  : "Turn on for my account"}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function useReport({ model, busy, reload }: Controls) {
  const { today, data } = model;
  const enabled = data.dailyBrief?.enabled && data.dailyBrief.available;
  const saved = data.dailyBrief?.saved;
  const [view, setView] = useState<BriefView | undefined>(() =>
    enabled && saved?.day === today ? { ...saved, state: "ready" } : undefined,
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);
  const manual = useRef(false);
  useEffect(() => {
    if (!enabled || busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      // A tab left in the background overnight must not spend today's call.
      // Returning to the app also reloads the dashboard and its consent.
      if (document.visibilityState !== "visible") return;
      const refresh = manual.current;
      manual.current = false;
      setLoading(refresh);
      setError("");
      try {
        const next = await api<BriefView>({ op: "dailyBrief", refresh });
        if (!active) return;
        if (next.day !== today) {
          await reload();
          return;
        }
        setView(next);
        if (next.state === "working") {
          setLoading(true);
          timer = setTimeout(load, 4000);
          return;
        }
      } catch (e) {
        if (!active) return;
        if (e instanceof Problem && [401, 403, 409].includes(e.status))
          await reload();
        setError(message(e));
      }
      if (active) setLoading(false);
    }
    // Let the initial provider refresh and rapid rating changes settle.
    timer = setTimeout(load, manual.current ? 0 : 650);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    enabled,
    today,
    busy,
    reload,
    version,
    data.journal,
    data.dailyBrief,
    data.workRatings,
    data.focus,
    data.sources.hevy?.revision,
    data.sources.habitkit?.revision,
  ]);
  return {
    view: enabled ? view : undefined,
    loading,
    error,
    refresh() {
      manual.current = !!view?.canRefresh && !error;
      setVersion((v) => v + 1);
    },
  };
}

export function DailyBrief(
  props: Controls & { ring: ReturnType<typeof overnight> },
) {
  const { model, ring, trend, reload } = props;
  const { data, today } = model;
  const status = data.dailyBrief;
  const { view, error, loading, refresh } = useReport(props);
  const report = view?.report;
  const active = status?.enabled;
  const state = view?.state;
  const facts: Fact[] = [
    ...(report?.evidence ?? []),
    ...(ring?.evidence ?? []),
  ];
  const waiting = active && status.available && !error && (!view || loading);
  const explanation =
    !status?.available && active
      ? "AI is unavailable."
      : state === "empty"
        ? "Log your mood, take a focus test or add a workout to start."
        : state === "limit"
          ? "Daily limit reached. Your next brief is tomorrow."
          : state === "failed"
            ? view?.canRefresh
              ? "No brief yet. You can try once more today."
              : "Couldn’t update. Try again tomorrow."
            : state === "changed"
              ? "New data available."
              : undefined;
  return (
    <section className="panel dailyBrief" aria-label="Today’s brief">
      <div className="row briefTop">
        <h2>
          <Sunrise /> Today’s brief
        </h2>
        {status && <BriefSettings status={status} reload={reload} compact />}
      </div>
      {report && (
        <div className="briefCopy">
          <h3>{report.headline}</h3>
          <p>{report.insight}</p>
          <p className="briefWatch">{report.watch}</p>
        </div>
      )}
      {ring && (
        <div className="briefOvernight">
          <span>Oura</span>
          <p>
            {ring.summary}
            {ring.pair && " " + ring.pair}
          </p>
        </div>
      )}
      {!active && !ring && (
        <p className="briefHint">
          A daily look at your training, mood and focus.
        </p>
      )}
      {active && (
        <div role="status" className="briefStatus">
          {waiting ? (
            <span>
              <LoaderCircle className="spin" />{" "}
              {report ? "Updating…" : "Preparing your brief…"}
            </span>
          ) : (
            (error || explanation) && <span>{error || explanation}</span>
          )}
          {!waiting && (error || view?.canRefresh) && (
            <button
              className="link"
              type="button"
              disabled={!!props.busy}
              onClick={refresh}
            >
              <RefreshCw />
              {error || state === "failed" ? "Retry" : "Update brief"}
            </button>
          )}
        </div>
      )}
      {!!facts.length && (
        <details className="briefEvidence">
          <summary>
            <span>
              See why <ChevronDown />
            </span>
            {report && (
              <small>
                GPT‑6.3 Astra ·{" "}
                {new Date(report.at).toLocaleTimeString("en-US", {
                  timeZone: data.settings.zone,
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </small>
            )}
          </summary>
          {facts.map((fact, i) => (
            <button
              key={fact.metric + fact.label + i}
              type="button"
              onClick={() =>
                trend(fact.metric, today, {
                  period: fact.paired ? "90" : "30",
                  overlay: fact.overlay,
                })
              }
            >
              <span>
                <b>{fact.label}</b>
                <small>{fact.detail}</small>
              </span>
              <ArrowUpRight />
            </button>
          ))}
          <small>
            {report && "AI can make mistakes. "}
            {ring && "Baseline calculates Oura comparisons on this device. "}
            {facts.some((f) => f.paired) &&
              "A pattern alone can’t explain why it happened."}
          </small>
        </details>
      )}
    </section>
  );
}
