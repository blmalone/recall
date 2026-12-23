// Runs in a browser worker. Only the numeric daily summaries escape it.
import { Unzip, UnzipInflate } from "fflate";
import Papa from "papaparse";
import { dayAt, validDay } from "./calendar";
import {
  collect,
  endpointFields,
  endpoints,
  mergeRing,
  type Endpoint,
} from "./ring";
import { pulseCollector } from "./pulse";
import { Problem, type Ring } from "./types";

const fileTypes = new Map<string, Endpoint | "heartrate">(
  endpoints.map((e) => [e.toLowerCase().replaceAll("_", ""), e]),
);
fileTypes.set("sleepmodel", "sleep");
fileTypes.set("heartrate", "heartrate");
function collection(name: string) {
  const filename = name.split(/[\\/]/).at(-1)?.toLowerCase();
  if (!filename?.endsWith(".csv") || filename.startsWith(".")) return;
  return fileTypes.get(filename.slice(0, -4).replace(/[-_ ]/g, ""));
}
const numeric = (raw: unknown) => {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (
    typeof raw !== "string" ||
    !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(raw.trim())
  )
    return;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
};
type Fields = Record<string, string>;
function nested(row: Fields, key: string) {
  const out: Record<string, number> = {};
  const raw = row[key]?.trim();
  if (raw?.startsWith("{")) {
    // Exports may represent the numeric contributors as single-quoted maps.
    try {
      const values = JSON.parse(
        raw.replaceAll("'", '"').replace(/:\s*None(?=\s*[,}])/g, ":null"),
      );
      for (const [field, value] of Object.entries(values)) {
        const n = numeric(value);
        if (n != null && /^[a-z_]+$/.test(field)) out[field] = n;
      }
    } catch {
      /* Some versions provide separate columns instead. */
    }
  }
  if (key === "spo2_percentage" && numeric(raw) != null)
    out.average = Number(raw);
  for (const [field, value] of Object.entries(row)) {
    if (!field.startsWith(key + "_")) continue;
    const n = numeric(value);
    if (n != null) out[field.slice(key.length + 1)] = n;
  }
  return out;
}

const mb = 1024 * 1024;
const tooLarge = () =>
  new Problem(
    "This export is too large. Choose individual Oura CSV files instead.",
  );
const unreadable = () =>
  new Problem(
    "Couldn’t read the export. Choose the original Oura ZIP or an unmodified CSV file.",
  );
export async function parseOuraFile(file: File, zone: string) {
  if (file.size > 256 * mb) throw tooLarge();
  const ring: Ring = {};
  const pulse = pulseCollector();
  const seen = new Set<string>();
  let skipped = 0;
  function csv(name: string, text: string) {
    const endpoint = collection(name);
    if (!endpoint || !text.trim()) return;
    const header = text.split(/\r?\n/, 1)[0];
    const fields = endpoint === "heartrate" ? [] : endpointFields(endpoint);
    const seenRows = new Set<string>();
    Papa.parse<Fields>(text, {
      header: true,
      skipEmptyLines: "greedy",
      delimiter: header.includes(";") ? ";" : ",",
      transformHeader: (key) => key.trim().toLowerCase().replace(/[ .]/g, "_"),
      step: ({ data, errors }) => {
        if (errors.length) throw unreadable();
        if (endpoint === "heartrate") {
          const raw = data.timestamp;
          const at = Date.parse(
            /[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + "Z",
          );
          const bpm = numeric(data.bpm);
          if (!Number.isFinite(at) || !bpm || bpm < 0) {
            skipped++;
            return;
          }
          pulse.record(dayAt(new Date(at), zone), at, bpm, data.source ?? "");
          return;
        }
        const day = data.day?.slice(0, 10);
        if (!day || !validDay(day)) {
          skipped++;
          return;
        }
        if (data.id) {
          if (seenRows.has(data.id)) return;
          seenRows.add(data.id);
        }
        const row: Record<string, unknown> & { day: string } = { day };
        for (const key of fields) {
          if (key === "id" || key === "day") continue;
          if (
            key === "type" ||
            key.startsWith("bedtime_") ||
            key.endsWith("_datetime")
          )
            row[key] = data[key];
          else if (key === "contributors" || key === "spo2_percentage")
            row[key] = nested(data, key);
          else row[key] = numeric(data[key]);
        }
        collect(ring, endpoint, row);
      },
    });
  }
  if (file.name.toLowerCase().endsWith(".zip")) {
    let total = 0,
      entries = 0,
      pending = 0;
    const zip = new Unzip((entry) => {
      if (++entries > 5000) throw tooLarge();
      const kind = collection(entry.name);
      if (!kind) return;
      if (seen.has(kind))
        throw new Problem(
          "Duplicate Oura files found. Choose one export at a time.",
        );
      seen.add(kind);
      if ((entry.originalSize ?? 0) > 128 * mb) throw tooLarge();
      let size = 0,
        text = "";
      const decoder = new TextDecoder();
      pending++;
      entry.ondata = (err, bytes, final) => {
        if (err) throw unreadable();
        size += bytes.byteLength;
        total += bytes.byteLength;
        if (size > 128 * mb || total > 256 * mb) throw tooLarge();
        text += decoder.decode(bytes, { stream: !final });
        if (final) {
          csv(entry.name, text);
          text = "";
          pending--;
        }
      };
      entry.start();
    });
    zip.register(UnzipInflate);
    // Bound the size of each inflate operation, including when a ZIP lies
    // about uncompressed length. Unknown entries are never decompressed.
    const reader = file.stream().getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (let i = 0; i < value.length; i += 16384)
          zip.push(value.subarray(i, i + 16384));
      }
      zip.push(new Uint8Array(), true);
    } finally {
      await reader.cancel();
    }
    if (pending) throw unreadable();
  } else {
    if (file.size > 128 * mb) throw tooLarge();
    if (collection(file.name)) csv(file.name, await file.text());
  }
  const readings = mergeRing(ring, pulse.finish().ring);
  if (!Object.keys(readings).length)
    throw new Problem(
      "No supported daily readings found. Choose the Oura export ZIP or keep the original CSV filename.",
    );
  if (JSON.stringify(readings).length > 3900000) throw tooLarge();
  return { ring: readings, skipped };
}
