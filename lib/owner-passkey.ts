import { createHash } from "node:crypto";
import { transaction } from "./db";
import type { StoredKey } from "./membership";
import { Problem } from "./types";
import { seal, unseal } from "./vault";

// One optional, synced passkey for the configured Google account. Its
// credential can be found before sign-in using the server allowlist alone.
// Never accept an email address or a Google subject from the browser.
export function ownerScope(origin: string) {
  const email = process.env.ALLOWED_EMAIL?.trim().toLowerCase();
  if (!email) throw new Problem("Google sign-in is not configured.", 503);
  return (
    "google:" +
    createHash("sha256")
      .update(JSON.stringify([origin, email]))
      .digest("base64url")
  );
}

type Credential = { subject: string; handle: string; key: StoredKey };
const conflict = () =>
  new Problem("Your passkey changed. Check Settings and try again.", 409);
function decode(scope: string, id: string, value: string) {
  return unseal<Credential>(scope, `owner-passkey/${id}`, value);
}
export function ownerCredential(origin: string) {
  const scope = ownerScope(origin);
  return transaction(scope, async (sql) => {
    const [row] =
      await sql`select enrollment,credential,last_challenge,created_at from health.owner_passkeys where credential is not null`;
    if (!row) return;
    const id = row.enrollment as string;
    return {
      id,
      createdAt: row.created_at.toISOString() as string,
      lastChallenge: Number(row.last_challenge),
      ...decode(scope, id, row.credential),
    };
  });
}

export function beginOwnerKey(origin: string) {
  return transaction(ownerScope(origin), async (sql) => {
    // Reuse an unclaimed slot on retry. Removing a key destroys the slot,
    // so even a replay of the original signed registration can't restore it.
    await sql`insert into health.owner_passkeys default values on conflict do nothing`;
    const [row] =
      await sql`select enrollment from health.owner_passkeys where credential is null`;
    if (!row) throw conflict();
    return row.enrollment as string;
  });
}

export function storeOwnerKey(
  origin: string,
  id: string,
  credential: Credential,
  issued: number,
  lastChallenge?: number,
) {
  const scope = ownerScope(origin);
  const ciphertext = seal(scope, `owner-passkey/${id}`, credential);
  return transaction(scope, async (sql) => {
    const [row] = await sql`update health.owner_passkeys set
      credential=${ciphertext}, created_at=coalesce(created_at,now()), last_challenge=${issued}
      where enrollment=${id} and last_challenge<${issued}
      and ${lastChallenge === undefined ? sql`credential is null` : sql`credential is not null and last_challenge=${lastChallenge}`}
      returning enrollment`;
    if (!row) throw conflict();
  });
}

export function removeOwnerKey(origin: string, subject: string, id: string) {
  const scope = ownerScope(origin);
  return transaction(scope, async (sql) => {
    const [row] =
      await sql`select credential from health.owner_passkeys where enrollment=${id} and credential is not null for update`;
    if (!row || decode(scope, id, row.credential).subject !== subject)
      throw conflict();
    await sql`delete from health.owner_passkeys where enrollment=${id}`;
  });
}
