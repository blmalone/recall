import { useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronRight, Zap } from "lucide-react";
import {
  defaultModel,
  models,
  modelDetails,
  type ModelChoice,
} from "../lib/models";

const levels = {
  none: "Instant",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

export function ModelPicker({
  value,
  onChange,
  disabled,
  server = defaultModel,
  label = "Tutor model",
}: {
  value: ModelChoice;
  onChange: (value: ModelChoice) => void;
  disabled?: boolean;
  server?: string;
  label?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [expand, setExpand] = useState(false);
  const active = modelDetails(value === "default" ? server : value);
  const name = active?.name ?? (value === "auto" ? "Automatic" : server);
  const effort = active && levels[active.effort ?? "none"];
  const expanded = expand || !active;

  useLayoutEffect(() => {
    const panel = dialog.current;
    const trigger = button.current;
    if (!panel || !trigger || !open) return;
    if (!panel.open) panel.showModal();
    function position() {
      if (!panel || !trigger) return;
      const anchor = trigger.getBoundingClientRect();
      const size = panel.getBoundingClientRect();
      const left = Math.min(
        anchor.right - size.width,
        window.innerWidth - size.width - 12,
      );
      const above = anchor.top - size.height - 8;
      const top =
        above >= 12
          ? above
          : Math.min(anchor.bottom + 8, window.innerHeight - size.height - 12);
      panel.style.left = Math.max(12, left) + "px";
      panel.style.top = Math.max(12, top) + "px";
    }
    position();
    window.addEventListener("resize", position);
    panel
      .querySelector<HTMLElement>(expanded ? '[aria-pressed="true"]' : "input")
      ?.focus({ preventScroll: true });
    return () => window.removeEventListener("resize", position);
  }, [open, expanded]);

  function choose(choice: ModelChoice) {
    // Switching back to the configured model restores its default effort.
    const restore =
      choice !== active?.id && modelDetails(server)?.id === choice;
    onChange(restore ? "default" : choice);
    setExpand(false);
    if (choice === "auto" || choice === "default") dialog.current?.close();
  }
  const progress =
    active && (100 * active.index) / (active.steps.length - 1) + "%";
  const title = (
    <span>
      {name}
      {effort && <span className="effort-label"> {effort}</span>}
    </span>
  );
  return (
    <>
      <button
        className="model-trigger"
        ref={button}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={[label, name, effort].filter(Boolean).join(", ")}
        onClick={() => setOpen(true)}
      >
        {title}
      </button>
      <dialog
        ref={dialog}
        className="models"
        aria-label={label}
        onClose={() => {
          setOpen(false);
          setExpand(false);
        }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <div className="model-panel">
          {expanded && (
            <fieldset
              aria-label="Model"
              onKeyDown={(e) => {
                const delta = ["ArrowUp", "ArrowLeft"].includes(e.key)
                  ? -1
                  : ["ArrowDown", "ArrowRight"].includes(e.key)
                    ? 1
                    : 0;
                if (!delta) return;
                e.preventDefault();
                const items = Array.from(
                  e.currentTarget.querySelectorAll("button"),
                );
                items[
                  (items.indexOf(e.target as HTMLButtonElement) +
                    delta +
                    items.length) %
                    items.length
                ]?.focus();
              }}
            >
              {[
                {
                  id: "auto" as const,
                  name: "Automatic",
                  description: "Mini or Astra by question",
                },
                ...models,
                ...(!modelDetails(server)
                  ? [
                      {
                        id: "default" as const,
                        name: server,
                        description: "Server default",
                      },
                    ]
                  : []),
              ].map((m) => {
                const selected = active ? active.id === m.id : value === m.id;
                return (
                  <button
                    type="button"
                    key={m.id}
                    aria-pressed={selected}
                    onClick={() => choose(selected ? value : m.id)}
                  >
                    <span>
                      {m.name}
                      <small>{m.description}</small>
                    </span>
                    {selected && <Check />}
                  </button>
                );
              })}
              <small>More thinking can take longer and cost more.</small>
            </fieldset>
          )}
          {active && (
            <>
              <button
                type="button"
                className="model-row"
                aria-label={"Change model, " + active.name}
                aria-expanded={expanded}
                onClick={() => setExpand(!expand)}
              >
                <Zap aria-hidden="true" />
                {title}
                <ChevronRight aria-hidden="true" />
              </button>
              <div className="effort-track">
                <div aria-hidden="true" className="effort-rail">
                  <div className="effort-marks">
                    <div
                      className="effort-fill"
                      style={{ width: "calc(" + progress + " + 14px)" }}
                    />
                    {active.steps.map(([id], i) => (
                      <i
                        className={i < active.index ? "filled" : ""}
                        key={id}
                      />
                    ))}
                    <span style={{ left: progress }} />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={active.steps.length - 1}
                  step={1}
                  value={active.index}
                  aria-label="Thinking effort"
                  aria-valuetext={effort}
                  onChange={(e) =>
                    onChange(active.steps[e.target.valueAsNumber][0])
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      dialog.current?.close();
                    }
                  }}
                />
              </div>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
