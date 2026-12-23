import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import { dayAt, shift, validDay } from "./calendar";
import { provider } from "./provider";
import { Problem, type Ring } from "./types";
import {
  collect,
  collectionNames,
  endpointFields,
  endpoints,
  scopeFor,
  type Endpoint,
} from "./ring";

export type Client = { clientId: string; clientSecret: string };
export type Grant = Client & {
  access: string;
  refresh: string;
  expires: number;
  scopes?: string[];
};
export type Pending = Client & {
  state: string;
  verifier: string;
  until: number;
  redirect: string;
  revision: string | null;
  extended?: boolean;
};
const standard = "daily stress";
const expanded = "heartrate workout session spo2 heart_health";
export function authorize(
  client: Client,
  origin: string,
  revision: string | null,
  extended = false,
) {
  const redirect = origin + "/api/oura/callback";
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirect,
    response_type: "code",
    scope: extended ? standard + " " + expanded : standard,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  const pending: Pending = {
    ...client,
    redirect,
    state,
    verifier,
    until: Date.now() + 600000,
    revision,
    extended,
  };
  return {
    pending,
    url: "https://cloud.ouraring.com/oauth/authorize?" + params,
  };
}

export class OuraConnectionError extends Problem {
  constructor(
    public reason: "format" | "permission",
    message: string,
  ) {
    super(message, 403);
  }
}
async function exchange(
  { clientId, clientSecret }: Client,
  params: Record<string, string>,
  requested: string[],
): Promise<Grant> {
  const response = await provider(
    "Oura",
    "https://api.ouraring.com/oauth/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        ...params,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    },
  );
  const parsed = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1),
      expires_in: z.coerce.number().positive(),
      scope: z.union([z.string(), z.array(z.string())]).nullish(),
    })
    .safeParse(response);
  if (!parsed.success)
    throw new OuraConnectionError(
      "format",
      "Oura returned an incomplete authorization. Reconnect to continue.",
    );
  // Some Oura clients return namespaced permissions. The code redirect
  // no longer reliably contains scope, so use only the token response.
  const raw = parsed.data.scope;
  const offered = (Array.isArray(raw) ? raw : [raw ?? ""])
    .flatMap((v) => v.split(/[\s,+]+/))
    .map((v) => v.replace(/^extapi:/, ""))
    .filter(Boolean);
  const scopes = offered.length
    ? requested.filter((v) => offered.includes(v))
    : requested;
  if (!scopes.includes("daily"))
    throw new OuraConnectionError(
      "permission",
      "Oura needs permission to read daily data. Reconnect and allow Daily.",
    );
  const {
    access_token: access,
    refresh_token: refresh,
    expires_in,
  } = parsed.data;
  return {
    clientId,
    clientSecret,
    access,
    refresh,
    scopes,
    expires: Date.now() + expires_in * 1000,
  };
}
export function finish(p: Pending, origin: string, q: URLSearchParams) {
  const code = q.get("code");
  if (
    !code ||
    q.get("state") !== p.state ||
    p.until < Date.now() ||
    p.redirect !== origin + "/api/oura/callback"
  )
    throw new Problem("Oura connection expired. Please try again.");
  return exchange(
    p,
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: p.redirect,
      code_verifier: p.verifier,
    },
    (p.extended ? standard + " " + expanded : standard).split(" "),
  );
}
export function renew(grant: Grant) {
  return exchange(
    grant,
    {
      grant_type: "refresh_token",
      refresh_token: grant.refresh,
    },
    grant.scopes ?? standard.split(" "),
  );
}

const page = z.object({
  data: z.array(z.looseObject({ day: z.string().refine(validDay) })),
  next_token: z.string().nullish(),
});
const pulsePage = z.object({
  data: z.array(
    z.object({ timestamp: z.string(), bpm: z.number(), source: z.string() }),
  ),
  next_token: z.string().nullish(),
});

async function* pages<T extends { next_token?: string | null }>(
  url: URL,
  token: string,
  schema: z.ZodType<T>,
  stop: AbortSignal,
) {
  const seen = new Set<string>();
  while (true) {
    const raw = await provider(
      "Oura",
      url,
      { headers: { Authorization: "Bearer " + token } },
      stop,
    );
    const result = schema.safeParse(raw);
    if (!result.success)
      throw new Problem(
        "Unexpected response from Oura. Please try again.",
        502,
      );
    yield result.data;
    const next = result.data.next_token;
    if (!next) return;
    if (seen.has(next))
      throw new Problem("Oura repeated a page. Try syncing again.", 502);
    seen.add(next);
    url.searchParams.set("next_token", next);
  }
}
const apiRoot = "https://api.ouraring.com/v2/usercollection/";
export async function history(
  token: string,
  start: string,
  today: string,
  scopes = standard.split(" "),
) {
  const values: Ring = {};
  const unavailable: string[] = [];
  const loaded: string[] = [];
  const controller = new AbortController();
  const stop = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(105000),
  ]);
  async function read(endpoint: Endpoint) {
    const url = new URL(apiRoot + endpoint);
    url.searchParams.set("start_date", start);
    url.searchParams.set("end_date", shift(today, 1));
    url.searchParams.set("fields", endpointFields(endpoint).join(","));
    // Commit a collection only when the final page has arrived.
    const result: Ring = {};
    const ids = new Set<string>();
    for await (const group of pages(url, token, page, stop)) {
      for (const row of group.data) {
        if (row.day < start || row.day > today) continue;
        if (typeof row.id === "string") {
          if (ids.has(row.id)) continue;
          ids.add(row.id);
        }
        collect(result, endpoint, row);
      }
    }
    for (const [day, row] of Object.entries(result))
      values[day] = { ...values[day], ...row };
    loaded.push(collectionNames[endpoint]);
  }
  try {
    const pending = endpoints.filter((e) => scopes.includes(scopeFor[e]));
    // Bound concurrent calls while allowing slow collections to load independently.
    async function worker() {
      while (pending.length) {
        const endpoint = pending.shift();
        if (!endpoint) return;
        try {
          await read(endpoint);
        } catch (e) {
          if (scopeFor[endpoint] === "daily" || !(e instanceof Problem))
            throw e;
          unavailable.push(collectionNames[endpoint]);
        }
      }
    }
    await Promise.all(Array.from({ length: 5 }, worker));
  } finally {
    controller.abort();
  }
  return {
    ring: values,
    stressAvailable: loaded.includes("Stress"),
    loaded: loaded.sort(),
    unavailable: unavailable.sort(),
  };
}

type Samples = {
  count: number;
  total: number;
  min: number;
  max: number;
  awake: number;
  awakeCount: number;
  training: number;
  trainingCount: number;
};
// Process the sample stream page by page on the server. Only daily summaries
// reach the browser. A partial stream never becomes a complete-looking day.
export async function heartRates(
  token: string,
  start: string,
  end: string,
  zone: string,
) {
  const cancel = new AbortController();
  const stop = AbortSignal.any([cancel.signal, AbortSignal.timeout(130000)]);
  const days: Record<string, Samples> = {};
  // Time-series requests have a shorter range than daily collections.
  // Fetch bounded UTC windows. The API may include both endpoints, so
  // accept the start instant and leave the end instant for the next page.
  const chunks: { start: string; end: string }[] = [];
  const endUTC = shift(end, 2);
  for (
    let cursor = shift(start, -1);
    cursor < endUTC;
    cursor = shift(cursor, 29)
  ) {
    const through = shift(cursor, 29);
    chunks.push({ start: cursor, end: through < endUTC ? through : endUTC });
  }
  async function run() {
    while (chunks.length) {
      const bounds = chunks.pop();
      if (!bounds) return;
      const url = new URL(apiRoot + "heartrate");
      const from = bounds.start + "T00:00:00+00:00",
        to = bounds.end + "T00:00:00+00:00";
      const first = Date.parse(from),
        last = Date.parse(to);
      url.searchParams.set("start_datetime", from);
      url.searchParams.set("end_datetime", to);
      for await (const page of pages(url, token, pulsePage, stop)) {
        for (const { bpm, source, timestamp } of page.data) {
          const time = Date.parse(timestamp);
          if (
            bpm <= 0 ||
            !Number.isFinite(time) ||
            time < first ||
            time >= last
          )
            continue;
          const day = dayAt(timestamp, zone);
          if (day < start || day > end) continue;
          days[day] ??= {
            count: 0,
            total: 0,
            min: bpm,
            max: bpm,
            awake: 0,
            awakeCount: 0,
            training: 0,
            trainingCount: 0,
          };
          const s = days[day];
          s.count++;
          s.total += bpm;
          s.min = Math.min(s.min, bpm);
          s.max = Math.max(s.max, bpm);
          if (source === "awake") {
            s.awake += bpm;
            s.awakeCount++;
          }
          if (source === "workout") {
            s.training += bpm;
            s.trainingCount++;
          }
        }
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(chunks.length, 3) }, run));
  } finally {
    cancel.abort();
  }
  const ring: Ring = {};
  for (const [date, s] of Object.entries(days)) {
    ring[date] = {
      dailyHeart: s.total / s.count,
      lowestHeart: s.min,
      peakHeart: s.max,
      ...(s.awakeCount ? { awakeHeart: s.awake / s.awakeCount } : {}),
      ...(s.trainingCount
        ? { workoutHeart: s.training / s.trainingCount }
        : {}),
    };
  }
  return ring;
}
