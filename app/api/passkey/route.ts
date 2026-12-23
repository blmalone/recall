import { NextResponse, type NextRequest } from "next/server";
import { Effect } from "effect";
import { z } from "zod";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import {
  configured,
  cookie,
  cookieOptions,
  identity,
  sign,
  trustedOrigin,
} from "../../../lib/auth";
import { members, type Member } from "../../../lib/household";
import {
  currentAccess,
  finishAccess,
  invalidInvite,
  type StoredKey,
} from "../../../lib/membership";
import { validZone } from "../../../lib/calendar";
import { Problem } from "../../../lib/types";
import { readJSON } from "../../../lib/json";
import { seal, unseal } from "../../../lib/vault";

const name = "__Host-passkey-state";
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const credential = z.object({
  type: z.literal("public-key"),
  id: z.string().min(1),
  rawId: z.string().min(1),
  clientExtensionResults: z.object({}),
});
const registrationResponse = credential.extend({
  response: z.object({
    clientDataJSON: z.string(),
    attestationObject: z.string(),
  }),
});
const authenticationResponse = credential.extend({
  response: z.object({
    clientDataJSON: z.string(),
    authenticatorData: z.string(),
    signature: z.string(),
    userHandle: z.string(),
  }),
});
const body = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("register"),
    email: z.string().trim().max(254),
    invite: z.string().regex(/^[\w-]{43}$/),
    zone: z.string().max(100).optional(),
  }),
  z.strictObject({ op: z.literal("login") }),
  z.strictObject({ op: z.literal("finish"), response: z.unknown() }),
]);
type State = {
  challenge: string;
  registration?: { owner: string; revision: string; zone?: string };
  issued: number;
};
const denied = () =>
  new Problem("This passkey couldn’t be verified. Please try again.", 403);

export async function POST(req: NextRequest) {
  const origin = trustedOrigin(req);
  const accounts = members().filter((m) => m.origin === origin);
  if (
    !origin ||
    !accounts.length ||
    !configured() ||
    req.headers.get("origin") !== origin
  )
    return json({ error: "Sign-in unavailable." }, 403);
  const rpID = new URL(origin).hostname;
  try {
    if (await Effect.runPromise(identity(req)))
      throw new Problem("Sign out before using another account.", 409);
    const input = body.safeParse(await readJSON(req, 32768));
    if (!input.success) throw denied();
    const a = input.data;
    if (a.op !== "finish") {
      let registration: State["registration"];
      const member =
        a.op === "register"
          ? accounts.find((m) => m.email === a.email.toLowerCase())
          : undefined;
      if (a.op === "register") {
        if (!member) throw invalidInvite();
        const current = await currentAccess(member, a.invite);
        if (!current) throw invalidInvite();
        registration = {
          owner: member.owner,
          revision: current.revision,
          zone: a.zone && validZone(a.zone) ? a.zone : undefined,
        };
      }
      const options = member
        ? await generateRegistrationOptions({
            rpName: "Baseline",
            rpID,
            userName: member.email,
            userID: new TextEncoder().encode(member.owner),
            attestationType: "none",
            authenticatorSelection: {
              residentKey: "required",
              userVerification: "required",
            },
          })
        : await generateAuthenticationOptions({
            rpID,
            userVerification: "required",
          });
      // Login is discoverable. No account list, address, or credential ID
      // is sent to the browser before successful authentication.
      const state: State = {
        challenge: options.challenge,
        registration,
        issued: Date.now(),
      };
      const response = json(options);
      response.cookies.set(name, seal(origin, "passkey-state", state), {
        ...cookieOptions,
        sameSite: "strict",
        maxAge: 300,
      });
      return response;
    }

    const state = unseal<State>(
      origin,
      "passkey-state",
      req.cookies.get(name)?.value ?? "",
    );
    if (Date.now() - state.issued > 300000) throw denied();
    const expected = {
      expectedOrigin: origin,
      expectedRPID: rpID,
      expectedChallenge: state.challenge,
      requireUserVerification: true,
    };
    let key: StoredKey, revision: string;
    let member: Member | undefined;
    if (state.registration) {
      member = accounts.find((m) => m.owner === state.registration?.owner);
      if (!member) throw denied();
      revision = state.registration.revision;
      const result = await verifyRegistrationResponse({
        ...expected,
        response: registrationResponse.parse(a.response),
      });
      if (!result.verified) throw denied();
      const c = result.registrationInfo.credential;
      key = {
        id: c.id,
        publicKey: Buffer.from(c.publicKey).toString("base64url"),
        counter: c.counter,
      };
    } else {
      const response = authenticationResponse.parse(a.response);
      member = accounts.find(
        (m) =>
          Buffer.from(m.owner).toString("base64url") ===
          response.response.userHandle,
      );
      if (!member) throw denied();
      const current = await currentAccess(member);
      const saved = current?.key;
      if (!saved || saved.id !== response.id) throw denied();
      revision = current.revision;
      const result = await verifyAuthenticationResponse({
        ...expected,
        response,
        credential: {
          ...saved,
          publicKey: Buffer.from(saved.publicKey, "base64url"),
        },
      });
      if (!result.verified) throw denied();
      key = { ...saved, counter: result.authenticationInfo.newCounter };
    }
    const id = await finishAccess(
      member,
      revision,
      key,
      !!state.registration,
      state.issued,
      state.registration?.zone,
    );
    const token = await Effect.runPromise(
      sign(member.email, member.owner, origin, id),
    );
    const response = json({ ok: true });
    response.cookies.set(name, "", { ...cookieOptions, maxAge: 0 });
    response.cookies.set(cookie, token, {
      ...cookieOptions,
      maxAge: 14 * 86400,
    });
    return response;
  } catch (e) {
    const error = e instanceof Problem ? e : denied();
    return json({ error: error.message }, error.status);
  }
}
