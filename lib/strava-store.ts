import { createHmac } from "node:crypto";
import { transaction } from "./db";
import { Problem } from "./types";
import { seal, unseal } from "./vault";
import { deliveryOwners } from "./notifications";
import {
  pageSize,
  type ActivityPage,
  type StravaActivity,
} from "./strava-activity";
import {
  fetchStravaPage,
  refreshStrava,
  revokeStrava,
  StravaRevoked,
  type StravaGrant,
} from "./strava";

const changed = () =>
  new Problem("Your Strava connection changed. Refresh and try again.", 409);
const duplicate = () =>
  new Problem(
    "This Strava athlete is already connected. Check the account in Strava.",
    409,
  );
function binding(id: number) {
  const key = process.env.HEALTH_ENCRYPTION_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key))
    throw new Problem("Configure server encryption first.", 503);
  return createHmac("sha256", Buffer.from(key, "hex"))
    .update("baseline/strava/athlete/" + id)
    .digest("base64url");
}

export async function saveStrava(
  owner: string,
  revision: string | null,
  source: { grant: StravaGrant } | { items: StravaActivity[] },
) {
  const grant = "grant" in source ? source.grant : null;
  const vault = grant ? seal(owner, "strava", grant) : null;
  const snapshot =
    "items" in source
      ? {
          file: seal(
            owner,
            "strava/file",
            source.items
              .slice()
              .sort((a, b) => Date.parse(b.start) - Date.parse(a.start)),
          ),
        }
      : { binding: binding(source.grant.athlete) };
  try {
    await transaction(owner, async (sql) => {
      const [existing] =
        await sql`select revision,vault is not null as live,snapshot->>'binding' as binding from health.sources where provider='strava' for update`;
      if ((existing?.revision ?? null) !== revision) throw changed();
      if (existing?.live && (!grant || existing.binding !== snapshot.binding))
        throw changed();
      const payload = JSON.stringify(snapshot);
      const synced = grant ? null : new Date();
      if (existing) {
        await sql`update health.sources set vault=${vault}, snapshot=${payload}::text::jsonb,
          revision=gen_random_uuid(), synced_at=${synced} where provider='strava'`;
      } else {
        await sql`insert into health.sources(provider,vault,snapshot,synced_at)
          values('strava', ${vault}, ${payload}::text::jsonb, ${synced})`;
      }
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505")
      throw duplicate();
    throw e;
  }
}

// Write rotated tokens before making a separate activity request. A failed
// read must never roll back a valid refresh or resurrect a disconnected grant.
export async function stravaPage(
  owner: string,
  revision: string,
  page: number,
  before?: number,
): Promise<ActivityPage> {
  try {
    const source = await transaction(owner, async (sql) => {
      const [row] =
        await sql`select revision,vault,snapshot from health.sources where provider='strava' for update`;
      if (!row || row.revision !== revision) throw changed();
      if (!row.vault) {
        const records = unseal<StravaActivity[]>(
          owner,
          "strava/file",
          row.snapshot.file,
        );
        const items = before
          ? records.filter((a) => Date.parse(a.start) < before * 1000)
          : records;
        const end = page * pageSize;
        return {
          items: items.slice(end - pageSize, end),
          more: end < items.length,
        };
      }
      const previous = unseal<StravaGrant>(owner, "strava", row.vault);
      const grant = await refreshStrava(previous);
      if (grant !== previous)
        await sql`update health.sources set vault=${seal(owner, "strava", grant)} where provider='strava'`;
      return { grant };
    });
    const checked = new Date();
    if (!source.grant) return { ...source, checked: checked.toISOString() };
    const result = await fetchStravaPage(source.grant, page, before);
    await transaction(owner, async (sql) => {
      const [row] =
        await sql`update health.sources set synced_at=greatest(synced_at,${checked})
        where provider='strava' and revision=${revision} returning revision`;
      if (!row) throw changed();
    });
    return { ...result, checked: checked.toISOString() };
  } catch (e) {
    if (e instanceof StravaRevoked) {
      await transaction(owner, async (sql) => {
        await sql`delete from health.sources where provider='strava' and revision=${revision} and vault is not null`;
      });
    }
    throw e;
  }
}

export function disconnectStrava(owner: string, revision: string) {
  return transaction(owner, async (sql) => {
    const [row] =
      await sql`delete from health.sources where provider='strava' and revision=${revision} returning vault`;
    if (!row) throw changed();
    // Local deletion must still succeed during a provider outage.
    if (row.vault) {
      try {
        await revokeStrava(unseal<StravaGrant>(owner, "strava", row.vault));
      } catch {
        return { revoked: false };
      }
    }
    return { revoked: true };
  });
}

// Strava POST events are unsigned. Use the athlete as a lookup hint only.
// Never import data or remove a connection based on a notification alone.
export async function notifyStrava(athlete: number, checkRevocation: boolean) {
  const key = binding(athlete);
  for (const owner of deliveryOwners()) {
    const [row] = await transaction(
      owner,
      async (sql) => sql`
      update health.sources set notified_at=clock_timestamp()
      where provider='strava' and vault is not null and snapshot->>'binding'=${key}
        and (notified_at is null or notified_at<clock_timestamp()-interval '5 seconds' or ${checkRevocation})
      returning revision`,
    );
    if (!row) continue;
    if (checkRevocation) {
      // A failed grant or 401 removes this exact revision. Matching the
      // active grant protects a fresh connection from a late notification.
      try {
        await stravaPage(owner, row.revision, 1);
      } catch {
        /* Retry on open. */
      }
    }
    return;
  }
}
