import { useState } from "react";
import { ChevronDown, ChevronUp, GripVertical } from "lucide-react";
import { moveSection, type OverviewSection } from "../lib/overview-order";
import { message } from "./client";
import { Modal } from "./shared";

const labels: Record<OverviewSection, string> = {
  brief: "Today’s brief",
  mood: "Mood",
  focus: "Daily focus",
  scores: "Oura scores",
  pulse: "Heart rate",
  training: "Training",
  metrics: "Daily metrics",
  activities: "Oura activities",
  trend: "30-day trend",
};

type Drag = {
  pointer: number;
  start: number;
  height: number;
  from: number;
  to: number;
  offset: number;
};

export function ArrangeOverview({
  order,
  defaults,
  available,
  close,
  save,
}: {
  order: OverviewSection[];
  defaults: OverviewSection[];
  available: OverviewSection[];
  close: () => void;
  save: (order: OverviewSection[]) => Promise<void>;
}) {
  // A background refresh should never move rows under a finger.
  const [visible] = useState(available);
  const [draft, setDraft] = useState(order);
  const [drag, setDrag] = useState<Drag>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [announcement, announce] = useState("");
  const rows = draft.filter((id) => visible.includes(id));
  const changed = draft.some((id, i) => order[i] !== id);
  const reset = draft.some((id, i) => defaults[i] !== id);

  function move(from: number, to: number) {
    if (from === to) return;
    setDraft(moveSection(draft, rows[from], rows[to], rows));
    announce(`${labels[rows[from]]}, position ${to + 1} of ${rows.length}`);
    setError("");
  }
  async function submit() {
    setSaving(true);
    setError("");
    try {
      await save(draft);
      close();
    } catch (e) {
      setError(message(e));
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Arrange overview"
      close={() => {
        if (!saving) close();
      }}
    >
      <ol className="arrangeList" aria-label="Overview sections">
        {rows.map((id, i) => {
          const held = drag?.from === i;
          let shift = 0;
          if (drag) {
            if (held) shift = drag.offset;
            else if (i > drag.from && i <= drag.to) shift = -drag.height;
            else if (i < drag.from && i >= drag.to) shift = drag.height;
          }
          return (
            <li
              key={id}
              className={held ? "held" : undefined}
              style={{ transform: `translateY(${shift}px)` }}
            >
              <span
                className="arrangeGrip"
                aria-hidden="true"
                onPointerDown={(e) => {
                  const row = e.currentTarget.parentElement;
                  if (!row || drag || saving || e.button !== 0 || !e.isPrimary)
                    return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDrag({
                    pointer: e.pointerId,
                    start: e.clientY,
                    height: row.getBoundingClientRect().height,
                    from: i,
                    to: i,
                    offset: 0,
                  });
                }}
                onPointerMove={(e) => {
                  if (!drag || drag.pointer !== e.pointerId) return;
                  const { from, height, start } = drag;
                  const offset = Math.max(
                    -from * height,
                    Math.min(
                      e.clientY - start,
                      (rows.length - from - 1) * height,
                    ),
                  );
                  setDrag({
                    ...drag,
                    offset,
                    to: from + Math.round(offset / height),
                  });
                }}
                onPointerUp={(e) => {
                  if (drag?.pointer !== e.pointerId) return;
                  move(drag.from, drag.to);
                  setDrag(undefined);
                }}
                onLostPointerCapture={(e) => {
                  if (drag?.pointer === e.pointerId) setDrag(undefined);
                }}
              >
                <GripVertical />
              </span>
              <span className="arrangeLabel">{labels[id]}</span>
              <button
                type="button"
                className="icon"
                aria-label={`Move ${labels[id]} up`}
                onClick={() => move(i, i - 1)}
                disabled={saving || !!drag || i === 0}
              >
                <ChevronUp />
              </button>
              <button
                type="button"
                className="icon"
                aria-label={`Move ${labels[id]} down`}
                onClick={() => move(i, i + 1)}
                disabled={saving || !!drag || i === rows.length - 1}
              >
                <ChevronDown />
              </button>
            </li>
          );
        })}
      </ol>
      <span className="srOnly" aria-live="polite">
        {announcement}
      </span>
      {error && <p role="alert">{error}</p>}
      <div className="arrangeActions">
        <button
          className="link"
          type="button"
          disabled={saving || !!drag || !reset}
          onClick={() => {
            setDraft(defaults);
            setError("");
            announce("Default order restored");
          }}
        >
          Reset order
        </button>
        <button
          className="button"
          type="button"
          onClick={submit}
          disabled={saving || !!drag || !changed}
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </Modal>
  );
}
