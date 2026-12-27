import { transaction, unlinkHabitKit, writeHabits, type Tx } from "./db";
import { deliveryOwners } from "./notifications";
import { Problem, type Habit } from "./types";
import { keyReady, seal, unseal } from "./vault";

// The generic, Apple-signed file is specific to the deployment's HTTPS
// origin. A fork without its own shortcut must never link to another site.
export function habitKitShortcut() {
  const file = Buffer.from(process.env.HABITKIT_SHORTCUT ?? "", "base64");
  return file.toString("ascii", 0, 4) === "AEA1" ? file : undefined;
}

const purpose = "habitkit-upload/v1";
const denied = () => new Problem("Reconnect HabitKit in Settings.", 401);
type Grant = { id: string; enrollment?: string };
type Delivery = { owner: string; grant: Grant; stamp: Date };

async function enrollment(sql: Tx, owner: string): Promise<string | undefined> {
  if (!owner.startsWith("member:")) return;
  const [row] = await sql`select session_id from health.member_access
    where passkey is not null for share`;
  if (!row) throw denied();
  return row.session_id;
}

// Each code is returned just once. A new code immediately replaces the old
// one without changing imported data, the local folder link or sign-in.
export function setHabitKitSync(owner: string, enabled: boolean) {
  return transaction(owner, async (sql) => {
    if (!enabled) {
      await unlinkHabitKit(sql);
      return { ok: true };
    }
    if (!keyReady() || !deliveryOwners().includes(owner) || !habitKitShortcut())
      throw new Problem("iPhone sync isn’t available.", 503);
    const session = await enrollment(sql, owner);
    const [link] =
      await sql`insert into health.preferences(zone,habitkit_sync_id)
      values ('America/New_York',gen_random_uuid())
      on conflict(owner) do update set habitkit_sync_id=excluded.habitkit_sync_id,
      habitkit_backup=null returning habitkit_sync_id as id`;
    return { code: seal(owner, purpose, { id: link.id, enrollment: session }) };
  });
}

// Never trust an account ID from the upload, a browser session, or a URL.
export function habitKitDelivery(headers: Headers): Delivery {
  const code = /^Bearer ([\w-]{64,180})$/.exec(
    headers.get("authorization") ?? "",
  )?.[1];
  if (!code || !keyReady() || !process.env.HABITKIT_SHORTCUT) throw denied();
  for (const owner of deliveryOwners()) {
    let grant: Grant;
    try {
      grant = unseal<Grant>(owner, purpose, code);
    } catch {
      continue;
    }
    const timestamp = headers.get("x-baseline-backup") ?? "";
    if (!/^[1-9]\d{12}$/.test(timestamp) || +timestamp > Date.now() + 300_000)
      throw new Problem("Invalid backup time.");
    return { owner, grant, stamp: new Date(+timestamp) };
  }
  throw denied();
}

// The GET saves the phone from sending a file we've already seen. Re-check
// under lock when saving so two phones or a concurrent unlink cannot race.
export function receiveHabitKit(
  { owner, grant, stamp }: Delivery,
  habits?: Habit[],
) {
  return transaction(owner, async (sql) => {
    if ((await enrollment(sql, owner)) !== grant.enrollment) throw denied();
    const [link] = await sql`select habitkit_backup from health.preferences
      where habitkit_sync_id=${grant.id} for update`;
    if (!link) throw denied();
    if (link.habitkit_backup && stamp <= link.habitkit_backup) return "skip";
    if (!habits) return "upload";
    const changed = await writeHabits(sql, habits, "phone");
    await sql`update health.preferences set habitkit_backup=${stamp}`;
    return changed ? "saved" : "skip";
  });
}
