import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Upload } from "lucide-react";
import { prettyDate } from "../lib/calendar";
import type { Dashboard, Ring } from "../lib/types";
import { message } from "./client";
import { Modal } from "./shared";
import type { Submit } from "./settings";

type Preview = { ring: Ring; skipped: number };
export function ArchiveImport({
  data,
  busy,
  close,
  submit,
}: {
  data: Dashboard;
  busy: boolean;
  close: () => void;
  submit: Submit;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | undefined>(undefined);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  const [clear, setClear] = useState(false);
  const source = data.sources.oura;
  const [revision] = useState(source?.revision);
  const dates = Object.keys(preview?.ring ?? {}).sort();
  const count = new Set(
    Object.values(preview?.ring ?? {}).flatMap((row) => Object.keys(row)),
  ).size;
  useEffect(() => () => worker.current?.terminate(), []);
  function select(file: File) {
    setError("");
    setPreview(undefined);
    setReading(true);
    const finish = () => {
      worker.current?.terminate();
      worker.current = undefined;
      setReading(false);
    };
    const fail = () => {
      finish();
      setError(
        "Couldn’t open this file. Download it to your device and try again.",
      );
    };
    try {
      const reader = new Worker(
        new URL("./archive-worker.ts", import.meta.url),
      );
      worker.current = reader;
      reader.onmessage = (event: MessageEvent<Preview | { error: string }>) => {
        finish();
        if ("error" in event.data) setError(event.data.error);
        else setPreview(event.data);
      };
      reader.onerror = fail;
      reader.postMessage({ file, zone: data.settings.zone });
    } catch {
      fail();
    }
  }
  async function save() {
    if (busy || reading || (!preview && !clear)) return;
    setError("");
    try {
      await submit(
        clear
          ? { op: "clearArchive", revision }
          : { op: "archive", ring: preview?.ring, revision },
        clear ? "Oura export removed" : "Oura history saved",
      );
    } catch (e) {
      setError(message(e));
    }
  }
  return (
    <Modal
      title={clear ? "Remove saved export?" : "Import Oura export"}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="setup">
        {clear ? (
          <p>
            Remove the history imported from files. Your original export
            {source?.connected ? " and Oura connection" : ""} will stay in
            place.
          </p>
        ) : (
          <>
            <p>
              Choose your personal Oura ZIP or a single CSV with its original
              filename. This device reads the file and prepares daily summaries.
            </p>
            <input
              type="file"
              hidden
              ref={fileRef}
              aria-label="Oura export file"
              accept=".zip,.csv,application/zip,text/csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) select(file);
              }}
            />
            <button
              type="button"
              className="upload"
              disabled={busy || reading}
              onClick={() => fileRef.current?.click()}
            >
              {reading ? (
                <>
                  <LoaderCircle className="spin" />
                  Reading on this device…
                </>
              ) : (
                <>
                  <Upload />
                  Choose ZIP or CSV
                </>
              )}
            </button>
            {preview ? (
              <div className="previewImport" role="status">
                <b>
                  {dates.length.toLocaleString()}{" "}
                  {dates.length === 1 ? "day" : "days"} · {count}{" "}
                  {count === 1 ? "metric" : "metrics"}
                </b>
                <small>
                  {prettyDate(dates[0], "long")}
                  {dates.length > 1
                    ? " – " + prettyDate(dates[dates.length - 1], "long")
                    : ""}
                </small>
                <small>
                  Matching days and metrics will be updated. Other readings are
                  kept.
                </small>
                {preview.skipped > 0 && (
                  <small>
                    {preview.skipped.toLocaleString()} unreadable rows skipped
                  </small>
                )}
              </div>
            ) : null}
            <small>
              Only daily numbers and dates are saved to your private database.
              Notes, tags, individual samples and the original file stay on this
              device.
            </small>
            {!!source?.archiveDays && !preview && !reading && (
              <button
                className="link"
                disabled={busy}
                type="button"
                onClick={() => setClear(true)}
              >
                Remove saved export
              </button>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {(clear || preview) && (
          <button
            type="button"
            disabled={busy}
            className={"button confirm" + (clear ? " destructive" : "")}
            onClick={save}
          >
            {busy ? "Saving…" : clear ? "Remove export" : "Save history"}
          </button>
        )}
      </div>
    </Modal>
  );
}
