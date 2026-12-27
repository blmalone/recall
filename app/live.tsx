import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
  useEffectEvent,
} from "react";
import {
  ChevronRight,
  Copy,
  Check,
  ExternalLink,
  LoaderCircle,
} from "lucide-react";
import { dayAt, shift } from "../lib/calendar";
import { insightStart } from "../lib/discoveries";
import { replaceReadings } from "../lib/ring";
import {
  Problem,
  type Dashboard,
  type OuraView,
  type Ring,
  type SourceStatus,
} from "../lib/types";
import { api, ago, message, type Controls } from "./client";
import { Modal } from "./shared";

type WatchProps = {
  data: Dashboard;
  paused: boolean;
  folder: boolean;
  updateTimes: (
    provider: "hevy" | "oura",
    revision: string,
    times: { synced: string } | { notified: string },
  ) => void;
  read: Controls["reload"];
  refresh: (source: "oura" | "habitkit") => Promise<void>;
};
type Markers = Partial<
  Record<
    keyof Dashboard["sources"],
    Pick<SourceStatus, "revision" | "notified">
  >
>;

// Only poll for small delivery markers while the page is visible. Opening
// a background tab must not download the user's entire history repeatedly.
export function LiveChecks({
  data,
  paused,
  folder,
  updateTimes,
  read,
  refresh,
}: WatchProps) {
  const running = useRef(false);
  const last = useRef({ hevy: 0, oura: 0, folder: Date.now(), renew: 0 });
  const [issue, setIssue] = useState("");
  const check = useEffectEvent(async () => {
    if (
      paused ||
      running.current ||
      document.visibilityState !== "visible" ||
      !navigator.onLine
    )
      return;
    const { oura, hevy, habitkit } = data.sources;
    if (!oura?.connected && !hevy?.connected && !folder && !data.habitkitSync)
      return;
    running.current = true;
    const now = Date.now();
    const failures: string[] = [];
    try {
      const marks = await api<Markers>({ op: "activity" });
      if (
        (["oura", "hevy", "habitkit"] as const).some(
          (p) => marks[p]?.revision !== data.sources[p]?.revision,
        )
      ) {
        await read();
        return;
      }
      // A notification can arrive before the workout import finishes.
      // Only a new revision needs the full dashboard to be downloaded.
      for (const provider of ["oura", "hevy"] as const) {
        const mark = marks[provider];
        if (
          mark?.notified &&
          mark.notified > (data.sources[provider]?.notified ?? "")
        )
          updateTimes(provider, mark.revision, { notified: mark.notified });
      }
      const since = (status: SourceStatus) =>
        status.synced ? Date.parse(status.synced) : 0;
      // New saves arrive through the webhook. The change feed also picks
      // up edits, deletions and missed deliveries without a full refresh.
      if (
        hevy?.connected &&
        now - Math.max(last.current.hevy, since(hevy)) >= 60000
      ) {
        last.current.hevy = now;
        try {
          const result = await api<{ changed: boolean; checked?: string }>({
            op: "changes",
          });
          if (result.changed) await read();
          else if (result.checked)
            updateTimes("hevy", hevy.revision, { synced: result.checked });
        } catch (error) {
          if (error instanceof Problem && error.status === 401) throw error;
          failures.push("Hevy");
        }
      }
      if (oura?.connected && (oura.pulse !== "loading" || oura.pulseTo)) {
        const event = Date.parse(marks.oura?.notified ?? "");
        const cutoff = Math.max(since(oura), last.current.oura);
        if (
          (event > cutoff && now - cutoff > 10000) ||
          now - cutoff >= 3 * 60000
        ) {
          last.current.oura = now;
          await refresh("oura");
        }
        if (
          data.delivery &&
          oura.subscribedUntil &&
          Date.parse(oura.subscribedUntil) < now + 3 * 86400000 &&
          now - last.current.renew > 12 * 3600000
        ) {
          last.current.renew = now;
          try {
            await api({ op: "delivery", provider: "oura" });
            await read();
          } catch {
            failures.push("Oura notifications");
          }
        }
      }
      if (folder && habitkit && now - last.current.folder >= 60000) {
        last.current.folder = now;
        await refresh("habitkit");
      }
      setIssue(
        failures.length
          ? `${failures.join(" and ")} couldn’t update. Try Refresh.`
          : "",
      );
    } catch (e) {
      if (e instanceof Problem && [401, 409].includes(e.status)) await read();
      else setIssue("Live updates paused. Checking again shortly.");
    } finally {
      running.current = false;
    }
  });
  useEffect(() => {
    const tick = () => void check();
    const initial = setTimeout(tick, 4500);
    const timer = setInterval(tick, 15000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("online", tick);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("online", tick);
    };
  }, []);
  return issue ? (
    <div className="liveIssue" role="status">
      {issue}
    </div>
  ) : null;
}

// Load heart rate independently of the dashboard. Only one date range
// is in flight at a time, and reconnecting cancels the previous request.
export function usePulseHistory(
  oura: OuraView | undefined,
  zone: string | undefined,
  setOura: Dispatch<SetStateAction<OuraView | undefined>>,
  read: Controls["reload"],
) {
  const pending = oura?.pulse === "loading" ? oura : undefined;
  const revision = pending?.revision;
  const to =
    pending && zone
      ? (pending.pulseTo ?? dayAt(pending.synced, zone))
      : undefined;
  const first = pending
    ? (pending.pulseFrom ?? Object.keys(pending.ring).sort()[0] ?? pending.from)
    : undefined;
  const historic = !!pending?.pulseTo;
  useEffect(() => {
    if (!revision || !first || !to) return;
    // Fetch this week first, then up to 16 weeks per request.
    const start = shift(to, historic ? -111 : -6);
    const more = start > first;
    const from = more ? start : first;
    const controller = new AbortController();
    void api<Pick<OuraView, "ring" | "trace">>(
      { op: "pulse", revision, from, to },
      controller.signal,
    )
      .then(({ ring, trace }) => {
        if (!controller.signal.aborted)
          setOura((current) =>
            current?.revision === revision && current.pulse === "loading"
              ? {
                  ...current,
                  ring: replaceReadings(current.ring, ring, from, to, [], true),
                  trace: trace ?? current.trace,
                  pulse: more ? "loading" : "ready",
                  pulseTo: more ? shift(from, -1) : undefined,
                  pulseFrom: first,
                }
              : current,
          );
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof Problem && [401, 409].includes(error.status))
          void read();
        setOura((current) =>
          current?.revision === revision
            ? { ...current, pulse: "failed" }
            : current,
        );
      });
    return () => controller.abort();
  }, [revision, first, to, historic, read, setOura, zone]);
}

// Hold a single window in this tab. Browsing individual findings reuses
// it, while changing accounts, dates or ring connections invalidates it.
export function useDiscoveryHistory(
  data: Dashboard | undefined,
  today: string,
  active: boolean,
  read: Controls["reload"],
) {
  const [result, setResult] = useState<{ key: string; ring?: Ring }>();
  const source = data?.sources.oura;
  const before = source?.from;
  const revision = source?.revision;
  const key =
    source?.connected && !source.full && before && before > insightStart(today)
      ? `${data?.email}/${revision}/${data?.settings.zone}/${today}/${before}`
      : undefined;
  const current = key && result?.key === key ? result : undefined;
  // A gap in the recent sync doesn't rule out older usable months.
  const need = !!(active && key && !current);
  useEffect(() => {
    if (!key) {
      setResult(undefined);
      return;
    }
    if (!need) return;
    const controller = new AbortController();
    void api<Ring>(
      { op: "discoveryHistory", revision, before },
      controller.signal,
    )
      .then((ring) => {
        if (!controller.signal.aborted) setResult({ key, ring });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setResult({ key });
        if (error instanceof Problem && [401, 409].includes(error.status))
          void read();
      });
    return () => controller.abort();
  }, [key, need, revision, before, read]);
  return {
    ring: current?.ring,
    loading: need,
    failed: !!current && !current.ring,
    retry: () => setResult(undefined),
  };
}

export function Delivery({
  provider,
  status,
  reload,
}: {
  provider: "oura" | "hevy";
  status: SourceStatus;
  reload: Controls["reload"];
}) {
  const [loading, setLoading] = useState(false);
  const [setup, setSetup] = useState<{ url: string; authorization: string }>();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [reveal, setReveal] = useState(false);
  const active =
    provider === "oura" &&
    !!status.subscribedUntil &&
    Date.parse(status.subscribedUntil) > Date.now();
  async function start() {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      if (provider === "hevy") {
        setSetup(await api({ op: "delivery", provider }));
        setReveal(false);
        setCopied("");
      } else {
        const result = await api<{ count: number; missing: number }>({
          op: "delivery",
          provider,
        });
        if (result.missing)
          setError(
            "Some notifications were unavailable. Automatic refresh is still on.",
          );
        await reload();
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <div className="updatesLine">
        {active ? (
          <span>
            <Check />
            Notifications on
          </span>
        ) : (
          <button
            type="button"
            className="link"
            onClick={start}
            disabled={loading}
          >
            {loading ? (
              <>
                <LoaderCircle className="spin" />
                Connecting…
              </>
            ) : provider === "hevy" ? (
              <>
                Workout notifications <ChevronRight />
              </>
            ) : (
              "Enable Oura notifications"
            )}
          </button>
        )}
        {status.notified && (
          <small>Last notification {ago(status.notified)}</small>
        )}
        {provider === "hevy" && !status.notified && (
          <small>Checks for changes every minute while open</small>
        )}
        {error && <small role="alert">{error}</small>}
      </div>
      {setup && (
        <Modal title="Workout notifications" close={() => setSetup(undefined)}>
          <div className="setup">
            <p>
              In{" "}
              <a
                href="https://developers.hevy.com/api-key"
                target="_blank"
                rel="noreferrer"
              >
                Hevy Developers <ExternalLink />
              </a>
              , save these values under Webhooks to sync finished workouts in
              the background.
            </p>
            {(
              [
                ["Webhook URL", setup.url],
                ["Authorization header", setup.authorization],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <label>
                  {label}
                  <input
                    type={
                      label === "Webhook URL" || reveal ? "text" : "password"
                    }
                    readOnly
                    value={value}
                    autoComplete="off"
                  />
                </label>
                <div className="row">
                  <button
                    type="button"
                    className="link"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(value);
                        setCopied(label);
                      } catch {
                        setError("Select the value to copy it manually.");
                      }
                    }}
                  >
                    {copied === label ? (
                      <>
                        <Check />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy />
                        Copy
                      </>
                    )}
                  </button>
                  {label === "Authorization header" && (
                    <button
                      className="link"
                      type="button"
                      onClick={() => setReveal(!reveal)}
                    >
                      {reveal ? "Hide header" : "Show header"}
                    </button>
                  )}
                </div>
              </div>
            ))}
            <small>
              Keep this header private and separate from your Hevy key. Update
              it when you change keys.
            </small>
            {error && <small role="alert">{error}</small>}
            <button
              type="button"
              className="button"
              onClick={() => setSetup(undefined)}
            >
              Done
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
