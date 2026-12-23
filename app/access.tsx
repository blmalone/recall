import { useState, type FormEvent } from "react";
import {
  Check,
  Copy,
  Fingerprint,
  Mail,
  LoaderCircle,
  UserRoundPlus,
} from "lucide-react";
import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { Problem, type Invitation } from "../lib/types";
import { api, message } from "./client";

async function exchange(payload: unknown) {
  const response = await fetch("/api/passkey", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Problem(
      result.error || "Sign-in failed. Try again.",
      response.status,
    );
  return result;
}

export function Passkey({ invite }: { invite?: string }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const email = new FormData(event.currentTarget).get("email");
    setPending(true);
    setError("");
    try {
      if (!window.PublicKeyCredential)
        throw new Problem(
          "Open this page in your browser on a device that supports passkeys.",
        );
      const optionsJSON = await exchange(
        invite
          ? {
              op: "register",
              invite,
              email,
              zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            }
          : { op: "login" },
      );
      const response = invite
        ? await startRegistration({ optionsJSON })
        : await startAuthentication({ optionsJSON });
      await exchange({ op: "finish", response });
      history.replaceState(null, "", "/");
      location.reload();
    } catch (e) {
      setError(
        e instanceof Problem
          ? message(e)
          : "Sign-in didn’t finish. Open this page in Safari or Chrome and try again with a passkey.",
      );
      setPending(false);
    }
  }
  return (
    <form
      onSubmit={open}
      className={invite ? "keyLogin enrolling" : "keyLogin"}
    >
      {invite && (
        <>
          <h2>Set up your dashboard</h2>
          <p>
            Enter the email address on your invitation. Save a passkey to sign
            in with Face ID or your device lock.
          </p>
          <label>
            Email address
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              placeholder="you@example.com"
            />
          </label>
          <p>
            Only you can view your dashboard in the app. The site administrator
            controls the server and encryption keys and could access stored
            data.
          </p>
          <p>
            You choose what to track. Read the{" "}
            <a href="/privacy" target="_blank" rel="noreferrer">
              privacy details
            </a>{" "}
            before joining.
          </p>
        </>
      )}
      <button
        type="submit"
        disabled={pending}
        className={invite ? "button" : "button subtle"}
      >
        {invite ? "Create my passkey" : "Continue with a passkey"}
        {pending ? <LoaderCircle className="spin" /> : <Fingerprint />}
      </button>
      {error && <p role="alert">{error}</p>}
      {invite && (
        <a
          className="link"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            location.reload();
          }}
        >
          Back to sign in
        </a>
      )}
    </form>
  );
}

export function InvitationCard({
  invitation,
  reload,
}: {
  invitation: Invitation;
  reload: () => Promise<boolean>;
}) {
  const [active, setActive] = useState<{ link: string; expires: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const { email, joined } = invitation;
  const expires = active?.expires ?? invitation.expires;
  const pending = !joined && expires && Date.parse(expires) > Date.now();
  async function manage(cancel: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const result = await api<{ link: string; expires: string }>({
        op: "invite",
        email,
        cancel,
      });
      setActive(cancel ? undefined : result);
      await reload();
    } catch (e) {
      setError(message(e));
      if (e instanceof Problem && e.status === 409) await reload();
    } finally {
      setBusy(false);
    }
  }
  async function copy(link: string) {
    setError("");
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setError("Copying failed. Use Email invitation instead.");
    }
  }
  const mail =
    active &&
    "mailto:" +
      encodeURIComponent(email).replace("%40", "@") +
      "?subject=Your%20Baseline%20invitation&body=" +
      encodeURIComponent(
        "Here’s your private invitation to Baseline. Open the link on your own device, enter this email address, and save your passkey. This link works once and expires after 24 hours. Please keep it private.\n\n" +
          active.link,
      );
  return (
    <section className="panel prefs invitation">
      <div className="row">
        <span>
          <strong>{joined ? "Separate account" : "Private invitation"}</strong>
          <small>{email}</small>
        </span>
        {joined ? <Check /> : <UserRoundPlus />}
      </div>
      <p>
        {joined
          ? "Passkey set up. Each of you has a separate dashboard and connections. No records are shared in the app."
          : "Give this person a separate dashboard. They’ll set up a passkey and connect their own services. Only send the link to the address above."}
      </p>
      {!joined && (
        <>
          <small>
            {pending
              ? "Single-use link expires " +
                new Date(expires).toLocaleString() +
                ". A new link replaces it."
              : "Links work once and expire after 24 hours. Creating a link won’t send an email."}
          </small>
          <div className="inviteActions">
            {active && pending && (
              <>
                <a className="button" href={mail}>
                  <Mail />
                  Email invitation
                </a>
                <button
                  className="button subtle"
                  type="button"
                  onClick={() => void copy(active.link)}
                >
                  {copied ? <Check /> : <Copy />}
                  {copied ? "Copied" : "Copy link"}
                </button>
              </>
            )}
            {(!active || !pending) && (
              <button
                type="button"
                className="button subtle"
                disabled={busy}
                onClick={() => void manage(false)}
              >
                {pending ? "Replace invitation" : "Create invitation"}
              </button>
            )}
            {pending && (
              <button
                className="link"
                type="button"
                disabled={busy}
                onClick={() => void manage(true)}
              >
                Cancel invitation
              </button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
