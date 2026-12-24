import { createHash } from "node:crypto";
import { z } from "zod";

export type Member = { email: string; owner: string; origin: string };

// Use a single canonical WebAuthn origin even on deployments with aliases.
export function passkeyOrigin() {
  const origin = process.env.MEMBER_ORIGIN || process.env.APP_URL;
  if (
    !origin?.startsWith("https://") ||
    !URL.canParse(origin) ||
    new URL(origin).origin !== origin ||
    ![process.env.APP_URL, process.env.ALTERNATE_APP_URL].includes(origin)
  )
    return undefined;
  return origin;
}

// The public login page never receives the allowlist. Reordering it doesn't
// change any account, and removing an address also invalidates its sessions.
export function members(): Member[] {
  const origin = passkeyOrigin();
  if (!origin) return [];
  const emails = new Set(
    (process.env.MEMBER_EMAILS ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase()),
  );
  emails.delete(process.env.ALLOWED_EMAIL?.trim().toLowerCase() ?? "");
  return [...emails]
    .filter((email) => z.email().safeParse(email).success)
    .map((email) => ({
      origin,
      email,
      owner: `member:${createHash("sha256").update(email).digest("base64url")}`,
    }));
}
