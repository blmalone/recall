import { type ReactNode, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  LoaderCircle,
  Upload,
} from "lucide-react";
import { focusTests, type FocusTarget } from "../lib/focus";
import { dayAt, prettyDate } from "../lib/calendar";
import { Problem, type Habit, type Provider } from "../lib/types";
import { fields, measurements } from "../lib/profile";
import type { WorkoutFile } from "../lib/hevy";
import { habitChanges, latestHabitDay } from "../lib/habitkit";
import { message, names, type SetupPanel, type SetupProps } from "./client";
import { type BackupFolder, newest, readFile } from "./folder";
import { Modal, Picker } from "./shared";
import { ArchiveImport } from "./archive";

export function Setup({ panel, ...props }: SetupProps & { panel: SetupPanel }) {
  if (typeof panel === "object")
    return <RemoveSource {...props} provider={panel.remove} />;
  switch (panel) {
    case "focusHistory":
      return <FocusHistory {...props} />;
    case "settings":
      return <Preferences {...props} />;
    case "archive":
      return <ArchiveImport {...props} />;
    case "oura":
      return <OuraSetup {...props} />;
    case "hevy":
      return <HevySetup {...props} />;
    case "habitkit":
      return <HabitKitSetup {...props} />;
  }
}

type DialogProps = Pick<SetupProps, "close" | "busy">;

function SetupForm({
  title,
  close,
  busy,
  action,
  destructive,
  onSave,
  children,
}: DialogProps & {
  title: string;
  action?: ReactNode;
  destructive?: boolean;
  onSave: (fields: FormData) => Promise<void>;
  children: ReactNode;
}) {
  const [error, setError] = useState("");
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) close();
      }}
    >
      <form
        onChange={() => setError("")}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !action) return;
          setError("");
          try {
            await onSave(new FormData(e.currentTarget));
          } catch (err) {
            setError(message(err));
          }
        }}
      >
        <fieldset className="setup" disabled={busy}>
          {children}
          {error && <p role="alert">{error}</p>}
          {action && (
            <button
              className={
                destructive ? "button confirm destructive" : "button confirm"
              }
              type="submit"
            >
              {busy ? (
                <>
                  <LoaderCircle className="spin" /> Working…
                </>
              ) : (
                action
              )}
            </button>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}

function RemoveSource({
  data,
  submit,
  provider,
  ...dialog
}: SetupProps & { provider: Provider }) {
  const name = names[provider];
  return (
    <SetupForm
      {...dialog}
      title={`Remove ${name}?`}
      action="Remove data"
      destructive
      onSave={() => submit({ op: "remove", provider }, `${name} data removed`)}
    >
      <p>
        Permanently delete {name} data{" "}
        {provider !== "habitkit" &&
          data.sources[provider]?.connected &&
          "and saved credentials "}
        from Baseline? Your original data stays intact.
        {provider === "habitkit" &&
          data.habitkitSync &&
          " This also disconnects iPhone sync."}
      </p>
    </SetupForm>
  );
}

function FocusHistory({ data, submit, ...dialog }: SetupProps) {
  const [selection, setSelection] = useState("");
  const results: { target: FocusTarget; label: string }[] = [];
  for (const [day, checks] of Object.entries(data.focus ?? {})) {
    for (const test of focusTests) {
      const result = checks[test];
      if (!result) continue;
      const name = {
        memory: "Memory",
        matching: "Symbol matching",
        reaction: "Reaction time",
      }[test];
      results.push({
        target: { day, test, revision: result.revision },
        label: name,
      });
    }
  }
  for (const [day, rating] of Object.entries(data.workRatings ?? {})) {
    results.push({
      target: { day, test: "work", revision: rating.revision },
      label: "Focus at work",
    });
  }
  results.sort((a, b) => b.target.day.localeCompare(a.target.day));
  const all = selection === "all";
  const chosen = results.find(({ target }) => target.revision === selection);
  return (
    <SetupForm
      {...dialog}
      title="Past focus results"
      destructive
      action={
        all ? "Delete all past results" : chosen ? "Delete result" : undefined
      }
      onSave={async () => {
        if (all || chosen)
          await submit(
            { op: "removeFocus", target: chosen?.target ?? null },
            all ? "Focus history deleted" : "Result deleted",
          );
      }}
    >
      <p>View past scores in Trends. Deleting a result is permanent.</p>
      <Picker label="Result to delete" value={selection} change={setSelection}>
        <option value="">Choose a result</option>
        {results.map(({ target, label }) => (
          <option key={target.revision} value={target.revision}>
            {prettyDate(target.day, "long")} · {label}
          </option>
        ))}
        <option value="all">All past tests and work ratings</option>
      </Picker>
      {all && (
        <p>
          Delete all past tests and work ratings? Your journal and clarity
          check-ins will stay.
        </p>
      )}
    </SetupForm>
  );
}

function Preferences({ data, submit, ...dialog }: SetupProps) {
  const [zone, setZone] = useState(data.settings.zone);
  const [weight, setWeight] = useState(data.settings.weight);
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

  return (
    <SetupForm
      {...dialog}
      title="Preferences"
      action="Save preferences"
      onSave={() =>
        submit(
          {
            op: "settings",
            zone,
            weight,
            ...measurements(values, weight, profile),
          },
          "Preferences updated",
        )
      }
    >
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
      <small>
        Time zone applies to today and Hevy. Oura and HabitKit keep their
        original dates.
      </small>
    </SetupForm>
  );
}

function EncryptionRequired({
  provider,
  close,
}: {
  provider: "hevy" | "oura";
  close: () => void;
}) {
  return (
    <Modal title={`Connect ${names[provider]}`} close={close}>
      <p>Set HEALTH_ENCRYPTION_KEY on the server before connecting.</p>
    </Modal>
  );
}

function OuraSetup({ data, submit, ...dialog }: SetupProps) {
  const [newClient, setNewClient] = useState(
    !data.sources.oura?.connected && !data.sharedOura,
  );
  const [copy, setCopy] = useState<"idle" | "done" | "manual">("idle");
  if (!data.secureSetup)
    return <EncryptionRequired provider="oura" close={dialog.close} />;
  const redirect = `${location.origin}/api/oura/callback`;
  return (
    <SetupForm
      {...dialog}
      title="Connect Oura Ring"
      action={
        <>
          Continue to Oura <ArrowUpRight />
        </>
      }
      onSave={(inputs) =>
        submit(
          {
            op: "authorize",
            extended: inputs.has("extended"),
            ...(newClient && {
              clientId: inputs.get("clientId"),
              clientSecret: inputs.get("clientSecret"),
            }),
          },
          "",
        )
      }
    >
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
                setCopy("done");
              } catch {
                setCopy("manual");
              }
            }}
          >
            {redirect}
            {copy === "done" ? <Check /> : <Copy />}
          </button>
          {copy === "manual" && (
            <small role="alert">Select the URL to copy it manually.</small>
          )}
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
      ) : (
        !data.sharedOura && (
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
        )
      )}
      <label className="confirmBox">
        <input type="checkbox" name="extended" defaultChecked />
        Include heart rate, heart health, blood oxygen, workouts and sessions
      </label>
      <small>
        {!data.sharedOura &&
          "Enable optional access in the developer portal first. "}

        <a href="/privacy" target="_blank" rel="noreferrer">
          Privacy
        </a>
        {" · "}
        <a href="/terms" target="_blank" rel="noreferrer">
          Terms
        </a>
      </small>
    </SetupForm>
  );
}

function ChooseFile({
  label,
  accept,
  onChoose,
  children,
}: {
  label: string;
  accept: string;
  onChoose: (file: File) => void;
  children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        hidden
        type="file"
        aria-label={label}
        accept={accept}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onChoose(file);
        }}
      />
      <button
        type="button"
        className="upload"
        onClick={() => input.current?.click()}
      >
        <Upload />
        {children}
      </button>
    </>
  );
}

// A new file invalidates both the previous preview and consent to replace data.
function useImportPreview<T>() {
  const [preview, setPreview] = useState<T>();
  const [replace, setReplace] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  async function read(load: () => Promise<T>) {
    setReplace(false);
    setPreview(undefined);
    setError("");
    setReading(true);
    try {
      setPreview(await load());
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setError(message(e));
    } finally {
      setReading(false);
    }
  }
  return { preview, replace, setReplace, reading, error, read };
}

function HevySetup(props: SetupProps) {
  const { data, submit, ...dialog } = props;
  const source = data.sources.hevy;
  const [byFile, setByFile] = useState(
    source?.connected === false || (!source && !data.secureSetup),
  );
  if (byFile)
    return <HevyFile {...props} showKeyForm={() => setByFile(false)} />;
  if (!data.secureSetup)
    return <EncryptionRequired provider="hevy" close={dialog.close} />;
  return (
    <SetupForm
      {...dialog}
      title="Connect Hevy"
      action="Import workouts"
      onSave={(inputs) =>
        submit(
          { op: "hevy", apiKey: inputs.get("apiKey") },
          "Hevy history updated",
        )
      }
    >
      <p>
        Use your{" "}
        <a
          href="https://developers.hevy.com/api-key"
          target="_blank"
          rel="noreferrer"
        >
          personal API key <ExternalLink />
        </a>{" "}
        from Hevy Pro. Keep it private. The key also allows edits.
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
      {source?.connected === false && (
        <small>
          Connecting replaces imported workouts with your Hevy history.
        </small>
      )}
      {!source?.connected && (
        <button type="button" className="link" onClick={() => setByFile(true)}>
          Import CSV instead
        </button>
      )}
    </SetupForm>
  );
}

function HevyFile({
  data,
  submit,
  close,
  busy,
  showKeyForm,
}: SetupProps & { showKeyForm: () => void }) {
  const {
    preview: workouts,
    reading,
    error,
    read,
    replace,
    setReplace,
  } = useImportPreview<WorkoutFile>();
  const { zone } = data.settings;
  const previous = data.sources.hevy;
  async function load(file: File) {
    if (file.size > 20000000)
      throw new Problem("Choose a workout file under 20 MB.");
    const { parseWorkouts } = await import("../lib/hevy-file");
    return parseWorkouts(await file.text(), zone);
  }
  return (
    <SetupForm
      close={close}
      busy={busy || reading}
      title="Import Hevy workouts"
      action={workouts && (!previous || replace) && "Import workouts"}
      onSave={() =>
        submit(
          { op: "hevyFile", workouts, replace, revision: previous?.revision },
          "Hevy history updated",
        )
      }
    >
      <p>
        Choose your full workout export. Dates use {zone.replaceAll("_", " ")}.
      </p>
      <details className="moreDetails">
        <summary>How to export</summary>
        <p>
          Hevy → Profile → Settings → Export &amp; Import Data → Export Data →
          Export Workouts
        </p>
      </details>
      <ChooseFile
        label="Hevy workout CSV"
        accept=".csv,text/csv"
        onChoose={(file) => read(() => load(file))}
      >
        {reading ? "Reading…" : "Choose CSV file"}
      </ChooseFile>
      {error && <p role="alert">{error}</p>}
      {workouts && (
        <div className="filePreview">
          <strong>
            {workouts.length} {workouts.length === 1 ? "workout" : "workouts"} ·{" "}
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
          {previous && (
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
        <button type="button" className="link" onClick={showKeyForm}>
          Use a Hevy Pro key instead
        </button>
      )}
    </SetupForm>
  );
}

type HabitPreview = {
  habits: Habit[];
  folder?: BackupFolder;
  backupAt?: number;
};
function HabitKitSetup({ data, submit, busy, close }: SetupProps) {
  const { preview, reading, error, read, replace, setReplace } =
    useImportPreview<HabitPreview>();
  const { habits, folder, backupAt } = preview ?? {};
  const [onOpen, setOnOpen] = useState(false);
  const delta = habits && habitChanges(data.habits, habits);
  const previous = data.sources.habitkit;
  const caution = !!(delta && (delta.lost || delta.removed));
  const linkOnly = !!(
    folder &&
    previous &&
    delta &&
    (caution || !(delta.newEntries || delta.added || delta.changed))
  );
  const latest = habits && latestHabitDay(habits);

  const ready = habits && (!caution || replace || linkOnly);
  const label = linkOnly
    ? "Link folder only"
    : folder
      ? "Import & link folder"
      : "Import habits";
  const pickFolder = window.showDirectoryPicker?.bind(window);
  return (
    <SetupForm
      close={close}
      busy={busy || reading}
      title="Import HabitKit"
      action={ready && label}
      onSave={() =>
        submit(
          linkOnly
            ? undefined
            : { op: "habitkit", habits, replace, revision: previous?.revision },
          linkOnly ? "Folder linked. History unchanged." : "HabitKit updated",
          folder ? { handle: folder, onOpen, backupAt } : undefined,
        )
      }
    >
      <p>Choose a JSON backup from iCloud Drive → HabitKit.</p>
      <details className="moreDetails">
        <summary>How to back up</summary>
        <p>In HabitKit, open Settings → Backup &amp; Restore → Back up now.</p>
      </details>
      <ChooseFile
        label="HabitKit backup"
        accept=".json,application/json"
        onChoose={(file) =>
          read(async () => ({ habits: await readFile(file) }))
        }
      >
        Choose JSON file
      </ChooseFile>
      {pickFolder && (
        <>
          <button
            type="button"
            className="link"
            onClick={() => {
              setOnOpen(false);
              void read(async () => {
                const folder = await pickFolder({ mode: "read" });
                const { file, backupAt } = await newest(folder);
                return { habits: await readFile(file), folder, backupAt };
              });
            }}
          >
            <FolderOpen /> Link backup folder
          </button>
          <small>
            Link only the HabitKit folder. Refresh checks the latest backup.
          </small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {reading && <small>Reading backup…</small>}
      {habits && delta && (
        <div className="previewImport">
          <b>
            {habits.length} habits · {delta.entries.toLocaleString()} entries
          </b>
          <small>
            {latest && `Last entry ${prettyDate(latest, "long")}. `}
            {previous &&
              !linkOnly &&
              `${delta.newEntries} new, ${delta.changed} increased. `}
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
              .{data.habitkitSync && " This also disconnects iPhone sync."}
            </label>
          )}
        </div>
      )}
    </SetupForm>
  );
}
