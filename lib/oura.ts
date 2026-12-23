import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import { shift, validDay } from "./calendar";
import { provider } from "./provider";
import { Problem, type Ring, type Daily } from "./types";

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

// Map only the scalar fields we display. Omit raw heart-rate series and device identifiers.
const endpoints = {
  daily_sleep: ["score"],
  daily_readiness: ["score", "temperature_deviation"],
  daily_activity: [
    "score",
    "steps",
    "active_calories",
    "total_calories",
    "medium_activity_time",
    "high_activity_time",
    "sedentary_time",
  ],
  daily_stress: ["stress_high", "recovery_high"],
  sleep: [
    "type",
    "total_sleep_duration",
    "average_hrv",
    "lowest_heart_rate",
    "average_heart_rate",
    "average_breath",
    "efficiency",
    "deep_sleep_duration",
    "rem_sleep_duration",
    "light_sleep_duration",
    "awake_time",
    "latency",
  ],
};
type Endpoint = keyof typeof endpoints;
const page = z.object({
  data: z.array(z.looseObject({ day: z.string().refine(validDay) })),
  next_token: z.string().nullish(),
});
type Row = z.infer<typeof page>["data"][number];
export function collect(ring: Ring, endpoint: Endpoint, r: Row) {
  const day: Daily = ring[r.day] ?? {};
  function put(key: keyof Daily, field: string, divisor = 1) {
    const value = r[field];
    if (value == null) return;
    if (typeof value !== "number" || !Number.isFinite(value))
      throw new Problem("Unexpected Oura measurement. Sync stopped.", 502);
    day[key] = value / divisor;
  }
  switch (endpoint) {
    case "daily_sleep":
      put("sleepScore", "score");
      break;
    case "daily_readiness":
      put("readiness", "score");
      put("temperature", "temperature_deviation");
      break;
    case "daily_activity":
      put("activity", "score");
      put("steps", "steps");
      put("activeCalories", "active_calories");
      put("totalCalories", "total_calories");
      put("sedentary", "sedentary_time", 60);
      if (
        typeof r.medium_activity_time === "number" &&
        typeof r.high_activity_time === "number"
      )
        day.activeMinutes =
          (r.medium_activity_time + r.high_activity_time) / 60;
      break;
    case "daily_stress":
      put("stress", "stress_high", 60);
      put("restored", "recovery_high", 60);
      break;
    case "sleep": {
      // One main sleep per Oura day. Never let a nap replace the overnight measurements.
      if (
        r.type !== "long_sleep" ||
        typeof r.total_sleep_duration !== "number" ||
        r.total_sleep_duration <= 0 ||
        r.total_sleep_duration / 60 <= (day.sleep ?? 0)
      )
        return;
      for (const k of [
        "sleep",
        "hrv",
        "rhr",
        "meanHeart",
        "respiration",
        "efficiency",
        "deep",
        "rem",
        "light",
        "awake",
        "latency",
      ] as const)
        delete day[k];
      put("sleep", "total_sleep_duration", 60);
      put("hrv", "average_hrv");
      put("rhr", "lowest_heart_rate");
      put("meanHeart", "average_heart_rate");
      put("respiration", "average_breath");
      put("efficiency", "efficiency");
      put("deep", "deep_sleep_duration", 60);
      put("rem", "rem_sleep_duration", 60);
      put("light", "light_sleep_duration", 60);
      put("awake", "awake_time", 60);
      put("latency", "latency", 60);
    }
  }
  if (Object.keys(day).length) ring[r.day] = day;
}

export async function history(token: string, start: string, today: string) {
  const values: Ring = {};
  let stressAvailable = true;
  const controller = new AbortController();
  const stop = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(100000),
  ]);
  async function read(endpoint: Endpoint) {
    const url = new URL(
      "https://api.ouraring.com/v2/usercollection/" + endpoint,
    );
    url.searchParams.set("start_date", start);
    url.searchParams.set("end_date", shift(today, 1));
    url.searchParams.set("fields", ["day", ...endpoints[endpoint]].join(","));
    const seen = new Set<string>();
    while (true) {
      const raw = await provider(
        "Oura",
        url,
        { headers: { Authorization: "Bearer " + token } },
        stop,
      );
      const result = page.safeParse(raw);
      if (!result.success)
        throw new Problem(
          "Unexpected response from Oura. No readings were changed.",
          502,
        );
      for (const row of result.data.data)
        if (row.day >= start && row.day <= today)
          collect(values, endpoint, row);
      const next = result.data.next_token;
      if (!next) return;
      if (seen.has(next))
        throw new Problem("Oura repeated a page. Try syncing again.", 502);
      seen.add(next);
      url.searchParams.set("next_token", next);
    }
  }
  try {
    await Promise.all(
      (Object.keys(endpoints) as Endpoint[]).map(async (endpoint) => {
        try {
          await read(endpoint);
        } catch (e) {
          // A user can grant access to Daily while declining Stress.
          if (
            endpoint !== "daily_stress" ||
            !(e instanceof Problem) ||
            e.status !== 403
          )
            throw e;
          stressAvailable = false;
          for (const [day, row] of Object.entries(values)) {
            delete row.stress;
            delete row.restored;
            if (!Object.keys(row).length) delete values[day];
          }
        }
      }),
    );
  } finally {
    controller.abort();
  }
  return { ring: values, stressAvailable };
}
