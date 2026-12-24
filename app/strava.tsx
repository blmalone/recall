import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Upload,
} from "lucide-react";
import { afterDay, dayAt, prettyDate } from "../lib/calendar";
import type { ActivityPage, StravaActivity } from "../lib/strava-activity";
import { Problem, type Dashboard } from "../lib/types";
import { api, message, type Controls } from "./client";
import { Modal } from "./shared";
import type { Submit } from "./settings";
import { ActivityRow, duration } from "./activities";

type Preview = { items: StravaActivity[]; skipped: number };
export function StravaSetup({
  data,
  busy,
  submit,
  close,
}: {
  data: Dashboard;
  busy: boolean;
  submit: Submit;
  close: () => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | undefined>(undefined);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [replace, setReplace] = useState(false);
  const [includePrivate, setPrivate] = useState(false);
  const [source] = useState(data.sources.strava);
  const [byFile, setByFile] = useState(
    !data.stravaReady || !!(source && !source.connected),
  );
  const revision = source?.revision;
  const replacing = source && !source.connected;
  const locked = reading || busy;
  const date = (index: number) =>
    preview
      ? prettyDate(
          dayAt(preview.items[index].start, data.settings.zone),
          "long",
        )
      : "";
  useEffect(() => () => worker.current?.terminate(), []);
  function select(selected: File) {
    setReading(true);
    setPreview(undefined);
    setReplace(false);
    setError("");
    const finish = () => {
      worker.current?.terminate();
      worker.current = undefined;
      setReading(false);
    };
    const fail = () => {
      finish();
      setError("Couldn’t open this file. Try the original activities.csv.");
    };
    try {
      const reader = new Worker(new URL("./strava-worker.ts", import.meta.url));
      worker.current = reader;
      reader.onmessage = ({
        data,
      }: MessageEvent<Preview | { error: string }>) => {
        finish();
        if ("error" in data) setError(data.error);
        else setPreview(data);
      };
      reader.onerror = fail;
      reader.postMessage(selected);
    } catch {
      fail();
    }
  }
  async function save() {
    if (locked || (replacing && !replace)) return;
    setError("");
    try {
      if (!byFile)
        await submit({ op: "stravaStart", revision, includePrivate }, "Strava");
      else if (preview)
        await submit(
          { op: "stravaFile", items: preview.items, revision, replace },
          "Strava activities imported",
        );
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <Modal
      title="Strava"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="setup">
        {!data.secureSetup ? (
          <p>Set up server encryption before importing activities.</p>
        ) : source?.connected && !data.stravaReady ? (
          <p>
            Automatic sync is unavailable. Restore the app credentials or remove
            the connection.
          </p>
        ) : (
          <>
            {byFile ? (
              <>
                {!data.stravaReady && !preview && (
                  <div className="activityHint">
                    <h3>New workouts</h3>
                    <p>
                      In Oura, open{" "}
                      <a
                        href="https://support.ouraring.com/hc/en-us/articles/10766662499219-Strava-Integration"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Settings → App integrations → Strava
                      </a>{" "}
                      and enable imports.
                    </p>
                    <small>
                      Same day only. Baseline shows what Oura shares.
                    </small>
                  </div>
                )}
                <div className="activityHint">
                  <h3>Activity history</h3>
                  <p>
                    Choose a{" "}
                    <a
                      href="https://support.strava.com/en-us/articles/15401919-how-do-i-export-my-strava-data"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Strava export
                    </a>{" "}
                    ZIP or activities.csv.
                  </p>
                </div>
                <input
                  ref={file}
                  type="file"
                  hidden
                  accept=".zip,.csv,application/zip,text/csv"
                  aria-label="Strava export file"
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    e.target.value = "";
                    if (selected) select(selected);
                  }}
                />
                <button
                  type="button"
                  className="upload"
                  disabled={locked}
                  onClick={() => file.current?.click()}
                >
                  {reading ? (
                    <>
                      <LoaderCircle className="spin" />
                      Reading on this device…
                    </>
                  ) : (
                    <>
                      <Upload />
                      {preview ? "Choose another file" : "Choose ZIP or CSV"}
                    </>
                  )}
                </button>
                {preview && (
                  <div className="previewImport" role="status">
                    <b>
                      {preview.items.length.toLocaleString()}{" "}
                      {preview.items.length === 1 ? "activity" : "activities"}
                    </b>
                    <small>
                      {date(preview.items.length - 1)}
                      {date(0) !== date(preview.items.length - 1) &&
                        " – " + date(0)}
                    </small>
                    {!!preview.skipped && (
                      <small>{preview.skipped} unreadable rows skipped</small>
                    )}
                  </div>
                )}
                <small>
                  Includes private activities. Only summaries are saved. Routes,
                  names and notes stay on your device.
                </small>
              </>
            ) : (
              <>
                <p>
                  View your latest activities. Read-only, with no routes or
                  notes.
                </p>
                <label className="confirmBox">
                  <input
                    type="checkbox"
                    checked={includePrivate}
                    onChange={(e) => setPrivate(e.target.checked)}
                  />
                  Include “Only you” activities
                </label>
                <small>
                  Access is encrypted. Disconnect any time in Settings.{" "}
                  <a href="/privacy" target="_blank" rel="noreferrer">
                    Privacy
                  </a>
                </small>
              </>
            )}
            {replacing && (!byFile || preview) && (
              <label className="confirmBox">
                <input
                  type="checkbox"
                  checked={replace}
                  onChange={(e) => setReplace(e.target.checked)}
                />
                {byFile
                  ? "Replace my previous import, including any missing activities."
                  : "Replace my imported history with the live connection."}
              </label>
            )}
            {(!byFile || preview) && (
              <button
                type="button"
                className="button"
                onClick={save}
                disabled={locked || !!(replacing && !replace)}
              >
                {busy && <LoaderCircle className="spin" />}
                {byFile ? "Import activities" : "Continue to Strava"}
              </button>
            )}
            {data.stravaReady && !source?.connected && (
              <button
                type="button"
                className="link"
                disabled={locked}
                onClick={() => {
                  setByFile(!byFile);
                  setError("");
                  setReplace(false);
                }}
              >
                {byFile ? "Connect directly instead" : "Import a file instead"}
              </button>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

export function StravaFeed({
  controls,
  date,
}: {
  controls: Controls;
  date: string;
}) {
  const { model, strava, reload, busy, sync } = controls;
  const source = model.data.sources.strava;
  const request = useRef<AbortController | undefined>(undefined);
  const [older, setOlder] = useState<ActivityPage & { page: number }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const zone = model.data.settings.zone;
  const before = useMemo(
    () => (date === model.today ? undefined : afterDay(date, zone)),
    [date, model.today, zone],
  );
  const view = older ?? (before ? undefined : strava);
  const current = older?.page ?? 1;
  const unit = model.data.settings.weight;
  const localTime = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const go = async (page: number) => {
    if (loading || !source) return;
    setError("");
    if (page === 1 && !before) {
      setOlder(undefined);
      return;
    }
    const abort = new AbortController();
    request.current = abort;
    setLoading(true);
    try {
      const result = await api<ActivityPage>(
        { op: "stravaPage", page, revision: source.revision, before },
        abort.signal,
      );
      if (!abort.signal.aborted) setOlder({ ...result, page });
    } catch (e) {
      if (!abort.signal.aborted) {
        setError(message(e));
        if (e instanceof Problem && [401, 403, 409].includes(e.status))
          await reload();
      }
    } finally {
      if (!abort.signal.aborted) setLoading(false);
    }
  };
  const load = useEffectEvent(() => void go(1));
  useEffect(() => {
    // Skip intermediate dates when paging through the calendar quickly.
    const timer = before ? setTimeout(load, 250) : undefined;
    return () => {
      clearTimeout(timer);
      request.current?.abort();
    };
  }, [before]);
  if (!source) return null;
  return (
    <section className="panel activityFeed" aria-label="Strava activities">
      <div className="row">
        <h2>Strava</h2>
        <small>
          {before
            ? "Through " + prettyDate(date, "long")
            : source.connected
              ? "Recent activities"
              : "Imported history"}
        </small>
      </div>
      {!view ? (
        busy || loading || (before && !error) ? (
          <small>Loading activities…</small>
        ) : (
          <button
            type="button"
            className="link"
            onClick={() => (before ? go(1) : sync("strava"))}
          >
            Load activities
          </button>
        )
      ) : (
        <>
          {!view.items.length && (
            <small>
              {current === 1 ? "No activities to show." : "No more activities."}
            </small>
          )}
          {view.items.map((a) => {
            const details = [
              a.moving != null && "Moving " + duration(a.moving),
              a.climb != null &&
                a.climb > 0 &&
                Math.round(a.climb * (unit === "lb" ? 3.28084 : 1)) +
                  (unit === "lb" ? " ft" : " m") +
                  " ascent",
              a.bpm != null && Math.round(a.bpm) + " bpm avg",
            ].filter(Boolean);
            return (
              <ActivityRow
                key={a.id}
                unit={unit}
                entry={{
                  ...a,
                  day: dayAt(a.start, zone),
                  time: localTime.format(new Date(a.start)),
                  sport: a.sport
                    .replace(/([a-z])([A-Z])/g, "$1 $2")
                    .replaceAll("_", " "),
                }}
              >
                {!!details.length && <small>{details.join(" · ")}</small>}
                <a
                  href={"https://www.strava.com/activities/" + a.id}
                  className="link stravaLink"
                  target="_blank"
                  rel="noreferrer"
                >
                  View on Strava <ArrowUpRight />
                </a>
              </ActivityRow>
            );
          })}
          {(view.more || current > 1) && (
            <div className="row activityNav">
              <button
                className="link"
                type="button"
                disabled={current === 1 || loading}
                onClick={() => go(current - 1)}
              >
                <ChevronLeft />
                Newer
              </button>
              {loading ? (
                <LoaderCircle
                  className="spin"
                  aria-label="Loading activities"
                />
              ) : (
                <small>Page {current}</small>
              )}
              <button
                className="link"
                type="button"
                disabled={!view.more || loading || current >= 3000}
                onClick={() => go(current + 1)}
              >
                Older
                <ChevronRight />
              </button>
            </div>
          )}
        </>
      )}
      {error && <small role="alert">{error}</small>}
    </section>
  );
}
