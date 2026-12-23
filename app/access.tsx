import { useState, type FormEvent } from "react";
import { Check, Copy, Fingerprint, LoaderCircle } from "lucide-react";
import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { Problem } from "../lib/types";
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

// Direct owner-only setup utility. The dashboard never loads a contact list.
export function SetupLink() {
  const [email, setEmail] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [cancelled, setCancelled] = useState(false);

  async function manage(cancel: boolean) {
    if (busy || !email.trim()) return;
    setBusy(true);
    setError("");
    setCopied(false);
    setCancelled(false);
    try {
      const result = await api<{ link?: string }>({
        op: "invite",
        email: email.trim().toLowerCase(),
        cancel,
      });
      setLink(result.link ?? "");
      setCancelled(cancel);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setError("");
      setCopied(true);
    } catch {
      setError("Copy the link below and send it privately.");
    }
  }
  return (
    <form
      className="panel setupLink"
      onSubmit={(event) => {
        event.preventDefault();
        if (!link) void manage(false);
      }}
    >
      <h1>Private setup link</h1>
      <p>
        Only approved addresses can join. Creating a link replaces any unused
        link for that address. It works once for 24 hours.
      </p>
      <label>
        Email address
        <input
          required
          type="email"
          value={email}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          disabled={busy || !!link}
          onChange={(e) => {
            setEmail(e.target.value);
            setCancelled(false);
            setError("");
          }}
        />
      </label>
      {link ? (
        <button type="button" className="button" onClick={() => void copy()}>
          {copied ? (
            <>
              <Check />
              Copied
            </>
          ) : (
            <>
              <Copy />
              Copy setup link
            </>
          )}
        </button>
      ) : (
        <button
          className="button"
          disabled={busy || !email.trim()}
          type="submit"
        >
          Create setup link
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {link && error && (
        <input
          aria-label="Setup link"
          type="text"
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
        />
      )}
      {cancelled && <p role="status">No active link for this address.</p>}
      <div className="row">
        <a href="#overview" className="link">
          Done
        </a>
        <button
          type="button"
          className="link"
          disabled={busy || !email.trim() || cancelled}
          onClick={() => void manage(true)}
        >
          Cancel unused link
        </button>
      </div>
    </form>
  );
}
