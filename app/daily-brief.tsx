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
import type { BriefScope, Dashboard } from "../lib/types";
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
  // The server marks only the signed-in owner as unlimited. Never expand
  // an existing preference on open, including after a ring is reconnected.
  const owner = status.unlimited === true;
  const [selection, setSelection] = useState<BriefScope>("history");
  const scope = owner ? "journal" : selection;
  const withOura = owner && status.oura != null;
  const changed =
    !enabled || scope !== status.scope || withOura !== !!status.oura;
  const saveLabel = !enabled
    ? "Turn on daily brief"
    : owner
      ? "Use all data"
      : "Save changes";
  async function change(next: boolean) {
    setSaving(true);
    setError("");
    try {
      await api({
        op: "briefPreference",
        enabled: next,
        ...(next ? { scope } : {}),
        ...(next && withOura ? { oura: true } : {}),
      });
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
          setSelection(enabled ? status.scope : "history");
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
                {enabled
                  ? "GPT‑6.3 Astra · " +
                    (status.scope === "summary"
                      ? "90-day summary"
                      : "Full history")
                  : "AI summaries off"}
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
            {owner ? (
              <p>
                {changed ? "Let OpenAI use" : "OpenAI uses"} your full history,
                including {withOura && "Oura readings and "}mood notes.
                {changed && " Symptoms and medication changes are included."}
                {changed &&
                  withOura &&
                  !status.oura &&
                  " Oura approval required."}
              </p>
            ) : (
              <>
                <fieldset className="segmented" aria-label="Brief history">
                  <button
                    type="button"
                    aria-pressed={scope === "summary"}
                    disabled={saving}
                    onClick={() => setSelection("summary")}
                  >
                    90-day summary
                  </button>
                  <button
                    type="button"
                    aria-pressed={scope !== "summary"}
                    disabled={saving}
                    onClick={() =>
                      setSelection(scope === "summary" ? "history" : scope)
                    }
                  >
                    Full history
                  </button>
                </fieldset>
                <p>
                  {scope === "summary"
                    ? "OpenAI gets workout totals, habit counts, mood and focus."
                    : "OpenAI gets exercise and habit names, selected logs, mood, focus and any saved height and weight."}
                </p>
                {scope !== "summary" && (
                  <label className="briefJournal">
                    <input
                      type="checkbox"
                      checked={scope === "journal"}
                      disabled={saving}
                      onChange={(e) =>
                        setSelection(e.target.checked ? "journal" : "history")
                      }
                    />
                    <span>
                      Include mood details
                      <small>
                        Notes, symptoms, medication changes and check-ins.
                      </small>
                    </span>
                  </label>
                )}
              </>
            )}
            <small>
              {owner
                ? "Each refresh uses API credit."
                : "One brief and one update per day. Oura stays separate."}{" "}
              {changed && "OpenAI may keep requests for 30 days. "}
              <a href="/privacy" target="_blank" rel="noreferrer">
                Privacy <ArrowUpRight />
              </a>
            </small>
            {error && <p role="alert">{error}</p>}
            {changed && (
              <button
                type="button"
                className="button"
                onClick={() => change(true)}
                disabled={saving || !status.available}
              >
                {saving ? "Saving…" : saveLabel}
              </button>
            )}
            {enabled && (
              <button
                type="button"
                className="button subtle"
                disabled={saving}
                onClick={() => change(false)}
              >
                Turn off and clear brief
              </button>
            )}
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
    enabled && saved?.day === today
      ? { ...saved, state: "ready", canRefresh: data.dailyBrief?.unlimited }
      : undefined,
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
      if (refresh) setLoading(true);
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
      if (loading || manual.current) return;
      manual.current =
        !!view?.canRefresh && (!error || !!data.dailyBrief?.unlimited);
      setLoading(true);
      setVersion((v) => v + 1);
    },
  };
}

function briefStatus(status?: Status, view?: BriefView) {
  if (status?.enabled && !status.available) return "AI is unavailable.";
  switch (view?.state) {
    case "empty":
      return "Log your mood, take a focus test or add a workout to start.";
    case "ouraUnavailable":
      return view.report
        ? "Oura unavailable. Showing the previous brief."
        : "No recent Oura readings. Sync your ring and retry.";
    case "limit":
      return "Daily limit reached. Your next brief is tomorrow.";
    case "failed":
      if (status?.unlimited)
        return view.report
          ? "Couldn’t refresh. Showing the previous brief."
          : "Couldn’t generate your brief.";
      return view.canRefresh
        ? "No brief yet. You can try once more today."
        : "Couldn’t update. Try again tomorrow.";
    case "changed":
      return "New data available.";
  }
}

export function DailyBrief(
  props: Controls & { ring: ReturnType<typeof overnight> },
) {
  const { model, trend, reload } = props;
  const { data, today } = model;
  const status = data.dailyBrief;
  const { view, error, loading, refresh } = useReport(props);
  const report = view?.report;
  const ring = report?.sources?.includes("Oura") ? undefined : props.ring;
  const active = status?.enabled;
  const state = view?.state;
  const showRefresh = !!(status?.unlimited && status.available && report);
  const facts: Fact[] = [
    ...(report?.evidence ?? []),
    ...(ring?.evidence ?? []),
  ];
  const waiting = active && status.available && !error && (!view || loading);
  const explanation = briefStatus(status, view);
  return (
    <section className="panel dailyBrief" aria-label="Today’s brief">
      <div className="row briefTop">
        <h2>
          <Sunrise /> Today’s brief
        </h2>
        {status && (
          <div className="briefActions">
            {showRefresh && (
              <button
                type="button"
                className="link briefRefresh"
                aria-label="Refresh brief"
                title="Generate a new brief using API credit"
                onClick={refresh}
                disabled={waiting || !!props.busy || !view?.canRefresh}
              >
                <RefreshCw className={waiting ? "spin" : undefined} /> Refresh
              </button>
            )}
            <BriefSettings status={status} reload={reload} compact />
          </div>
        )}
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
          {!showRefresh && !waiting && (error || view?.canRefresh) && (
            <button
              className="link"
              type="button"
              disabled={!!props.busy}
              onClick={refresh}
            >
              <RefreshCw />
              {error || state === "failed" || state === "ouraUnavailable"
                ? "Retry"
                : state === "available"
                  ? "Generate brief"
                  : "Update brief"}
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
          {report?.sources?.length ? (
            <div className="briefCoverage">
              <span>AI · {report.sources.join(" · ")}</span>
              {!!report.checked && (
                <span>
                  {report.checked}{" "}
                  {report.checked === 1 ? "comparison" : "comparisons"}
                </span>
              )}
            </div>
          ) : null}
          {facts.map((fact, i) => {
            const key = fact.metric + fact.label + i;
            const text = (
              <span>
                <b>{fact.label}</b>
                <small>{fact.detail}</small>
              </span>
            );
            if (fact.standalone)
              return (
                <div key={key} className="briefFinding">
                  {text}
                </div>
              );
            return (
              <div key={key}>
                {report && ring && i === report.evidence.length && (
                  <div className="briefCoverage ringCoverage">
                    Oura · On this device
                  </div>
                )}
                <button
                  type="button"
                  onClick={() =>
                    trend(fact.metric, fact.through ?? today, {
                      period: fact.period ?? (fact.paired ? "90" : "30"),
                      overlay: fact.overlay,
                    })
                  }
                >
                  {text}
                  <ArrowUpRight />
                </button>
              </div>
            );
          })}
          <small>
            {report && "AI can make mistakes. "}
            {ring &&
              !report &&
              "Baseline calculates Oura comparisons on this device. "}
            {facts.some((f) => f.paired) &&
              "A pattern alone can’t explain why it happened."}
          </small>
        </details>
      )}
    </section>
  );
}
