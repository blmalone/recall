import { useState, type ReactNode } from "react";
import { Check, Copy, Download, LoaderCircle } from "lucide-react";
import type { Dashboard } from "../lib/types";
import { ago, api, message, type Controls } from "./client";
import { Modal } from "./shared";
import "./habitkit-sync.css";

function InstallShortcut({ code }: { code: string }) {
  const [copy, setCopy] = useState<"ready" | "copied" | "manual">("ready");
  async function copyCode() {
    // Safari requires clipboard access directly from the tap, after code creation.
    try {
      await navigator.clipboard.writeText(code);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  }
  return (
    <ol className="habitSyncSteps">
      <li>
        <button type="button" className="button subtle" onClick={copyCode}>
          {copy === "copied" ? <Check /> : <Copy />}
          <span aria-live="polite">
            {copy === "copied" ? "Copied" : "Copy code"}
          </span>
        </button>
        {copy === "manual" && (
          <>
            <small role="status">Tap the code and choose Copy.</small>
            <input
              type="text"
              aria-label="Private sync code"
              autoComplete="off"
              spellCheck={false}
              readOnly
              value={code}
              onFocus={(event) => event.currentTarget.select()}
              onClick={(event) => event.currentTarget.select()}
            />
          </>
        )}
        <small>Keep your code and shortcut private.</small>
      </li>
      <li>
        <a
          className="button"
          href="/api/habitkit/shortcut"
          download="Sync HabitKit.shortcut"
        >
          <Download /> Download shortcut
        </a>
        <p>
          Open it, choose <b>iCloud Drive → HabitKit</b> and paste your code.
        </p>
      </li>
      <li>
        <b>Run Sync HabitKit once</b>
        <p>
          Choose Always Allow if asked. Then set it to run when you close
          HabitKit.
        </p>
      </li>
    </ol>
  );
}

export function HabitKitSync({
  data,
  reload,
  close,
}: {
  data: Dashboard;
  reload: Controls["reload"];
  close: () => void;
}) {
  const linked = data.habitkitSync;
  const [code, setCode] = useState("");
  const [confirm, setConfirm] = useState<"replace" | "disconnect">();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const disconnect = confirm === "disconnect";
  async function save() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      if (disconnect) {
        await api({ op: "habitkitSync", enabled: false });
        close();
      } else {
        const result = await api<{ code: string }>({
          op: "habitkitSync",
          enabled: true,
        });
        setCode(result.code);
        setConfirm(undefined);
      }
      await reload();
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }
  function finish() {
    if (saving && !code) return;
    close();
    // A first sync may have arrived while the user was in Shortcuts.
    if (code) void reload();
  }

  let content: ReactNode;
  if (code && !saving && linked?.backup) {
    content = (
      <div className="setup">
        <p role="status">
          Backup received. {data.habits.length}{" "}
          {data.habits.length === 1 ? "habit" : "habits"} synced.
        </p>
        <p>
          In Shortcuts, create an automation for{" "}
          <b>App → HabitKit → Is Closed</b>. Choose <b>Run Immediately</b> and
          select <b>Sync HabitKit</b>.
        </p>
        <button type="button" className="button" onClick={finish}>
          Done
        </button>
      </div>
    );
  } else if (code) {
    content = <InstallShortcut code={code} />;
  } else if (linked && !confirm) {
    content = (
      <div className="setup">
        {linked.backup ? (
          <p>Last iPhone backup {ago(linked.backup)}.</p>
        ) : (
          <p>
            Waiting for your first backup. Run Sync HabitKit in Shortcuts and
            allow access.
          </p>
        )}
        {data.habitkitShortcut && (
          <button
            type="button"
            className="button subtle"
            onClick={() => setConfirm("replace")}
          >
            Replace code
          </button>
        )}
        <button
          type="button"
          className="link secondary danger"
          onClick={() => setConfirm("disconnect")}
        >
          Disconnect iPhone sync
        </button>
      </div>
    );
  } else {
    content = (
      <fieldset className="setup" disabled={saving}>
        {!disconnect && (
          <small className="habitSyncAccount">Sync to {data.email}</small>
        )}
        {disconnect ? (
          <p>Stop iPhone sync? Your saved history stays in Baseline.</p>
        ) : confirm === "replace" ? (
          <p>
            Your old code will stop working. Set up the shortcut again with the
            new code.
          </p>
        ) : (
          <p>
            In HabitKit, turn on iCloud backup under{" "}
            <b>Settings → Backup &amp; Restore</b>. It runs once a day when you
            open HabitKit.
          </p>
        )}
        {!disconnect && (
          <small>
            The shortcut sends your backup privately to Baseline. Notes and
            reminders are discarded before saving.
          </small>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          type="button"
          className={disconnect ? "button destructive" : "button"}
          onClick={save}
        >
          {saving && <LoaderCircle className="spin" />}
          {disconnect
            ? "Disconnect"
            : confirm
              ? "Create replacement code"
              : "Create sync code"}
        </button>
        {confirm && (
          <button
            className="link secondary"
            type="button"
            onClick={() => {
              setConfirm(undefined);
              setError("");
            }}
          >
            Cancel
          </button>
        )}
      </fieldset>
    );
  }
  return (
    <Modal title="HabitKit on iPhone" close={finish}>
      {content}
    </Modal>
  );
}
