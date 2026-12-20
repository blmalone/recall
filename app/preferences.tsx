import { ModelPicker } from "./model-picker";
import { useState } from "react";
import { Download, Trash2 } from "lucide-react";
import { request, type Props } from "./client";
export function Preferences({ data: d, run }: Props) {
  const [models, setModels] = useState({
    tutorModel: d.settings.tutorModel ?? "default",
    quizModel: d.settings.quizModel ?? "default",
    gradingModel: d.settings.gradingModel ?? "default",
  });
  const [msg, setMsg] = useState("");
  async function download() {
    try {
      const result = await request({ op: "export" }, d.revision);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(result, null, 2)], {
          type: "application/json",
        }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "recall.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      setMsg("Unable to export. Reload and retry.");
    }
  }
  return (
    <div className="narrow">
      <h1>Settings</h1>
      <form
        className="stack panel"
        onChange={() => setMsg("")}
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          if (
            await run({
              op: "settings",
              settings: {
                ...models,
                limit: Number(f.get("limit")),
                retention: Number(f.get("retention")),
                theme: f.get("theme") as typeof d.settings.theme,
                zone: String(f.get("zone")),
              },
            })
          )
            setMsg("Changes saved.");
        }}
      >
        <label>
          New questions per day
          <input
            name="limit"
            type="number"
            min={0}
            max={50}
            defaultValue={d.settings.limit}
            required
          />
        </label>
        <label>
          Desired retention (%)
          <input
            name="retention"
            type="number"
            min={75}
            max={97}
            defaultValue={d.settings.retention}
            required
          />
        </label>
        <small>
          Higher targets schedule more frequent reviews. Changes apply on your
          next rating.
        </small>
        <label>
          Time zone
          <select name="zone" defaultValue={d.settings.zone}>
            {[
              ...new Set([
                d.settings.zone,
                "UTC",
                ...Intl.supportedValuesOf("timeZone"),
              ]),
            ].map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </label>
        <label>
          Appearance
          <select name="theme" defaultValue={d.settings.theme}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        {d.ai && (
          <fieldset className="model-settings">
            <legend>AI models</legend>
            {(
              [
                ["tutorModel", "New chats"],
                ["quizModel", "Quizzes & imports"],
                ["gradingModel", "Written grading"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="row">
                <span>{label}</span>
                <ModelPicker
                  label={label}
                  server={d.defaultModel}
                  value={models[key]}
                  onChange={(value) => {
                    setModels({ ...models, [key]: value });
                    setMsg("");
                  }}
                />
              </div>
            ))}
            <small>
              Automatic chooses Mini or Astra based on the request. Existing
              chats keep their model. Higher reasoning can take longer and use
              more API credit.
            </small>
          </fieldset>
        )}
        <button type="submit" className="primary">
          Save settings
        </button>
        <span role="status">{msg}</span>
      </form>
      <section className="stack">
        <h2>Account & data</h2>
        <p>
          {d.email} {d.local ? "· Local development" : ""}
          <br />
          API generation {d.ai ? "enabled" : "off"} · JSON import available
        </p>
        {!d.local && (
          <form action="/auth/logout" method="post">
            <button type="submit">Sign out</button>
          </form>
        )}
        <div className="actions">
          <button type="button" onClick={download}>
            <Download />
            Export all data
          </button>
          <button
            type="button"
            className="danger"
            onClick={() => {
              if (
                prompt(
                  "Permanently erase all questions, sources, history and settings? Type DELETE to confirm.",
                ) === "DELETE"
              )
                run({ op: "clear" });
            }}
          >
            <Trash2 />
            Delete all data
          </button>
        </div>
      </section>
    </div>
  );
}
