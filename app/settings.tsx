import { useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderOpen,
  Link2Off,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { dayAt, prettyDate } from "../lib/calendar";
import type { Signal } from "../lib/signals";
import type { Habit, Provider, Weight, SourceStatus } from "../lib/types";
import { fields, measurements, profileText } from "../lib/profile";
import type { WorkoutFile } from "../lib/hevy";
import { habitChanges } from "../lib/habitkit";
import {
  ago,
  message,
  names,
  providers,
  type Controls,
  type Panel,
} from "./client";
import {
  type BackupCheck,
  type BackupFolder,
  type FolderLink,
  newest,
  readFile,
} from "./folder";
import { Modal, Orbit, Picker, SourceMark } from "./shared";
import { Delivery } from "./live";
import { FocusStrip } from "./focus-strip";
import { OwnerPasskey, UnlinkGoogle } from "./access";

const desc = {
  oura: "Sleep, recovery & activity",
  hevy: "Workouts, sets & weights",
  strava: "Runs, rides & walks",
  habitkit: "Habits & daily totals",
};
function intro(source: Provider, stravaReady?: boolean) {
  if (source === "strava" && !stravaReady) return "Set up";
  return source === "habitkit" ? "Import JSON" : "Connect";
}
export function GettingStarted(controls: Controls) {
  const { model, open } = controls;
  return (
    <div className="start">
      <section className="welcome panel">
        <Orbit />
        <div>
          <h1>Welcome to Baseline</h1>
          <p>Connect a source to see your 30-day averages.</p>
        </div>
      </section>
      <FocusStrip {...controls} date={model.today} />
      <section className="sources panel">
        <h2>Data sources</h2>
        {providers.map((p) => (
          <button
            key={p}
            className="source intro"
            type="button"
            onClick={() => open(p)}
          >
            <SourceMark source={p} />
            <span className="sourceTitle">
              {names[p]}
              <small>{desc[p]}</small>
            </span>
            <span className="actionLabel">
              {model.data.sources[p]
                ? "Manage"
                : intro(p, model.data.stravaReady)}{" "}
              <ChevronRight />
            </span>
          </button>
        ))}
      </section>
      <p className="security">
        <LockKeyhole />
        Private dashboard
      </p>
    </div>
  );
}
type Props = Controls & {
  folder?: FolderLink;
  backupCheck?: BackupCheck;
  unlink: () => void;
  signedOut: () => void;
};
function RingCoverage({ model, trend }: Pick<Controls, "model" | "trend">) {
  const [expanded, setExpanded] = useState(false);
  const { ring } = model.data;
  const dates = Object.keys(ring).sort();
  const signals = model.available.filter((m) => m.group === "Oura");
  if (!signals.length) return null;
  return (
    <details
      className="sourceCoverage"
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>
        {signals.length} metrics · {prettyDate(dates[0], "long")} –{" "}
        {prettyDate(dates[dates.length - 1], "long")}
      </summary>
      {expanded && (
        <>
          <p>Select a metric to see its trend.</p>
          <div>
            {signals.map((m) => {
              const observed = dates.filter((date) =>
                m.id.startsWith("activity:")
                  ? m.values[date] > 0
                  : ring[date][m.id as Signal] != null,
              );
              return (
                <button
                  type="button"
                  key={m.id}
                  onClick={() => trend(m.id, observed.at(-1) ?? model.today)}
                >
                  <span>{m.name}</span>
                  <span>
                    {observed.length.toLocaleString()} <ChevronRight />
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </details>
  );
}
function sourceUpdate(
  provider: Provider,
  status: SourceStatus,
  zone: string,
  backup: BackupCheck | undefined,
  busy: string,
) {
  if (backup === "permission") return "Folder access needed. Choose Refresh.";
  if (backup === "review") return "Backup differs. Check it in Update import.";
  if (backup === "error") return "Last backup check failed. Try Refresh.";
  if (backup) {
    const checked = "Checked " + ago(backup.at);
    if (!backup.backupAt) return checked;
    const saved = new Date(backup.backupAt).toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: zone,
    });
    return "Backup from " + saved + " · " + checked;
  }
  if (
    !status.connected &&
    (provider === "hevy" || provider === "strava") &&
    status.synced
  )
    return "File imported " + ago(status.synced);
  if (!status.connected && status.archiveAt)
    return "Imported " + ago(status.archiveAt);
  if (status.synced)
    return (
      (provider === "oura"
        ? "Loaded "
        : provider === "hevy" || provider === "strava"
          ? "Checked "
          : "Updated ") + ago(status.synced)
    );
  return provider === "oura" && busy === "oura"
    ? "Loading readings…"
    : "Awaiting first refresh";
}
export function Settings({
  model,
  open,
  trend,
  reload,
  busy,
  sync,
  folder,
  backupCheck,
  unlink,
  signedOut,
}: Props) {
  const { sources, habits, workouts, ring, settings, email } = model.data;
  const [logout, setLogout] = useState<"idle" | "busy" | "failed">("idle");
  async function signOut() {
    if (logout === "busy") return;
    setLogout("busy");
    try {
      // A form navigation can send Origin: null with our no-referrer policy.
      // Use the same kind of request as our other authenticated writes.
      const response = await fetch("/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json" },
      });
      if (response.ok && (await response.json()).signedOut === true) {
        signedOut();
        return;
      }
    } catch {
      // Keep this page available for a retry until the server confirms.
    }
    setLogout("failed");
  }
  const lastHabit = habits
    .flatMap((h) => Object.keys(h.values))
    .sort()
    .at(-1);
  const counts = {
    strava: sources.strava?.connected
      ? "Recent activities"
      : "Activity history",
    oura: Object.keys(ring).length.toLocaleString() + " days",
    habitkit: habits.length + " habits",
    hevy: workouts.length.toLocaleString() + " workouts",
  };
  return (
    <div className="settings">
      <h1>Settings</h1>
      <h2>Data sources</h2>
      <section className="panel sources">
        {providers.map((p) => {
          const status = sources[p];
          const linked = p === "habitkit" && !!folder;
          const last =
            p === "habitkit"
              ? lastHabit
              : p === "oura"
                ? Object.keys(ring).sort().at(-1)
                : p === "hevy" && workouts[0]
                  ? dayAt(workouts[0].start, settings.zone)
                  : undefined;
          return (
            <div className="sourceSettings" key={p}>
              <div className="source">
                <SourceMark source={p} />
                <div className="sourceTitle">
                  {names[p]}
                  {status?.connected && (
                    <span className="connected">
                      <Check />
                      {p === "habitkit"
                        ? linked
                          ? folder.onOpen
                            ? "Auto-import on"
                            : "Folder linked"
                          : "Imported"
                        : "Connected"}
                    </span>
                  )}
                  <small>
                    {status
                      ? counts[p] +
                        (last ? " · Latest " + prettyDate(last, "long") : "")
                      : desc[p]}
                  </small>
                  {status && (
                    <small
                      title={
                        status.synced
                          ? new Date(status.synced).toLocaleString()
                          : ""
                      }
                    >
                      {sourceUpdate(
                        p,
                        status,
                        settings.zone,
                        linked ? backupCheck : undefined,
                        busy,
                      )}
                    </small>
                  )}
                </div>
                <div className="sourceActions">
                  {status?.connected && (p !== "habitkit" || linked) && (
                    <button
                      className="button subtle"
                      disabled={!!busy}
                      type="button"
                      onClick={() => sync(p)}
                    >
                      <RefreshCw className={busy === p ? "spin" : ""} />
                      Refresh
                    </button>
                  )}
                  <button
                    disabled={!!busy}
                    type="button"
                    className={"button " + (status ? "subtle" : "")}
                    onClick={() => open(p)}
                  >
                    {(p === "hevy" || p === "strava") &&
                    status &&
                    !status.connected
                      ? "Update import"
                      : !status?.connected
                        ? intro(p, model.data.stravaReady)
                        : p === "habitkit"
                          ? "Update import"
                          : "Reconnect"}
                  </button>
                  {status && (
                    <button
                      disabled={!!busy}
                      className="icon danger"
                      type="button"
                      aria-label={"Remove " + names[p]}
                      onClick={() => open({ remove: p })}
                    >
                      <Trash2 />
                    </button>
                  )}
                </div>
              </div>
              {p === "oura" && status && (
                <>
                  {status.loaded &&
                    !status.loaded.includes("Workouts") &&
                    !status.unavailable?.includes("Workouts") && (
                      <small className="sourceNote">
                        Reconnect and allow Workouts to see individual
                        activities.
                      </small>
                    )}
                  {status.activities &&
                    !status.unavailable?.includes("Workouts") && (
                      <small className="sourceNote">
                        {status.activities.length === 1
                          ? "1 activity loaded"
                          : status.activities.length.toLocaleString() +
                            " activities loaded"}
                      </small>
                    )}
                  {status.unavailable?.length ? (
                    <small className="sourceWarning">
                      Unavailable from Oura · {status.unavailable.join(", ")}.
                      Try Refresh or check permissions.
                    </small>
                  ) : (
                    status.stressAvailable === false && (
                      <small className="sourceWarning">
                        Reconnect with Stress enabled to include stress and
                        recovery.
                      </small>
                    )
                  )}
                  {status.pulse === "failed" && (
                    <small className="sourceWarning">
                      Heart rate unavailable. Refresh to retry.
                    </small>
                  )}
                  {status.pulse === "loading" && (
                    <small className="sourceNote" role="status">
                      {status.pulseTo
                        ? "Loading heart rate history through " +
                          prettyDate(status.pulseTo, "long") +
                          "…"
                        : "Loading heart rate samples…"}
                    </small>
                  )}
                  <RingCoverage model={model} trend={trend} />
                  {status.connected && !status.full && (
                    <button
                      className="link secondary"
                      type="button"
                      disabled={!!busy}
                      onClick={() => sync(p, true)}
                    >
                      Load full history <RefreshCw />
                    </button>
                  )}
                </>
              )}
              {p === "oura" && (
                <div className="updatesLine">
                  <button
                    type="button"
                    className="link"
                    disabled={!!busy}
                    onClick={() => open("archive")}
                  >
                    {status?.archiveDays
                      ? "Manage Oura export"
                      : "Import Oura export"}{" "}
                    <Upload />
                  </button>
                  {status?.archiveDays ? (
                    <small>
                      {status.archiveDays.toLocaleString()} days from files
                    </small>
                  ) : null}
                </div>
              )}
              {model.data.delivery &&
                status?.connected &&
                (p === "oura" || p === "hevy") && (
                  <Delivery provider={p} status={status} reload={reload} />
                )}
              {linked && (
                <button
                  className="link secondary"
                  type="button"
                  disabled={!!busy}
                  onClick={unlink}
                >
                  Unlink local folder <Link2Off />
                </button>
              )}
            </div>
          );
        })}
      </section>
      {model.data.sources.oura?.connected && (
        <p className="hint">Sync your ring in Oura before refreshing.</p>
      )}
      <h2>Preferences</h2>
      <button
        type="button"
        className="panel prefs row"
        onClick={() => open("settings")}
      >
        <span>
          Time zone, units &amp; profile
          <small>
            {settings.zone.replaceAll("_", " ")} ·{" "}
            {profileText(settings) || settings.weight}
          </small>
        </span>
        <Pencil />
      </button>
      {(Object.keys(model.data.focus ?? {}).length > 0 ||
        Object.keys(model.data.workRatings ?? {}).length > 0) && (
        <button
          type="button"
          className="panel prefs row focusPrefs"
          onClick={() => open({ focus: null })}
        >
          <span>
            Clear focus history<small>Remove all checks and work ratings</small>
          </span>
          <Trash2 />
        </button>
      )}
      <a href="#journal" className="panel prefs row focusPrefs">
        <span>
          Mood history<small>Daily ratings, windows and waves</small>
        </span>
        <ChevronRight />
      </a>
      <h2>Account</h2>
      <section className="panel prefs accountPrefs">
        <div className="row">
          <span>
            {email}
            <small>
              {model.data.member
                ? model.data.googleLinked
                  ? "Google and passkey"
                  : "Passkey"
                : "Google account"}
            </small>
          </span>
          <button
            className="button subtle"
            type="button"
            onClick={signOut}
            disabled={logout === "busy"}
          >
            <LogOut />
            {logout === "busy" ? "Signing out…" : "Sign out"}
          </button>
        </div>
        {model.data.member && model.data.googleLinked && model.data.viewTag && (
          <UnlinkGoogle tag={model.data.viewTag} reload={reload} />
        )}
        {!model.data.member &&
          model.data.passkey &&
          model.data.viewTag &&
          model.data.secureSetup && <OwnerPasskey tag={model.data.viewTag} />}
      </section>
      {logout === "failed" && (
        <p role="alert" className="hint">
          Couldn’t confirm sign-out. Try again.
        </p>
      )}
      <p className="hint">
        <LockKeyhole />
        Credentials are encrypted.
        {model.data.sources.oura?.connected &&
          (model.data.storeApi
            ? " Oura daily summaries are saved."
            : " Live Oura readings stay in this tab.")}
      </p>
      <div className="policyLinks">
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
      </div>
    </div>
  );
}

export type Submit = (
  op: Record<string, unknown> | undefined,
  label: string,
  folder?: FolderLink,
) => Promise<void>;
export function Setup({
  model,
  panel,
  close,
  busy,
  submit,
}: {
  model: Controls["model"];
  panel: Exclude<Panel, { focus: string | null }>;
  close: () => void;
  busy: string;
  submit: Submit;
}) {
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const locked = !!busy || reading;
  const [workouts, setWorkouts] = useState<WorkoutFile>();
  const [byFile, setByFile] = useState(
    model.data.sources.hevy?.connected === false,
  );
  const [habits, setHabits] = useState<Habit[]>();
  const [folder, setFolder] = useState<BackupFolder>();
  const [backupAt, setBackupAt] = useState<number>();
  const [replace, setReplace] = useState(false);
  const [onOpen, setOnOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [newClient, setNewClient] = useState(
    !model.data.sources.oura?.connected && !model.data.sharedOura,
  );
  const [extended, setExtended] = useState(true);
  const file = useRef<HTMLInputElement>(null);
  const data = model.data;
  const [zone, setZone] = useState(data.settings.zone);
  const [moodFirst, setMoodFirst] = useState(
    data.settings.moodFirst ?? !!data.member,
  );
  const [weight, setWeight] = useState<Weight>(data.settings.weight);
  const [profile, setProfile] = useState(data.settings);
  const [values, setValues] = useState(() => fields(data.settings));
  function changeUnit(unit: string) {
    if (unit !== "lb" && unit !== "kg") return;
    const current = { ...profile, ...measurements(values, weight, profile) };
    setProfile(current);
    setWeight(unit);
    setValues(fields(current, unit));
  }
  function measure(
    key: keyof typeof values,
    label: string,
    min: number,
    max: number,
    step: number | "any" = "any",
  ) {
    return (
      <label key={key}>
        {label}
        <input
          type="number"
          step={step}
          inputMode={step === 1 ? "numeric" : "decimal"}
          min={min}
          max={max}
          value={values[key]}
          placeholder="Optional"
          required={key === "feet" && !!values.inches}
          onChange={(e) => setValues({ ...values, [key]: e.target.value })}
        />
      </label>
    );
  }
  const removing = typeof panel === "object" ? panel.remove : undefined;
  const title = removing
    ? "Remove " + names[removing] + "?"
    : panel === "settings"
      ? "Preferences"
      : panel === "habitkit"
        ? "Import HabitKit"
        : "Connect " + (panel === "oura" ? "Oura Ring" : "Hevy");
  const redirect = location.origin + "/api/oura/callback";
  const needsKey =
    ((panel === "hevy" && !byFile) || panel === "oura") && !data.secureSetup;
  const delta = habits && habitChanges(data.habits, habits);
  const previous = data.sources.habitkit;
  const caution = !!(delta && (delta.lost || delta.removed));
  const linkOnly = !!(
    folder &&
    previous &&
    delta &&
    (caution || !(delta.newEntries || delta.added || delta.changed))
  );
  const latest = habits
    ?.flatMap((h) => Object.keys(h.values))
    .sort()
    .at(-1);
  async function read(f?: File) {
    setError("");
    setReplace(false);
    setHabits(undefined);
    setFolder(undefined);
    setBackupAt(undefined);
    setReading(true);
    try {
      if (f) setHabits(await readFile(f));
      else if (window.showDirectoryPicker) {
        const dir = await window.showDirectoryPicker({ mode: "read" });
        const backup = await newest(dir);
        setHabits(await readFile(backup.file));
        setBackupAt(backup.backupAt);
        setFolder(dir);
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError(message(e));
    } finally {
      setReading(false);
    }
  }
  async function readWorkouts(file: File) {
    setReading(true);
    setError("");
    setWorkouts(undefined);
    setReplace(false);
    try {
      if (file.size > 20000000) {
        setError("Choose a workout file under 20 MB.");
        return;
      }
      const { parseWorkouts } = await import("../lib/hevy-file");
      setWorkouts(parseWorkouts(await file.text(), zone));
    } catch (e) {
      setError(message(e));
    } finally {
      setReading(false);
    }
  }
  const canSend =
    !needsKey &&
    (panel !== "hevy" ||
      !byFile ||
      (!!workouts && (!data.sources.hevy || replace))) &&
    (panel !== "habitkit" || (!!habits && (!caution || replace || linkOnly)));
  const label = removing
    ? "Remove data"
    : panel === "settings"
      ? "Save preferences"
      : panel === "oura"
        ? "Continue to Oura"
        : panel === "hevy"
          ? "Import workouts"
          : linkOnly
            ? "Link folder only"
            : folder
              ? "Import & link folder"
              : "Import habits";
  return (
    <Modal
      title={title}
      close={() => {
        if (!locked) close();
      }}
    >
      <form
        className="setup"
        onSubmit={async (e) => {
          e.preventDefault();
          if (locked || !canSend) return;
          const inputs = new FormData(e.currentTarget);
          setError("");
          try {
            if (removing === "strava")
              await submit(
                {
                  op: "stravaDisconnect",
                  revision: data.sources.strava?.revision,
                },
                "Strava data removed",
              );
            else if (removing)
              await submit(
                { op: "remove", provider: removing },
                names[removing] + " data removed",
              );
            else if (panel === "settings")
              await submit(
                {
                  op: "settings",
                  moodFirst,
                  zone,
                  weight,
                  ...measurements(values, weight, profile),
                },
                "Preferences updated",
              );
            else if (panel === "oura")
              await submit(
                {
                  op: "authorize",
                  extended,
                  ...(newClient
                    ? {
                        clientId: inputs.get("clientId"),
                        clientSecret: inputs.get("clientSecret"),
                      }
                    : {}),
                },
                "",
              );
            else if (panel === "hevy")
              await submit(
                byFile
                  ? {
                      op: "hevyFile",
                      workouts,
                      replace,
                      revision: data.sources.hevy?.revision,
                    }
                  : { op: "hevy", apiKey: inputs.get("apiKey") },
                "Hevy history updated",
              );
            else if (habits)
              await submit(
                linkOnly
                  ? undefined
                  : {
                      op: "habitkit",
                      habits,
                      replace,
                      revision: previous?.revision,
                    },
                linkOnly
                  ? "Folder linked. History unchanged."
                  : "HabitKit updated",
                folder ? { handle: folder, onOpen, backupAt } : undefined,
              );
          } catch (err) {
            setError(message(err));
          }
        }}
      >
        {removing ? (
          <p>
            Permanently delete imported {names[removing]} data from Baseline?{" "}
            {removing !== "habitkit" && data.sources[removing]?.connected
              ? "Saved credentials will also be deleted. "
              : ""}
            Your original data stays intact.
          </p>
        ) : panel === "settings" ? (
          <>
            <div className="optionLabel">
              Time zone
              <Picker label="Time zone" value={zone} change={setZone}>
                {Array.from(
                  new Set([zone, ...Intl.supportedValuesOf("timeZone"), "UTC"]),
                )
                  .sort()
                  .map((t) => (
                    <option key={t} value={t}>
                      {t.replaceAll("_", " ")}
                    </option>
                  ))}
              </Picker>
            </div>
            <div className="optionLabel">
              Weight unit
              <Picker label="Weight unit" value={weight} change={changeUnit}>
                <option value="kg">Kilograms &amp; centimetres</option>
                <option value="lb">Pounds, feet &amp; inches</option>
              </Picker>
            </div>
            <div className="profileInputs">
              {measure(
                "mass",
                `Weight (${weight})`,
                0.1,
                weight === "kg" ? 1000 : 2204,
              )}
              {weight === "kg" ? (
                measure("height", "Height (cm)", 1, 300)
              ) : (
                <>
                  {measure("feet", "Height (ft)", 1, 9, 1)}
                  {measure("inches", "Inches", 0, 11.99)}
                </>
              )}
            </div>
            <label className="confirmBox">
              <input
                type="checkbox"
                checked={moodFirst}
                onChange={(event) => setMoodFirst(event.target.checked)}
              />
              Show one-tap mood on Overview
            </label>
            <small>
              Time zone applies to today and Hevy. Oura and HabitKit keep their
              original dates.
            </small>
          </>
        ) : panel === "hevy" && byFile ? (
          <>
            <p>
              Hevy → Profile → Settings → Export &amp; Import Data → Export Data
              → Export Workouts
            </p>
            <small>
              Use a full CSV. Dates use {zone.replaceAll("_", " ")}. Notes stay
              on this device.
            </small>
            <input
              ref={file}
              hidden
              type="file"
              aria-label="Hevy workout CSV"
              accept=".csv,text/csv"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void readWorkouts(f);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className="upload"
              disabled={locked}
              onClick={() => file.current?.click()}
            >
              <Upload />
              {reading ? "Reading…" : "Choose CSV file"}
            </button>
            {workouts && (
              <div className="filePreview">
                <strong>
                  {workouts.length}{" "}
                  {workouts.length === 1 ? "workout" : "workouts"} ·{" "}
                  {workouts.reduce(
                    (count, w) =>
                      count +
                      w.exercises.reduce((sum, ex) => sum + ex.sets.length, 0),
                    0,
                  )}{" "}
                  sets
                </strong>
                <small>
                  {prettyDate(
                    dayAt(workouts[workouts.length - 1].start_time, zone),
                    "long",
                  )}{" "}
                  – {prettyDate(dayAt(workouts[0].start_time, zone), "long")}
                </small>
                {data.sources.hevy && (
                  <label className="confirmBox">
                    <input
                      type="checkbox"
                      checked={replace}
                      onChange={(e) => setReplace(e.target.checked)}
                    />{" "}
                    Replace the previous file ({data.workouts.length} workouts).
                    Missing workouts will be removed.
                  </label>
                )}
              </div>
            )}
            {data.secureSetup && (
              <button
                type="button"
                className="link"
                disabled={locked}
                onClick={() => {
                  setError("");
                  setByFile(false);
                }}
              >
                Use a Hevy Pro key instead
              </button>
            )}
          </>
        ) : needsKey ? (
          <p>
            Server encryption is not configured. Set HEALTH_ENCRYPTION_KEY
            before connecting.
          </p>
        ) : panel === "oura" ? (
          <>
            {newClient ? (
              <>
                <p>
                  Register a personal app in{" "}
                  <a
                    href="https://developer.ouraring.com/applications"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Oura Developer Portal <ExternalLink />
                  </a>{" "}
                  with Daily and Stress access. Use this redirect URL.
                </p>
                <button
                  type="button"
                  className="copy"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(redirect);
                      setCopied(true);
                    } catch {
                      setError("Select the redirect URL to copy it manually.");
                    }
                  }}
                >
                  {redirect}
                  {copied ? <Check /> : <Copy />}
                </button>
                <label>
                  Client ID
                  <input
                    name="clientId"
                    autoComplete="off"
                    type="text"
                    autoCapitalize="off"
                    spellCheck={false}
                    required
                    maxLength={512}
                  />
                </label>
                <label>
                  Client secret
                  <input
                    name="clientSecret"
                    type="password"
                    autoComplete="new-password"
                    required
                    maxLength={512}
                  />
                </label>
              </>
            ) : data.sharedOura ? (
              <p>Connect your ring to this dashboard.</p>
            ) : (
              <p>
                Use your saved Oura app or{" "}
                <button
                  type="button"
                  className="link"
                  onClick={() => setNewClient(true)}
                >
                  change app details
                </button>
                .
              </p>
            )}
            <label className="confirmBox">
              <input
                type="checkbox"
                checked={extended}
                onChange={(e) => setExtended(e.target.checked)}
              />
              Include heart rate, heart health, blood oxygen, workouts and
              sessions
            </label>
            <small>
              {!data.sharedOura &&
                "Enable optional access in the developer portal first. "}
              Choose what to share in Oura.{" "}
              {data.storeApi
                ? "We save encrypted credentials and daily summaries."
                : "We save encrypted credentials. Readings stay in this tab."}{" "}
              Disconnect in Settings.{" "}
              <a href="/privacy" target="_blank" rel="noreferrer">
                Privacy
              </a>
              {" · "}
              <a href="/terms" target="_blank" rel="noreferrer">
                Terms
              </a>
            </small>
          </>
        ) : panel === "hevy" ? (
          <>
            <p>
              Use your{" "}
              <a
                href="https://developers.hevy.com/api-key"
                target="_blank"
                rel="noreferrer"
              >
                personal API key <ExternalLink />
              </a>{" "}
              from Hevy Pro. Baseline only reads workouts. Keep your key private
              as it also allows edits.
            </p>
            <label>
              API key
              <input
                type="password"
                autoComplete="new-password"
                name="apiKey"
                required
                maxLength={512}
              />
            </label>
            {data.sources.hevy?.connected === false && (
              <small>
                Connecting replaces imported workouts with your Hevy history.
              </small>
            )}
            {!data.sources.hevy?.connected && (
              <button
                type="button"
                className="link"
                disabled={locked}
                onClick={() => {
                  setError("");
                  setByFile(true);
                }}
              >
                Import CSV instead
              </button>
            )}
          </>
        ) : (
          <>
            <p>Choose a JSON backup from iCloud Drive → HabitKit.</p>
            <details className="focusMore">
              <summary>How to back up</summary>
              <p>
                In HabitKit, open Settings → Backup &amp; Restore → Back up now.
              </p>
            </details>
            <input
              hidden
              ref={file}
              type="file"
              aria-label="HabitKit backup"
              accept=".json,application/json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void read(f);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className="upload"
              disabled={locked}
              onClick={() => file.current?.click()}
            >
              <Upload />
              Choose JSON file
            </button>
            {window.showDirectoryPicker && (
              <>
                <button
                  type="button"
                  disabled={locked}
                  className="link"
                  onClick={() => read()}
                >
                  <FolderOpen />
                  Link backup folder
                </button>
                <small>
                  Link only the HabitKit folder. Refresh checks the latest
                  backup.
                </small>
              </>
            )}
            {reading && <small>Reading backup…</small>}
            {habits && delta && (
              <div className="previewImport">
                <b>
                  {habits.length} habits · {delta.entries.toLocaleString()}{" "}
                  entries
                </b>
                <small>
                  {latest && "Last entry " + prettyDate(latest, "long") + ". "}
                  {previous &&
                    !linkOnly &&
                    delta.newEntries +
                      " new, " +
                      delta.changed +
                      " increased. "}
                  Notes and reminders stay on this device.
                </small>
                {linkOnly && (
                  <small>
                    {caution
                      ? "This backup would remove habits or lower totals. Upload manually to review changes."
                      : "No new entries. Linking keeps your current history."}
                  </small>
                )}
                {folder && (
                  <label className="confirmBox">
                    <input
                      type="checkbox"
                      checked={onOpen}
                      onChange={(e) => setOnOpen(e.target.checked)}
                    />
                    Sync on open and every minute while visible on this device
                  </label>
                )}
                {caution && !folder && (
                  <label className="confirmBox">
                    <input
                      type="checkbox"
                      checked={replace}
                      onChange={(e) => setReplace(e.target.checked)}
                    />
                    Replace history. This will{" "}
                    {delta.removed > 0 &&
                      "remove " +
                        delta.removed +
                        (delta.removed === 1 ? " habit" : " habits") +
                        (delta.lost ? " and " : "")}
                    {delta.lost > 0 &&
                      "remove or lower " +
                        delta.lost +
                        (delta.lost === 1 ? " entry" : " entries")}
                    .
                  </label>
                )}
              </div>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {canSend && (
          <button
            className={"button confirm " + (removing ? "destructive" : "")}
            type="submit"
            disabled={locked}
          >
            {locked ? (
              <>
                <LoaderCircle className="spin" />
                Working…
              </>
            ) : (
              <>
                {label}
                {panel === "oura" && <ArrowUpRight />}
              </>
            )}
          </button>
        )}
      </form>
    </Modal>
  );
}
