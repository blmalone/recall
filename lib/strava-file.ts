import Papa from "papaparse";
import { Unzip, UnzipInflate } from "fflate";
import { validDay } from "./calendar";
import { activitySummary, type StravaActivity } from "./strava-activity";
import { Problem } from "./types";

const maxBytes = 32 * 1024 * 1024;
const invalid = () =>
  new Problem("Choose Strava’s English activities.csv or the original ZIP.");
const tooLarge = () =>
  new Problem(
    "Choose an activities.csv with up to 15,000 activities and 32 MB.",
  );

// Strava exports dates in UTC. Avoid Date.parse on localized month names,
// which would interpret the timestamp in the browser's local time zone.
function timestamp(input: string) {
  const match =
    /^([a-z]+ \d{1,2}|\d{1,2} [a-z]+) (\d{4}) (\d{1,2}):(\d{2}):(\d{2})(?:\s*([ap]m))?$/i.exec(
      input
        .toLowerCase()
        .replace(/[,\s]+/g, " ")
        .trim(),
    );
  if (!match) {
    if (
      !/^\d{4}-\d{2}-\d{2}[ T]\d\d:\d\d:\d\d(?:\.\d+)?Z?$/.test(input) ||
      !validDay(input.slice(0, 10))
    )
      return;
    const utc = new Date(input.replace(" ", "T").replace(/Z?$/, "Z"));
    if (Number.isFinite(+utc)) return utc.toISOString();
    return;
  }
  const [a, b] = match[1].split(" ");
  const [m, d] = Number(a) ? [b, a] : [a, b];
  const n =
    "jan feb mar apr may jun jul aug sep oct nov dec"
      .split(" ")
      .indexOf(m.slice(0, 3)) + 1;
  const day = [match[2], String(n).padStart(2, "0"), d.padStart(2, "0")].join(
    "-",
  );
  let hour = Number(match[3]);
  if (!validDay(day) || +match[4] > 59 || +match[5] > 59 || hour > 23) return;
  if (match[6]) {
    if (hour < 1 || hour > 12) return;
    hour = (hour % 12) + (match[6] === "pm" ? 12 : 0);
  }
  return (
    day +
    "T" +
    String(hour).padStart(2, "0") +
    ":" +
    match[4] +
    ":" +
    match[5] +
    ".000Z"
  );
}

export function parseStravaCSV(text: string) {
  const rows = new Map<string, StravaActivity>();
  let header: string[] | undefined;
  let skipped = 0;
  Papa.parse<string[]>(text, {
    delimiter: ",",
    skipEmptyLines: "greedy",
    step({ data, errors }) {
      if (!header) {
        header = data.map((s) => s.trim().toLowerCase());
        if (
          ![
            "activity id",
            "activity date",
            "activity type",
            "elapsed time",
          ].every((h) => data.some((k) => k.trim().toLowerCase() === h))
        )
          throw invalid();
        return;
      }
      const fields = header;
      const get = (name: string) =>
        data[fields.lastIndexOf(name)]?.trim() ?? "";
      const number = (name: string) => {
        const value = get(name);
        return /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : undefined;
      };
      // The first Distance is in display units. Only a second, raw Distance
      // column is in metres. Never silently interpret miles as kilometres.
      const hasMeters =
        fields.lastIndexOf("distance") > fields.indexOf("distance");
      const parsed = activitySummary.safeParse({
        id: get("activity id"),
        start: timestamp(get("activity date")),
        sport: get("activity type"),
        elapsed: number("elapsed time"),
        moving: number("moving time"),
        meters: hasMeters ? number("distance") : undefined,
        climb: number("elevation gain"),
        bpm: number("average heart rate") || undefined,
      });
      if (errors.length || data.length !== fields.length || !parsed.success) {
        skipped++;
        return;
      }
      rows.set(parsed.data.id, parsed.data);
      if (rows.size > 15000) throw tooLarge();
    },
  });
  if (!rows.size) throw invalid();
  const items = [...rows.values()].sort((a, b) =>
    b.start.localeCompare(a.start),
  );
  if (new TextEncoder().encode(JSON.stringify(items)).byteLength > 3900000)
    throw tooLarge();
  return { items, skipped };
}

// Stream just activities.csv. GPS files, photos and other ZIP entries
// are neither decompressed nor sent to the server.
export async function readStravaExport(file: File) {
  if (!file.name.toLowerCase().endsWith(".zip")) {
    if (file.size > maxBytes) throw tooLarge();
    return parseStravaCSV(await file.text());
  }
  if (file.size > 1024 * 1024 * 1024) throw tooLarge();
  let found = false,
    done = false,
    size = 0,
    text = "",
    entries = 0;
  const zip = new Unzip((entry) => {
    if (++entries > 50000) throw tooLarge();
    if (entry.name.split(/[\\/]/).at(-1)?.toLowerCase() !== "activities.csv")
      return;
    if (found) throw invalid();
    found = true;
    if ((entry.originalSize ?? 0) > maxBytes) throw tooLarge();
    const decoder = new TextDecoder();
    entry.ondata = (err, chunk, final) => {
      if (err) throw invalid();
      size += chunk.length;
      if (size > maxBytes) throw tooLarge();
      text += decoder.decode(chunk, { stream: !final });
      if (final) done = true;
    };
    entry.start();
  });
  zip.register(UnzipInflate);
  const stream = file.stream().getReader();
  try {
    for (;;) {
      const chunk = await stream.read();
      if (chunk.done) break;
      for (let i = 0; i < chunk.value.length; i += 16384)
        zip.push(chunk.value.subarray(i, i + 16384));
    }
    zip.push(new Uint8Array(), true);
  } finally {
    await stream.cancel();
  }
  if (!done) throw invalid();
  return parseStravaCSV(text);
}
