import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  LoaderCircle,
  RefreshCw,
  Sunrise,
} from "lucide-react";
import type { BriefView } from "../lib/brief";
import { BriefEvidence } from "./brief-evidence";
import type { Dashboard } from "../lib/types";
import { Problem } from "../lib/types";
import type { overnight } from "../lib/overnight";
import { describeMorning } from "../lib/brief-pattern";
import { api, type Controls, message } from "./client";
import { Modal } from "./shared";
import { insightStart, patternFact, personalPatterns } from "../lib/insights";
import { topics } from "./pattern-copy";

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
  const { enabled, paused } = status;
  const withOura = status.oura != null;
  const changed =
    !enabled || status.scope !== "journal" || status.oura === false;
  const canUpdateNow = !!(
    enabled &&
    changed &&
    status.unlimited &&
    status.saved
  );
  const saveLabel = !enabled
    ? "Turn on daily brief"
    : canUpdateNow
      ? "Refresh full brief"
      : "Use all data";
  async function save(enable: boolean) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await api({
        op: "briefPreference",
        enabled: enable,
        ...(enable && { scope: "journal" }),
        ...(enable &&
          withOura && { oura: true, ouraRevision: status.ouraRevision }),
      });
      if (enable && canUpdateNow)
        await api({ op: "dailyBrief", refresh: true });
      if (!(await reload())) throw new Error();
      setOpen(false);
    } catch (e) {
      if (
        canUpdateNow ||
        (e instanceof Problem && [401, 409].includes(e.status))
      )
        await reload();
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
            : "preferenceRow"
        }
        aria-label={compact && enabled ? "Daily brief settings" : undefined}
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        {compact ? (
          enabled ? (
            <Ellipsis />
          ) : (
            <>
              Enable AI <ChevronRight />
            </>
          )
        ) : (
          <>
            <Sunrise />
            <span>Daily brief</span>
            <small>{paused ? "Paused" : enabled ? "On" : "Off"}</small>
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
            {changed ? (
              <>
                <p>
                  OpenAI uses your full history, including{" "}
                  {withOura && "Oura readings and "}mood notes (symptoms and
                  medication changes).
                </p>
                <small>
                  {status.unlimited ? "Refresh anytime." : "One brief a day."}{" "}
                  <a href="/privacy" target="_blank" rel="noreferrer">
                    Privacy <ArrowUpRight />
                  </a>
                </small>
              </>
            ) : (
              <div className="briefEnabled">
                <Check />
                <span>Full history</span>
                <small>
                  {status.unlimited ? "Refresh anytime" : "Once a day"}
                </small>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
            {changed && (
              <button
                type="button"
                className="button"
                onClick={() => save(true)}
                disabled={saving || !status.available}
              >
                {saving ? "Updating…" : saveLabel}
              </button>
            )}
            {(enabled || paused) && (
              <button
                type="button"
                className="button subtle"
                disabled={saving}
                onClick={() => save(false)}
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
      return "Your brief will appear when recent readings are available.";
    case "ouraUnavailable":
      if (!view.canRefresh && !view.report)
        return "Oura unavailable. Your next brief is tomorrow.";
      return view.report
        ? "Oura unavailable. Showing the previous brief."
        : "No recent Oura readings. Sync your ring and retry.";
    case "limit":
      return "Your next brief is tomorrow.";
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
    default:
      return undefined;
  }
}

export function DailyBrief(
  props: Controls & { ring: ReturnType<typeof overnight> },
) {
  const { model, trend, reload } = props;
  const { data } = model;
  const status = data.dailyBrief;
  const { view, error, loading, refresh } = useReport(props);
  const report = view?.report;
  const ring = report?.sources?.includes("Oura") ? undefined : props.ring;
  const active = status?.enabled;
  const state = view?.state;
  const showRefresh = !!(status?.unlimited && status.available && report);
  const retry = state === "failed" || state === "ouraUnavailable";
  const canRequest =
    (status?.unlimited || (!report && retry)) && view?.canRefresh;
  const [expanded, setExpanded] = useState(false);
  const evidenceId = useId();
  const hasDetails = !!(report?.evidence.length || ring?.evidence.length);
  const pattern = report?.evidence.find((f) => f.morning);
  const cited = report?.evidence.find((f) => f.pattern)?.pattern;
  const checked = cited ?? report?.comparisons?.find((f) => f.pattern)?.pattern;
  const source = data.sources.oura;
  const partial =
    source?.connected &&
    !source.full &&
    (!source.from || source.from > insightStart(model.today));
  // A partial local sync can support a link, but never quote its counts
  // as annual results. Opening the link loads any earlier readings.
  const preview = useMemo(() => {
    if (checked) return checked;
    if (!data.ring[model.today]) return;
    const { matches } = personalPatterns(
      data.ring,
      model.today,
      model.metrics.clarity.values,
    );
    const candidate = matches[0];
    if (!candidate) return;
    return (
      (partial ? undefined : patternFact(matches)?.pattern) ?? {
        id: candidate.id,
        summary: topics[candidate.id].question,
      }
    );
  }, [checked, partial, model.today, data.ring, model.metrics.clarity.values]);
  const linked = preview?.id;
  const TopicIcon = linked && topics[linked].icon;
  const linkText = cited && linked ? topics[linked].question : preview?.summary;
  const takeaway = pattern?.morning?.takeaway;
  const localMorning = ring?.pattern?.morning;
  const waiting = active && status.available && !error && (!view || loading);
  const explanation = briefStatus(status, view);
  return (
    <section
      className="panel dailyBrief"
      aria-label="Today’s brief"
      data-summary={report && !expanded ? "" : undefined}
    >
      <div className="row briefTop">
        <h2>
          <Sunrise /> Today’s brief
        </h2>
        {status && (
          <div className="briefActions">
            {report && waiting ? (
              <small className="briefUpdating" role="status">
                Updating…
              </small>
            ) : (
              report && (
                <time dateTime={report.at}>
                  {new Date(report.at).toLocaleTimeString("en-US", {
                    timeZone: data.settings.zone,
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </time>
              )
            )}
            {showRefresh && (
              <button
                type="button"
                className="icon briefRefresh"
                aria-label="Refresh brief"
                title="Refresh brief"
                onClick={refresh}
                disabled={waiting || !!props.busy || !view?.canRefresh}
              >
                <RefreshCw className={waiting ? "spin" : undefined} />
              </button>
            )}
            <BriefSettings status={status} reload={reload} compact />
          </div>
        )}
      </div>
      {report && (
        <div className="briefCopy">
          <h3>{report.headline}</h3>
          {takeaway && <p>{takeaway}</p>}
          {report.insight && <p>{report.insight}</p>}
        </div>
      )}
      {ring && (
        <div className="briefOvernight">
          <span>Oura</span>
          <p>
            {localMorning
              ? describeMorning(localMorning.conditions) +
                ". " +
                localMorning.takeaway
              : [ring.summary, ring.pair].filter(Boolean).join(" ")}
          </p>
        </div>
      )}
      {!active && !ring && (
        <p className="briefHint">
          A daily look at your recovery, training and check-ins.
        </p>
      )}
      {active && (
        <div role="status" className="briefStatus">
          {waiting
            ? !report && (
                <span>
                  <LoaderCircle className="spin" /> Preparing your brief…
                </span>
              )
            : (error || explanation) && <span>{error || explanation}</span>}
          {!showRefresh && !waiting && (canRequest || (error && !report)) && (
            <button
              className="link"
              type="button"
              disabled={!!props.busy}
              onClick={refresh}
            >
              <RefreshCw />
              {error || retry
                ? "Retry"
                : state === "available"
                  ? "Generate brief"
                  : "Update brief"}
            </button>
          )}
        </div>
      )}
      {active &&
        status.oura &&
        report &&
        !waiting &&
        !explanation &&
        !error &&
        !report.sources?.includes("Oura") && (
          <p className="briefStatus" role="status">
            {status.unlimited
              ? "Refresh to include Oura."
              : "Oura joins your next brief."}
          </p>
        )}
      {hasDetails && (
        <>
          <div className="briefFooter">
            <button
              className="link briefToggle"
              type="button"
              aria-expanded={expanded}
              aria-controls={evidenceId}
              onClick={() => setExpanded(!expanded)}
            >
              See why <ChevronDown />
            </button>
          </div>
          <div id={evidenceId} hidden={!expanded}>
            {expanded && (
              <BriefEvidence
                report={report}
                local={ring}
                model={model}
                trend={trend}
              />
            )}
          </div>
        </>
      )}
      {linked && TopicIcon && (report || ring) && (
        <a
          className="briefPattern"
          href={`#insights/${linked}`}
          aria-label={`Explore ${topics[linked].label}. From Insights. ${linkText}`}
        >
          <span className="patternIcon">
            <TopicIcon />
          </span>
          <div>
            <small>From Insights</small>
            <strong>{linkText}</strong>
          </div>
          <ArrowRight />
        </a>
      )}
    </section>
  );
}
