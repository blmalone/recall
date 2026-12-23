import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { Problem } from "./types";
import type { Grant } from "./oura";
import { members } from "./household";
import { endpoints, scopeFor } from "./ring";

export function deliveryOwner() {
  return process.env.HEALTH_WEBHOOK_OWNER || process.env.GOOGLE_SUB;
}
export function deliveryOwners() {
  const primary = deliveryOwner();
  return primary ? [primary, ...members().map((member) => member.owner)] : [];
}
function equal(a: string, b: string) {
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
// Separate delivery-only credentials from the provider's API credentials.
// Rotating the personal key or removing the source also invalidates delivery.
export function hevyAuthorization(owner: string, vault: string) {
  return (
    "Bearer " +
    createHmac("sha256", vault)
      .update("baseline/hevy/v1/" + owner)
      .digest("base64url")
  );
}
export function validHevyDelivery(
  owner: string,
  vault: string,
  header: string | null,
) {
  return !!header && equal(hevyAuthorization(owner, vault), header);
}
function challengeSecret(client: string, owner: string) {
  return createHmac("sha256", client)
    .update("baseline/oura/v1/" + owner)
    .digest("hex");
}
export function challenge(
  client: string,
  owner: string,
  query: URLSearchParams,
) {
  const proof = query.get("verification_token");
  const value = query.get("challenge");
  return proof &&
    value &&
    value.length <= 2048 &&
    equal(proof, challengeSecret(client, owner))
    ? value
    : null;
}
export function validOuraDelivery(
  secret: string,
  headers: Headers,
  raw: string,
  now = Date.now(),
) {
  const timestamp = headers.get("x-oura-timestamp");
  const signature = headers.get("x-oura-signature");
  if (!timestamp || !signature || !/^([0-9a-f]{64})$/i.test(signature))
    return false;
  const time = /^\d{10}$/.test(timestamp)
    ? Number(timestamp) * 1000
    : /^\d{13}$/.test(timestamp)
      ? Number(timestamp)
      : Date.parse(timestamp);
  if (!Number.isFinite(time) || Math.abs(now - time) > 5 * 60 * 1000)
    return false;
  const digest = createHmac("sha256", secret)
    .update(timestamp)
    .update(raw)
    .digest("hex");
  return equal(digest, signature.toLowerCase());
}

const supported = endpoints.map((e) => e.toLowerCase());
const operations = ["create", "update", "delete"] as const;
export const ouraDelivery = z.object({
  user_id: z.string().min(1).max(200).optional(),
  data_type: z.enum(supported),
  event_type: z.enum(operations),
});
export const hevyDelivery = z.object({ workoutId: z.uuid() });
const subscription = z.object({
  id: z.uuid(),
  callback_url: z.string(),
  data_type: z.string(),
  event_type: z.string(),
  expiration_time: z.string().refine((v) => Number.isFinite(Date.parse(v))),
});
const base = "https://api.ouraring.com/v2/webhook/subscription";
export async function registerOura(
  owner: string,
  grant: Grant,
  origin: string,
) {
  const callback = origin + "/api/hooks/oura";
  const headers = {
    "x-client-id": grant.clientId,
    "x-client-secret": grant.clientSecret,
    "User-Agent": "Baseline/1.0",
    "Content-Type": "application/json",
  };
  const stop = AbortSignal.timeout(110000);
  async function call(path: string, method: string, body?: unknown) {
    try {
      const r = await fetch(base + path, {
        method,
        headers,
        redirect: "error",
        cache: "no-store",
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.any([stop, AbortSignal.timeout(18000)]),
      });
      if (r.ok) return await r.json();
    } catch {
      /* No response body or identifier is safe to log. */
    }
    throw new Problem(
      "Oura couldn’t enable notifications. Refresh still works. Try again shortly.",
      502,
    );
  }
  const all = z.array(subscription).safeParse(await call("", "GET"));
  if (!all.success)
    throw new Problem(
      "Oura’s subscription list is unavailable. Try again.",
      502,
    );
  const subscriptions = all.data.filter((s) => s.callback_url === callback);
  const wanted = endpoints
    .filter((e) => (grant.scopes ?? ["daily", "stress"]).includes(scopeFor[e]))
    .flatMap((e) =>
      operations.map((operation) => ({
        data_type: e.toLowerCase(),
        event_type: operation,
      })),
    );
  const until: number[] = [];
  const missed = new Set<string>();
  async function worker() {
    while (wanted.length) {
      const entry = wanted.shift();
      if (!entry) return;
      const current = subscriptions.find(
        (s) =>
          s.data_type === entry.data_type && s.event_type === entry.event_type,
      );
      try {
        const subscriptionData = current
          ? Date.parse(current.expiration_time) > Date.now() + 7 * 86400000
            ? current
            : await call("/renew/" + current.id, "PUT")
          : await call("", "POST", {
              ...entry,
              callback_url: callback,
              verification_token: challengeSecret(grant.clientSecret, owner),
            });
        const parsed = subscription.safeParse(subscriptionData);
        if (
          !parsed.success ||
          parsed.data.callback_url !== callback ||
          parsed.data.data_type !== entry.data_type ||
          parsed.data.event_type !== entry.event_type
        )
          throw new Error();
        until.push(Date.parse(parsed.data.expiration_time));
      } catch {
        missed.add(entry.data_type);
      }
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker));
  if (!until.length)
    throw new Problem(
      "Oura couldn’t verify the notification address. Check the deployment and retry.",
      502,
    );
  return {
    until: new Date(Math.min(...until)),
    count: until.length,
    missed: [...missed],
  };
}
