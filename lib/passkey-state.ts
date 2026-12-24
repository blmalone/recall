import { generateAuthenticationOptions } from "@simplewebauthn/server";
import type { NextResponse } from "next/server";
import { cookieOptions } from "./auth";
import { seal } from "./vault";

export const passkeyCookie = "__Host-passkey-state";
export const maxAge = 300;
export type PasskeyState = {
  challenge: string;
  issued: number;
  registration?: { owner: string; revision: string; zone?: string };
  setup?: { id: string; session: string; handle: string };
  google?: {
    owner: string;
    revision: string;
    subject: string | null; // null means unlink
    options: Awaited<ReturnType<typeof generateAuthenticationOptions>>;
  };
};

export function setChallenge(
  response: NextResponse,
  origin: string,
  state: Omit<PasskeyState, "issued">,
) {
  const value = seal(origin, "passkey-state", { ...state, issued: Date.now() });
  response.cookies.set(passkeyCookie, value, {
    ...cookieOptions,
    sameSite: "strict",
    maxAge,
  });
  return response;
}

// Only the existing passkey for this enrollment can approve a change.
// The Google subject never passes through a URL or client-side JavaScript.
export async function googleChallenge(
  origin: string,
  owner: string,
  revision: string,
  credentialId: string,
  subject: string | null,
) {
  const options = await generateAuthenticationOptions({
    rpID: new URL(origin).hostname,
    allowCredentials: [{ id: credentialId }],
    userVerification: "required",
  });
  return {
    challenge: options.challenge,
    google: { owner, revision, subject, options },
  };
}
