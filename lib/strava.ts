import { randomBytes } from "node:crypto";
import { z } from "zod";
import { Problem } from "./types";
import { deliveryOwner } from "./notifications";
import {
  activitySummary,
  pageSize,
  type StravaActivity,
} from "./strava-activity";

const base = "https://www.strava.com";
const app = z.object({
  id: z.string().regex(/^\d{1,18}$/),
  secret: z.string().trim().min(8).max(512),
});
export function stravaClient() {
  return app.safeParse({
    id: process.env.STRAVA_CLIENT_ID?.trim(),
    secret: process.env.STRAVA_CLIENT_SECRET,
  }).data;
}
export function stravaReady() {
  return !!(
    stravaClient() &&
    deliveryOwner() &&
    /^[a-f0-9]{64}$/.test(process.env.STRAVA_WEBHOOK_TOKEN ?? "") &&
    /^[1-9]\d{0,14}$/.test(process.env.STRAVA_SUBSCRIPTION_ID ?? "")
  );
}
function client() {
  const credentials = stravaClient();
  if (!credentials)
    throw new Problem(
      "Automatic Strava sync isn't configured. Import a file instead.",
      503,
    );
  return credentials;
}

export type StravaPending = {
  state: string;
  origin: string;
  until: number;
  clientId: string;
  revision: string | null;
  includePrivate: boolean;
};
export function startStrava(
  origin: string,
  revision: string | null,
  includePrivate: boolean,
) {
  const { id } = client();
  const pending: StravaPending = {
    state: randomBytes(32).toString("base64url"),
    until: Date.now() + 600000,
    origin,
    clientId: id,
    revision,
    includePrivate,
  };
  const query = new URLSearchParams({
    client_id: id,
    redirect_uri: origin + "/api/strava/callback",
    response_type: "code",
    approval_prompt: "force",
    scope: includePrivate ? "activity:read,activity:read_all" : "activity:read",
    state: pending.state,
  });
  return { url: base + "/oauth/authorize?" + query, pending };
}

const grantResponse = z.object({
  access_token: z.string().min(1).max(2048),
  refresh_token: z.string().min(1).max(2048),
  expires_at: z.number().int().positive(),
  athlete: z.object({ id: z.number().int().positive() }).optional(),
  scope: z.string().optional(),
});
export type StravaGrant = {
  access: string;
  refresh: string;
  expires: number;
  athlete: number;
  clientId: string;
  includePrivate: boolean;
};
export class StravaRevoked extends Problem {
  constructor() {
    super("Strava access ended. Reconnect in Settings.", 403);
  }
}
const unavailable = () =>
  new Problem("Couldn’t reach Strava. Try again shortly.", 502);
async function call(path: string, init: RequestInit) {
  try {
    const res = await fetch(base + path, {
      ...init,
      cache: "no-store",
      redirect: "error",
      headers: { Accept: "application/json", ...init.headers },
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 429)
      throw new Problem("Strava is busy. Try again in 15 minutes.", 429);
    if (!res.ok) {
      if (res.status === 401 && path.startsWith("/api/"))
        throw new StravaRevoked();
      if (res.status === 400 && path === "/oauth/token") {
        const data = await res.json().catch(() => null);
        if (
          data?.error === "invalid_grant" ||
          data?.errors?.some?.(
            (e: { field: string }) => e?.field === "refresh_token",
          )
        )
          throw new StravaRevoked();
      }
      if (res.status < 500)
        throw new Problem(
          "Strava declined the request. Reconnect in Settings.",
          403,
        );
      throw unavailable();
    }
    if (path !== "/oauth/revoke") return (await res.json()) as unknown;
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw unavailable();
  }
}
async function tokens(fields: Record<string, string>) {
  const { id, secret } = client();
  const result = await call("/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: id,
      client_secret: secret,
      ...fields,
    }),
  });
  const parsed = grantResponse.safeParse(result);
  if (!parsed.success || parsed.data.expires_at * 1000 <= Date.now())
    throw unavailable();
  return parsed.data;
}

function activityScope(scope: string) {
  const scopes = new Set(scope.split(/[\s,]+/));
  if (!scopes.has("activity:read") && !scopes.has("activity:read_all"))
    throw new Problem("Allow activity access in Strava.", 403);
  return scopes.has("activity:read_all");
}
export async function finishStrava(
  pending: StravaPending,
  origin: string,
  query: URLSearchParams,
): Promise<StravaGrant> {
  if (
    pending.origin !== origin ||
    pending.clientId !== client().id ||
    pending.until <= Date.now() ||
    query.getAll("state").length !== 1 ||
    query.get("state") !== pending.state
  )
    throw new Problem("Strava request expired.", 409);
  if (query.has("error"))
    throw new Problem("Strava connection cancelled.", 400);
  const code = query.get("code");
  if (!code || code.length > 2048 || query.getAll("code").length !== 1)
    throw new Problem("Start again in Settings.", 409);
  const scope = query.get("scope");
  if (scope !== null) activityScope(scope);
  const token = await tokens({ grant_type: "authorization_code", code });
  const includePrivate = activityScope(token.scope ?? scope ?? "");
  if (!token.athlete) throw unavailable();
  return {
    clientId: pending.clientId,
    athlete: token.athlete.id,
    includePrivate: pending.includePrivate && includePrivate,
    access: token.access_token,
    refresh: token.refresh_token,
    expires: token.expires_at * 1000,
  };
}
export async function refreshStrava(grant: StravaGrant) {
  if (grant.clientId !== client().id)
    throw new Problem("The Strava app changed. Reconnect in Settings.", 403);
  if (grant.expires > Date.now() + 60000) return grant;
  const next = await tokens({
    grant_type: "refresh_token",
    refresh_token: grant.refresh,
  });
  if (next.athlete && next.athlete.id !== grant.athlete) throw unavailable();
  const includePrivate =
    next.scope === undefined
      ? grant.includePrivate
      : activityScope(next.scope) && grant.includePrivate;
  return {
    ...grant,
    access: next.access_token,
    refresh: next.refresh_token,
    expires: next.expires_at * 1000,
    includePrivate,
  };
}

export async function revokeStrava(grant: StravaGrant) {
  const { id, secret } = client();
  if (id !== grant.clientId) throw unavailable();
  await call("/oauth/revoke", {
    method: "POST",
    headers: {
      Authorization:
        "Basic " + Buffer.from(id + ":" + secret).toString("base64"),
    },
    body: new URLSearchParams({
      token: grant.refresh,
      token_type_hint: "refresh_token",
    }),
  });
}

const activity = z.object({
  id: z.number().int().positive(),
  athlete: z.object({ id: z.number().int().positive() }),
  start_date: z.string(),
  type: z.string().optional(),
  sport_type: z.string().optional(),
  elapsed_time: z.number(),
  moving_time: z.number().nullish(),
  distance: z.number().nullish(),
  total_elevation_gain: z.number().nullish(),
  average_heartrate: z.number().nullish(),
  visibility: z.string().nullish(),
  private: z.boolean().optional(),
});
export async function fetchStravaPage(
  grant: StravaGrant,
  page: number,
  before?: number,
) {
  const query = new URLSearchParams({
    page: String(page),
    per_page: String(pageSize),
  });
  if (before) query.set("before", String(before));
  const result = await call("/api/v3/athlete/activities?" + query, {
    headers: { Authorization: "Bearer " + grant.access },
  });
  const parsed = z.array(activity).max(pageSize).safeParse(result);
  if (!parsed.success) throw unavailable();
  const items: StravaActivity[] = [];
  for (const entry of parsed.data) {
    if (entry.athlete.id !== grant.athlete) throw unavailable();
    if (
      !grant.includePrivate &&
      (entry.visibility === "only_me" || entry.private)
    )
      continue;
    const item = activitySummary.safeParse({
      id: String(entry.id),
      start: entry.start_date,
      sport: entry.sport_type ?? entry.type,
      elapsed: entry.elapsed_time,
      moving: entry.moving_time ?? undefined,
      meters: entry.distance ?? undefined,
      climb: entry.total_elevation_gain ?? undefined,
      bpm: entry.average_heartrate || undefined,
    });
    if (!item.success) throw unavailable();
    items.push(item.data);
  }
  return { items, more: parsed.data.length === pageSize };
}
