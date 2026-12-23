import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Problem } from "./types";
export function keyReady() {
  return /^[a-f0-9]{64}$/i.test(process.env.HEALTH_ENCRYPTION_KEY ?? "");
}
function key() {
  if (!keyReady())
    throw new Problem(
      "Add the server encryption key before connecting a service.",
      503,
    );
  return Buffer.from(process.env.HEALTH_ENCRYPTION_KEY as string, "hex");
}
// Authenticate the owner and purpose too, so encrypted credentials cannot be swapped.
export function seal(owner: string, purpose: string, value: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([owner, purpose])));
  const content = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), content]).toString(
    "base64url",
  );
}
export function unseal<T>(owner: string, purpose: string, input: string): T {
  const buf = Buffer.from(input, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
  decipher.setAAD(Buffer.from(JSON.stringify([owner, purpose])));
  decipher.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([
      decipher.update(buf.subarray(28)),
      decipher.final(),
    ]).toString("utf8"),
  );
}
