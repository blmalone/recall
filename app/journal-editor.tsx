import { useState } from "react";
import { ChevronDown, Download, Trash2 } from "lucide-react";
import {
  frequencies,
  hasDaily,
  clarityLabels,
  impactLabels,
  moods,
  journalCsv,
  medication,
  patternKeys,
  patterns,
  questions,
  symptoms,
  type Journal,
  type JournalEntry,
} from "../lib/journal";
import { prettyDate } from "../lib/calendar";
import { Problem } from "../lib/types";
import { api, message } from "./client";
import { Modal } from "./shared";

type Editing =
  | { mode: "daily" | "screen"; day: string; row?: Journal[string] }
  | { mode: "data"; journal: Journal };
export type { Editing };

function Scale({
  title,
  labels,
  first,
  value,
  onChange,
}: {
  title: string;
  labels: string[];
  first: number;
  value?: number;
  onChange: (n?: number) => void;
}) {
  return (
    <fieldset className="journalScale">
      <legend>{title}</legend>
      <div>
        {labels.map((label, i) => {
          const n = i + first;
          return (
            <button
              type="button"
              key={label}
              aria-label={`${n} · ${label}`}
              aria-pressed={value === n}
              onClick={() => onChange(value === n ? undefined : n)}
            >
              {n}
            </button>
          );
        })}
      </div>
      <small>
        <span>{labels[0]}</span>
        <span>{labels.at(-1)}</span>
      </small>
    </fieldset>
  );
}

function Daily({
  entry,
  set,
}: {
  entry: JournalEntry;
  set: (next: JournalEntry) => void;
}) {
  const [details, setDetails] = useState(
    !!(
      entry.symptoms ||
      entry.impact != null ||
      entry.medication ||
      entry.note
    ),
  );
  return (
    <>
      {(["mood", "clarity"] as const).map((field) => {
        const value = entry[field];
        if (value == null) return null;
        const label = field === "mood" ? "Mood" : "Mental clarity";
        const choices = field === "mood" ? moods : clarityLabels;
        return (
          <div key={field} className="row moodEdit">
            <span>
              {label} · {choices[value - 1]}
            </span>
            <button
              type="button"
              className="link"
              onClick={() => set({ ...entry, [field]: undefined })}
            >
              Clear {field}
            </button>
          </div>
        );
      })}
      <fieldset>
        <legend>Did symptoms change?</legend>
        <div className="journalPatterns">
          {patternKeys.map((id) => {
            const { label, hint, color } = patterns[id];
            return (
              <button
                type="button"
                key={id}
                aria-pressed={entry.pattern === id}
                onClick={() =>
                  set({
                    ...entry,
                    pattern: entry.pattern === id ? undefined : id,
                  })
                }
              >
                <i style={{ background: color }} />
                {label}
                <small>{hint}</small>
              </button>
            );
          })}
        </div>
      </fieldset>
      <button
        type="button"
        className="journalDetails"
        aria-expanded={details}
        onClick={() => setDetails(!details)}
      >
        Impact, symptoms &amp; notes <ChevronDown />
      </button>
      {details && (
        <>
          <Scale
            title="How disruptive were symptoms?"
            labels={impactLabels}
            first={0}
            value={entry.impact}
            onChange={(impact) => set({ ...entry, impact })}
          />
          <fieldset>
            <legend>What did you notice?</legend>
            <div className="symptomChoices">
              {(Object.keys(symptoms) as (keyof typeof symptoms)[]).map(
                (id) => {
                  const selected = entry.symptoms ?? [];
                  return (
                    <button
                      type="button"
                      key={id}
                      aria-pressed={selected.includes(id)}
                      onClick={() => {
                        const next = selected.includes(id)
                          ? selected.filter((s) => s !== id)
                          : [...selected, id];
                        set({
                          ...entry,
                          symptoms: next.length ? next : undefined,
                        });
                      }}
                    >
                      {symptoms[id]}
                    </button>
                  );
                },
              )}
            </div>
          </fieldset>
          <label>
            Medication event
            <select
              value={entry.medication ?? ""}
              onChange={(e) =>
                set({
                  ...entry,
                  medication: (e.target.value ||
                    undefined) as JournalEntry["medication"],
                })
              }
            >
              <option value="">No marker</option>
              {Object.entries(medication).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Note
            <textarea
              autoComplete="off"
              rows={3}
              maxLength={280}
              value={entry.note ?? ""}
              placeholder="Anything that might help you look back?"
              onChange={(e) =>
                set({ ...entry, note: e.target.value || undefined })
              }
            />
          </label>
        </>
      )}
    </>
  );
}

function Screen({
  answers,
  set,
}: {
  answers: (number | undefined)[];
  set: (next: number[]) => void;
}) {
  return (
    <>
      <p>
        Thinking back over the last two weeks, how often did these bother you?
      </p>
      {questions.map((question, i) => (
        <fieldset key={question} className="screenItem">
          <legend>{question}</legend>
          {frequencies.map((label, n) => (
            <label key={label}>
              <input
                type="radio"
                name={`question${i}`}
                checked={answers[i] === n}
                onChange={() => {
                  const next = answers.slice();
                  next[i] = n;
                  set(next as number[]);
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
      ))}
    </>
  );
}

function DownloadJournal({ journal }: { journal: Journal }) {
  const [notes, setNotes] = useState(false);
  const dates = Object.keys(journal).sort();
  function download() {
    const content = journalCsv(
      journal,
      dates[0],
      dates[dates.length - 1],
      notes,
    );
    const url = URL.createObjectURL(
      new Blob([content], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "baseline-journal.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return (
    <>
      <p>
        {dates.length} {dates.length === 1 ? "day" : "days"} · Mood, clarity,
        symptoms, medication markers and PHQ-2 scores.
      </p>
      <label className="confirmBox">
        <input
          type="checkbox"
          checked={notes}
          onChange={(e) => setNotes(e.target.checked)}
        />{" "}
        Include my written notes
      </label>
      <small>Private health data. Store this file securely.</small>
      <button type="button" className="button" onClick={download}>
        <Download />
        Download CSV
      </button>
    </>
  );
}

export function JournalEditor({
  editing,
  close,
  reload,
}: {
  editing: Editing;
  close: () => void;
  reload: () => Promise<boolean>;
}) {
  const { mode } = editing;
  const row = editing.mode === "data" ? undefined : editing.row;
  const [draft, setDraft] = useState<JournalEntry>(row?.entry ?? {});
  const [answers, setAnswers] = useState<(number | undefined)[]>(
    row?.entry.phq ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const screen = mode === "screen",
    all = mode === "data";
  const valid = screen
    ? answers[0] != null && answers[1] != null
    : hasDaily({ ...draft, note: draft.note?.trim() || undefined }) ||
      !!row?.entry.mood ||
      !!row?.entry.clarity;
  const exists =
    all || (screen ? !!row?.entry.phq : !!row && hasDaily(row.entry));
  const what = all
    ? "all journal entries"
    : screen
      ? "this PHQ-2 check"
      : "this day’s check-in and details";
  async function save(remove = false) {
    if (busy || stale) return;
    setBusy(true);
    setError("");
    try {
      if (editing.mode === "data") {
        if (!remove) return;
        await api({
          op: "clearJournal",
          revisions: Object.values(editing.journal).map((v) => v.revision),
        });
      } else {
        // A daily log and a PHQ-2 on the same day are independently editable.
        let entry: JournalEntry = {
          ...draft,
          note: draft.note?.trim() || undefined,
        };
        if (screen)
          entry.phq = remove
            ? undefined
            : [Number(answers[0]), Number(answers[1])];
        else if (remove) entry = { phq: row?.entry.phq };
        await api({
          op: "journal",
          day: editing.day,
          revision: row?.revision,
          entry: hasDaily(entry) || entry.phq ? entry : null,
        });
      }
      setStale(true);
      if (await reload()) close();
      else setError("Saved. Reload the page to see the latest version.");
    } catch (e) {
      setError(message(e));
      if (e instanceof Problem && [401, 409].includes(e.status)) {
        setStale(true);
        await reload();
      }
    } finally {
      setBusy(false);
    }
  }
  const title = all
    ? "Journal data"
    : screen
      ? "Two-week check"
      : "Check-in details";
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) close();
      }}
      backdropClose={false}
    >
      <div className="journalForm">
        {editing.mode !== "data" && (
          <small className="journalDate">
            {prettyDate(editing.day, "full")}
            {!screen && " · All fields optional"}
          </small>
        )}
        {confirm ? (
          <>
            <p>
              Delete {what}? This can’t be undone.{" "}
              {all
                ? "Your other dashboard data will stay in place."
                : screen
                  ? "Any annotation on this date will stay."
                  : "Any PHQ-2 result on this date will stay."}
            </p>
            <button
              type="button"
              className="button destructive"
              disabled={busy || stale}
              onClick={() => void save(true)}
            >
              Yes, delete
            </button>
            <button
              type="button"
              className="button subtle"
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            {editing.mode === "data" ? (
              <DownloadJournal journal={editing.journal} />
            ) : screen ? (
              <Screen answers={answers} set={setAnswers} />
            ) : (
              <Daily entry={draft} set={setDraft} />
            )}
            {!all && (
              <button
                type="button"
                className="button"
                disabled={!valid || busy || stale}
                onClick={() => void save()}
              >
                {busy ? "Saving…" : screen ? "Save PHQ-2" : "Save details"}
              </button>
            )}
            {exists && (
              <button
                type="button"
                className="link journalRemove"
                disabled={busy || stale}
                onClick={() => setConfirm(true)}
              >
                <Trash2 />
                Delete {what}
              </button>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
