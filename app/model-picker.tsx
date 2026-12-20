import { useRef } from "react";
import { Check, ChevronDown } from "lucide-react";
import { labels, type ModelChoice } from "../lib/models";

const descriptions = {
  "gpt-5.4-mini": "Fast replies and everyday questions",
  "gpt-6.2-sol": "Balanced for longer discussions",
  "gpt-6.3-astra": "Deeper reasoning for complex ideas",
  "astra-high": "More thinking time · Highest cost",
  auto: "Mini for quick questions, Astra for depth",
  default: "Use this server’s configured model",
};

export function ModelPicker({
  value,
  onChange,
  disabled,
  server = "gpt-5.4-mini",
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
  const known = Object.keys(descriptions).find((k) => k === server) as
    ModelChoice | undefined;
  const active = value === "default" && known ? known : value;
  const options: ModelChoice[] = [
    "auto",
    "gpt-6.3-astra",
    "astra-high",
    "gpt-6.2-sol",
    "gpt-5.4-mini",
  ];
  if (!known) options.push("default");
  const name = (key: ModelChoice) => (key === "default" ? server : labels[key]);
  function open() {
    const panel = dialog.current;
    const anchor = button.current?.getBoundingClientRect();
    if (!panel || !anchor) return;
    panel.showModal();
    const size = panel.getBoundingClientRect();
    const left = Math.max(
      12,
      Math.min(anchor.right - size.width, window.innerWidth - size.width - 12),
    );
    const top =
      anchor.top > size.height + 18
        ? anchor.top - size.height - 8
        : Math.min(window.innerHeight - size.height - 12, anchor.bottom + 8);
    panel.style.setProperty("--menu-x", left + "px");
    panel.style.setProperty("--menu-y", Math.max(12, top) + "px");
    panel
      .querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
  }
  return (
    <>
      <button
        className="model-trigger"
        ref={button}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-label={label + ", " + name(active)}
        onClick={open}
      >
        {name(active)}
        <ChevronDown />
      </button>
      <dialog
        className="models"
        ref={dialog}
        aria-label={label}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <fieldset
          aria-label={label}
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
          <small>{label}</small>
          {options.map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={active === key}
              onClick={() => {
                onChange(key);
                dialog.current?.close();
              }}
            >
              <span>
                {name(key)}
                <small>{descriptions[key]}</small>
              </span>
              {active === key && <Check />}
            </button>
          ))}
          <small>Uses API credit. Astra costs more per reply.</small>
        </fieldset>
      </dialog>
    </>
  );
}
