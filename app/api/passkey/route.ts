import { createHash, randomUUID } from "node:crypto";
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
  allowedEmail,
  isOwner,
  viewTag,
  cookie,
  cookieOptions,
  identity,
  sign,
  trustedOrigin,
} from "../../../lib/auth";
import { members, passkeyOrigin } from "../../../lib/household";
import {
  beginOwnerKey,
  storeOwnerKey,
  ownerCredential,
  removeOwnerKey,
} from "../../../lib/owner-passkey";
import {
  currentAccess,
  finishAccess,
  invalidInvite,
  type StoredKey,
} from "../../../lib/membership";
import { validZone } from "../../../lib/calendar";
import {
  googleChallenge,
  maxAge,
  passkeyCookie as name,
  setChallenge,
  type PasskeyState,
} from "../../../lib/passkey-state";
import { Problem } from "../../../lib/types";
import { readJSON } from "../../../lib/json";
import { keyReady, unseal } from "../../../lib/vault";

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
    userHandle: z
      .string()
      .nullish()
      .transform((v) => v ?? undefined),
  }),
});
const body = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("register"),
    email: z.string().trim().max(254),
    invite: z.string().regex(/^[\w-]{43}$/),
    zone: z.string().max(100).optional(),
  }),
  z.strictObject({ op: z.literal("status") }),
  z.strictObject({ op: z.literal("add") }),
  z.strictObject({ op: z.literal("remove"), id: z.uuid() }),
  z.strictObject({ op: z.literal("login") }),
  z.strictObject({ op: z.literal("linkGoogle") }),
  z.strictObject({ op: z.literal("unlinkGoogle") }),
  z.strictObject({ op: z.literal("finish"), response: z.unknown() }),
]);
const denied = () =>
  new Problem("This passkey couldn’t be verified. Please try again.", 403);

function challenge(
  origin: string,
  options: { challenge: string },
  extra: Pick<PasskeyState, "setup" | "registration"> = {},
) {
  return setChallenge(json(options), origin, {
    ...extra,
    challenge: options.challenge,
  });
}
function success(token?: string) {
  const response = json({ ok: true });
  response.cookies.set(name, "", { ...cookieOptions, maxAge: 0 });
  if (token)
    response.cookies.set(cookie, token, {
      ...cookieOptions,
      maxAge: 14 * 86400,
    });
  return response;
}
const registrationOptions = (
  rpID: string,
  email: string,
  userID?: Uint8Array<ArrayBuffer>,
) =>
  generateRegistrationOptions({
    rpName: "Baseline",
    rpID,
    userName: email,
    userID,
    attestationType: "none",
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });
type Expected = {
  expectedOrigin: string;
  expectedRPID: string;
  expectedChallenge: string;
  requireUserVerification: true;
};
async function register(
  expected: Expected,
  payload: unknown,
): Promise<StoredKey> {
  const result = await verifyRegistrationResponse({
    ...expected,
    response: registrationResponse.parse(payload),
  });
  if (!result.verified) throw denied();
  const c = result.registrationInfo.credential;
  return {
    id: c.id,
    publicKey: Buffer.from(c.publicKey).toString("base64url"),
    counter: c.counter,
  };
}
async function authenticate(
  expected: Expected,
  response: z.infer<typeof authenticationResponse>,
  saved?: StoredKey,
) {
  if (!saved || saved.id !== response.id) throw denied();
  const result = await verifyAuthenticationResponse({
    ...expected,
    response,
    credential: {
      id: saved.id,
      counter: saved.counter,
      publicKey: Buffer.from(saved.publicKey, "base64url"),
    },
  });
  if (!result.verified) throw denied();
  return { ...saved, counter: result.authenticationInfo.newCounter };
}

export async function POST(req: NextRequest) {
  const origin = trustedOrigin(req);
  if (
    !origin ||
    passkeyOrigin() !== origin ||
    !configured() ||
    !keyReady() ||
    !allowedEmail ||
    req.headers.get("origin") !== origin
  )
    return json({ error: "Sign-in unavailable." }, 403);
  const rpID = new URL(origin).hostname;
  try {
    const input = body.safeParse(await readJSON(req, 32768));
    if (!input.success) throw denied();
    const a = input.data;
    const user = await Effect.runPromise(identity(req));
    const state =
      a.op === "finish" || a.op === "linkGoogle"
        ? unseal<PasskeyState>(
            origin,
            "passkey-state",
            req.cookies.get(name)?.value ?? "",
          )
        : undefined;
    if (
      state &&
      (state.issued > Date.now() + 5000 ||
        Date.now() - state.issued > maxAge * 1000)
    )
      throw denied();
    const expected: Expected | undefined = state && {
      expectedOrigin: origin,
      expectedRPID: rpID,
      expectedChallenge: state.challenge,
      requireUserVerification: true,
    };

    // An owner enrolls only from their signed-in Settings. A pending
    // challenge is bound to that exact Google session, including at finish.
    if (
      a.op === "status" ||
      a.op === "add" ||
      a.op === "remove" ||
      state?.setup
    ) {
      if (
        !user ||
        user.member ||
        !("googleUntil" in user) ||
        req.headers.get("x-baseline-view") !== viewTag(user.owner)
      )
        throw denied();
      const recent = user.googleUntil > Date.now();
      if (a.op === "status") {
        const current = await ownerCredential(origin);
        if (current && current.subject !== user.owner) throw denied();
        return json({
          recent,
          key: current
            ? { id: current.id, createdAt: current.createdAt }
            : null,
        });
      }
      if (!recent)
        throw new Problem(
          "Confirm your Google account to manage this passkey.",
          428,
        );
      if (a.op === "remove") {
        await removeOwnerKey(origin, user.owner, a.id);
        return success();
      }
      const session = createHash("sha256")
        .update(req.cookies.get(cookie)?.value ?? "")
        .digest("base64url");
      if (a.op === "add") {
        const id = await beginOwnerKey(origin);
        // SimpleWebAuthn creates a random user ID for the owner's device.
        const options = await registrationOptions(rpID, user.email);
        return challenge(origin, options, {
          setup: { id, session, handle: options.user.id },
        });
      }
      if (
        !state?.setup ||
        !expected ||
        a.op !== "finish" ||
        state.setup.session !== session
      )
        throw denied();
      const key = await register(expected, a.response);
      await storeOwnerKey(
        origin,
        state.setup.id,
        { subject: user.owner, handle: state.setup.handle, key },
        state.issued,
      );
      return success();
    }

    if (a.op === "unlinkGoogle" || state?.google?.subject === null) {
      if (
        !user?.member ||
        !user.googleLinked ||
        req.headers.get("x-baseline-view") !== viewTag(user.owner)
      )
        throw denied();
      if (a.op === "unlinkGoogle") {
        const current = await currentAccess(user);
        if (!current?.key?.google) throw denied();
        const change = await googleChallenge(
          origin,
          user.owner,
          current.revision,
          current.key.id,
          null,
        );
        return setChallenge(json(change.google.options), origin, change);
      }
      if (state?.google?.owner !== user.owner) throw denied();
    } else if (user) {
      throw new Problem("Sign out before using another account.", 409);
    }
    if (a.op === "linkGoogle") {
      if (!state?.google?.subject) throw denied();
      return json(state.google.options);
    }
    // Sign-in options don't disclose the list of accounts or credential IDs.
    if (a.op === "login")
      return challenge(
        origin,
        await generateAuthenticationOptions({
          rpID,
          userVerification: "required",
        }),
      );
    const accounts = members();
    if (a.op === "register") {
      const member = accounts.find((m) => m.email === a.email.toLowerCase());
      if (!member) throw invalidInvite();
      const current = await currentAccess(member, a.invite);
      if (!current) throw invalidInvite();
      const options = await registrationOptions(
        rpID,
        member.email,
        new TextEncoder().encode(member.owner),
      );
      return challenge(origin, options, {
        registration: {
          owner: member.owner,
          revision: current.revision,
          zone: a.zone && validZone(a.zone) ? a.zone : undefined,
        },
      });
    }
    if (!state || !expected || a.op !== "finish") throw denied();
    if (state.registration) {
      const enrollment = state.registration;
      const member = accounts.find((m) => m.owner === enrollment.owner);
      if (!member) throw denied();
      const key = await register(expected, a.response);
      const memberSession = await finishAccess(
        member,
        enrollment.revision,
        key,
        true,
        state.issued,
        enrollment.zone,
      );
      return success(
        await Effect.runPromise(
          sign(member.email, member.owner, origin, { memberSession }),
        ),
      );
    }
    const response = authenticationResponse.parse(a.response);
    const handle = response.response.userHandle;
    // A credential selected by ID may omit its user handle. Only the
    // signed, account-specific challenge may supply the missing identity.
    const member = state.google
      ? accounts.find((m) => m.owner === state.google?.owner)
      : accounts.find(
          (m) => Buffer.from(m.owner).toString("base64url") === handle,
        );
    if (
      state.google &&
      (!member ||
        (handle && handle !== Buffer.from(member.owner).toString("base64url")))
    )
      throw denied();
    if (member) {
      const current = await currentAccess(member);
      if (!current?.key) throw denied();
      const key = await authenticate(expected, response, current.key);
      let google = current.key.google;
      if (state.google) {
        const { subject, revision } = state.google;
        if (revision !== current.revision || (subject === null) !== !!google)
          throw denied();
        google =
          subject === null ? undefined : { subject, session: randomUUID() };
      }
      const memberSession = await finishAccess(
        member,
        current.revision,
        { ...key, google },
        false,
        state.issued,
      );
      return success(
        await Effect.runPromise(
          sign(member.email, member.owner, origin, { memberSession }),
        ),
      );
    }

    if (!handle) throw denied();
    const saved = await ownerCredential(origin);
    if (
      !saved ||
      saved.handle !== handle ||
      !isOwner(allowedEmail, saved.subject)
    )
      throw denied();
    const key = await authenticate(expected, response, saved.key);
    await storeOwnerKey(
      origin,
      saved.id,
      { subject: saved.subject, handle, key },
      state.issued,
      saved.lastChallenge,
    );
    return success(
      await Effect.runPromise(
        sign(allowedEmail, saved.subject, origin, { ownerPasskey: saved.id }),
      ),
    );
  } catch (e) {
    const error = e instanceof Problem ? e : denied();
    return json({ error: error.message }, error.status);
  }
}
