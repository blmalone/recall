import { createHash, randomBytes } from "node:crypto";
import { transaction, ouraClient } from "./db";
import { Problem } from "./types";
import type { Member } from "./household";
import { seal, unseal } from "./vault";
import type { Client } from "./oura";

const digest = (s: string) =>
  createHash("sha256").update(s).digest("base64url");
export const invalidInvite = () =>
  new Problem(
    "Check your email address and invitation. You may need a new link.",
    403,
  );
const joined = () => new Problem("This account already has a passkey.", 409);

export async function invite(primary: string, account: Member, cancel = false) {
  if (primary === account.owner)
    throw new Problem("Only the site owner can invite.", 403);
  if (cancel) {
    return transaction(account.owner, async (sql) => {
      await sql`delete from health.member_access where passkey is null`;
      return { cancelled: true };
    });
  }
  // Copy just the registered application's client details, never a grant,
  // token, profile, or source revision. The invitee must authorize separately.
  const details = await ouraClient(primary).catch((error) => {
    if (error instanceof Problem && error.status === 400) return;
    throw error;
  });
  const app = details ? seal(account.owner, "oura-app", details.client) : null;
  const key = randomBytes(32).toString("base64url");
  return transaction(account.owner, async (sql) => {
    const [row] =
      await sql`insert into health.member_access(invite_hash, expires, oura_app)
      values (${digest(key)}, now()+interval '24 hours', ${app})
      on conflict(owner) do update set invite_hash=excluded.invite_hash,expires=excluded.expires,
      revision=gen_random_uuid(),oura_app=excluded.oura_app
      where health.member_access.passkey is null returning expires`;
    if (!row) throw joined();
    return {
      link: `${account.origin}/#join=${key}`,
      expires: row.expires.toISOString() as string,
    };
  });
}

export function sharedClient(owner: string) {
  return transaction(owner, async (sql) => {
    const [row] =
      await sql`select oura_app from health.member_access where passkey is not null`;
    return row?.oura_app
      ? unseal<Client>(owner, "oura-app", row.oura_app)
      : undefined;
  });
}
export function enrolledSession(owner: string, sessionId: string) {
  return transaction(owner, async (sql) => {
    const [row] =
      await sql`select session_id, passkey, oura_app is not null as configured from health.member_access where passkey is not null`;
    if (!row) return;
    const { google } = unseal<MemberKey>(owner, "passkey", row.passkey);
    if (row.session_id !== sessionId && google?.session !== sessionId) return;
    return { sharedOura: Boolean(row.configured), googleLinked: !!google };
  });
}
export type StoredKey = { id: string; publicKey: string; counter: number };
// A linked Google account gets a separate revocable session identifier.
// Both identifiers stay inside the existing encrypted member credential.
type MemberKey = StoredKey & {
  google?: { subject: string; session: string };
};
export function currentAccess(account: Member, inviteKey?: string) {
  return transaction(account.owner, async (sql) => {
    const [row] = await sql`select revision,passkey from health.member_access
      where passkey is not null or (expires>now() and invite_hash=${inviteKey ? digest(inviteKey) : null})`;
    if (!row || !!inviteKey === !!row.passkey) return;
    return {
      revision: row.revision as string,
      key: row.passkey
        ? unseal<MemberKey>(account.owner, "passkey", row.passkey)
        : undefined,
    };
  });
}

// Only a newer challenge can succeed, even with a synced passkey whose
// counter stays zero. The revision also makes concurrent attempts atomic.
export function finishAccess(
  account: Member,
  revision: string,
  key: MemberKey,
  registration: boolean,
  issued: number,
  zone?: string,
) {
  const saved = seal(account.owner, "passkey", key);
  return transaction(account.owner, async (sql) => {
    const [row] = await sql`update health.member_access set passkey=${saved},
      invite_hash=null,expires=null,revision=gen_random_uuid(), last_challenge=${issued}
      where revision=${revision} and last_challenge<${issued} and ${registration ? sql`passkey is null and expires > now()` : sql`passkey is not null`}
      returning session_id`;
    if (!row)
      throw new Problem("This request has expired. Please start again.", 409);
    // Establish the account's calendar once. Recovery and travel must
    // never change the dates of a person's previous entries.
    if (registration && zone)
      await sql`insert into health.preferences(zone) values(${zone}) on conflict(owner) do nothing`;
    return row.session_id as string;
  });
}
