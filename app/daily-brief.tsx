import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  RefreshCw,
  Settings2,
  Sunrise,
  X,
} from "lucide-react";
import type { BriefView } from "../lib/brief";
import { BriefEvidence } from "./brief-evidence";
import { BriefAction } from "./brief-action";
import type { Dashboard } from "../lib/types";
import { Problem } from "../lib/types";
import type { overnight } from "../lib/overnight";
import { describeMorning } from "../lib/brief-pattern";
import { api, type Controls, message } from "./client";
import { Modal } from "./shared";

type Status = NonNullable<Dashboard["dailyBrief"]>;
function useBriefSettings(status: Status, reload: Controls["reload"]) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function change(action: "on" | "off" | "dismiss" | "refresh") {
    setSaving(true);
    setError("");
    const enable = action === "on" || action === "refresh";
    try {
      await api(
        action === "dismiss"
          ? { op: "dismissBriefUpgrade" }
          : {
              op: "briefPreference",
              enabled: enable,
              ...(enable && { scope: "journal" }),
              ...(enable &&
                status.oura != null && {
                  oura: true,
                  ouraRevision: status.ouraRevision,
                }),
            },
      );
      // Keep today's brief visible while the new full brief is generated.
      if (action === "refresh") await api({ op: "dailyBrief", refresh: true });
      if (!(await reload())) throw new Error();
      return true;
    } catch (e) {
      // The preference may have saved even if generation failed.
      if (
        action === "refresh" ||
        (e instanceof Problem && [401, 409].includes(e.status))
      )
        await reload();
      setError(message(e));
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { saving, error, change, clearError: () => setError("") };
}

// An older member brief explicitly excluded the ring. Offer one upgrade
// without changing what gets sent just because they opened the dashboard.
function BriefUpgrade({
  status,
  reload,
  busy,
  onRefreshing,
}: {
  status: Status;
  reload: Controls["reload"];
  busy: boolean;
  onRefreshing: (value: boolean) => void;
}) {
  const { saving, error, change } = useBriefSettings(status, reload);
  async function upgrade() {
    if (!status.unlimited) return change("on");
    onRefreshing(true);
    try {
      await change("refresh");
    } finally {
      onRefreshing(false);
    }
  }
  return (
    <div className="briefUpgrade">
      <p>
        {status.scope === "journal"
          ? "Full briefs also share your Oura readings with OpenAI."
          : "Full briefs share Oura readings and mood notes, including symptoms and medication changes, with OpenAI."}{" "}
        <a href="/privacy" target="_blank" rel="noreferrer">
          Privacy
        </a>
      </p>
      <button
        className="link"
        type="button"
        disabled={saving || busy}
        onClick={upgrade}
      >
        {status.unlimited
          ? "Refresh full brief"
          : saving
            ? "Saving…"
            : "Use full brief"}
      </button>
      <button
        type="button"
        className="icon"
        aria-label="Dismiss full brief suggestion"
        disabled={saving}
        onClick={() => change("dismiss")}
      >
        <X />
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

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
  const { saving, error, change, clearError } = useBriefSettings(
    status,
    reload,
  );
  const { enabled } = status;
  const withOura = status.oura != null;
  const changed =
    !enabled || status.scope !== "journal" || status.oura === false;
  async function save(action: "on" | "off") {
    if (await change(action)) setOpen(false);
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
          clearError();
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
            <p>
              {changed ? "Let OpenAI use" : "OpenAI uses"} your full history,
              including {withOura && "Oura readings and "}mood notes.
              {changed && " Symptoms and medication changes are included."}
            </p>
            <small>
              {status.unlimited
                ? "Each refresh uses API credit."
                : "One brief a day."}{" "}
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
                onClick={() => save("on")}
                disabled={saving || !status.available}
              >
                {saving
                  ? "Saving…"
                  : !enabled
                    ? "Turn on daily brief"
                    : "Use all data"}
              </button>
            )}
            {enabled && (
              <button
                type="button"
                className="button subtle"
                disabled={saving}
                onClick={() => save("off")}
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
  const [upgrading, setUpgrading] = useState(false);
  const evidenceId = useId();
  const hasDetails = !!(report?.evidence.length || ring?.evidence.length);
  const pattern = report?.evidence.find((f) => f.morning);
  const takeaway = pattern?.morning?.takeaway;
  const localMorning = ring?.pattern?.morning;
  const primary = pattern ?? ring?.pattern ?? report?.evidence[0];
  const waiting =
    upgrading || (active && status.available && !error && (!view || loading));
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
      {active && status.showUpgrade && (
        <BriefUpgrade
          status={status}
          reload={reload}
          busy={!!waiting || !!props.busy}
          onRefreshing={setUpgrading}
        />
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
            <BriefAction primary={primary} {...props} />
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
    </section>
  );
}
