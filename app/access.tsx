import { useState, useEffect, useRef, type FormEvent } from "react";
import { flushSync } from "react-dom";
import {
  Check,
  ChevronRight,
  ArrowRight,
  Copy,
  Fingerprint,
  LoaderCircle,
} from "lucide-react";
import {
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
} from "@simplewebauthn/browser";
import { Problem } from "../lib/types";
import { api, message } from "./client";
import { Brand, Modal, Orbit } from "./shared";

async function exchange(payload: unknown, tag?: string) {
  const response = await fetch("/api/passkey", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(tag ? { "X-Baseline-View": tag } : {}),
    },
    cache: "no-store",
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => null);
  if (!result) throw new Problem("Check your connection and try again.");
  if (!response.ok)
    throw new Problem(
      result.error || "Sign-in failed. Try again.",
      response.status,
    );
  return result;
}

export function Login({
  passkey,
  invite,
}: {
  passkey: boolean;
  invite?: string;
}) {
  const denied = new URLSearchParams(location.search).get("denied");
  const linking = passkey && location.hash === "#link-google";
  const setup = passkey && (!!invite || linking);
  return (
    <main className={setup ? "login invited" : "login"}>
      {!setup && <Orbit />}
      <Brand />
      {setup ? (
        <Passkey invite={invite} linking={linking} />
      ) : (
        <>
          <p>Health & performance</p>
          <a
            href={
              location.hash === "#settings/habitkit"
                ? "/auth/login?next=sync"
                : "/auth/login"
            }
            className="button"
          >
            Continue with Google <ArrowRight />
          </a>
          {passkey && <Passkey />}
          {denied ? (
            <small role="alert">
              {denied === "account"
                ? passkey
                  ? "Try your passkey or a different Google account."
                  : "Try a different Google account."
                : "Google sign-in didn’t finish. Try again."}
            </small>
          ) : null}
        </>
      )}
      <div className="policyLinks">
        <a
          href="/privacy"
          target={invite ? "_blank" : undefined}
          rel="noreferrer"
        >
          Privacy
        </a>
        <a
          href="/terms"
          target={invite ? "_blank" : undefined}
          rel="noreferrer"
        >
          Terms
        </a>
      </div>
    </main>
  );
}

function Passkey({ invite, linking }: { invite?: string; linking?: boolean }) {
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
          : { op: linking ? "linkGoogle" : "login" },
      );
      const response = invite
        ? await startRegistration({ optionsJSON })
        : await startAuthentication({ optionsJSON });
      await exchange({ op: "finish", response });
      if (location.hash !== "#settings/habitkit")
        history.replaceState(null, "", "/");
      location.reload();
    } catch (e) {
      setError(
        linking && e instanceof Problem && e.status === 403
          ? "Start again with Google and use your Baseline passkey."
          : e instanceof Problem
            ? message(e)
            : "Try again in Safari or Chrome.",
      );
      setPending(false);
    }
  }
  return (
    <form
      onSubmit={open}
      className={invite || linking ? "keyLogin enrolling" : "keyLogin"}
    >
      {linking && (
        <>
          <h2>Link Google sign-in?</h2>
          <p>
            Confirm once with your Baseline passkey. Next time, either sign-in
            method works.
          </p>
        </>
      )}
      {invite && (
        <>
          <h2>Set up your dashboard</h2>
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
              placeholder="Email from your invite"
            />
          </label>
          <p className="accessNote">
            The site admin can access saved data.{" "}
            <a href="/privacy" target="_blank" rel="noreferrer">
              Details
            </a>
          </p>
        </>
      )}
      <button
        type="submit"
        disabled={pending}
        className={invite || linking ? "button" : "button subtle"}
      >
        {invite
          ? "Create my passkey"
          : linking
            ? "Confirm with passkey"
            : "Continue with a passkey"}
        {pending ? <LoaderCircle className="spin" /> : <Fingerprint />}
      </button>
      {error && <p role="alert">{error}</p>}
      {(invite || linking) && (
        <a
          className="link"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            history.replaceState(null, "", "/");
            location.reload();
          }}
        >
          Back to sign in
        </a>
      )}
    </form>
  );
}

export function UnlinkGoogle({
  tag,
  reload,
}: {
  tag: string;
  reload: () => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function unlink() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const optionsJSON = await exchange({ op: "unlinkGoogle" }, tag);
      const response = await startAuthentication({ optionsJSON });
      await exchange({ op: "finish", response }, tag);
      await reload();
    } catch (e) {
      setError(
        e instanceof Problem ? message(e) : "Passkey confirmation cancelled.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={busy}
        className="ownerKey row"
        onClick={() => void unlink()}
      >
        {busy ? <LoaderCircle className="spin" /> : <Fingerprint />}
        <span>
          Unlink Google
          <small>Confirm with your passkey to sign out Google sessions.</small>
        </span>
        <ChevronRight />
      </button>
      {error && <p role="alert">{error}</p>}
    </>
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
      <p>One use, valid for 24 hours. Replaces any unused link.</p>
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

type KeyStatus = {
  recent: boolean;
  key: { id: string; createdAt: string } | null;
};
export function OwnerPasskey({ tag }: { tag: string }) {
  const row = useRef<HTMLButtonElement>(null);
  const [show, setShow] = useState(() => location.hash === "#settings/passkey");
  const [status, setStatus] = useState<KeyStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [version, refresh] = useState(0);
  useEffect(() => {
    let current = true;
    exchange({ op: "status" }, tag).then(
      (result: KeyStatus) => {
        if (current) setStatus(result);
      },
      () => {
        if (current) setError("Couldn’t check your passkey. Please try again.");
      },
    );
    return () => {
      current = false;
    };
  }, [tag, version]);

  const active = status?.key;
  const creating = busy && !active;
  useEffect(() => {
    if (!creating) return;
    return () => WebAuthnAbortService.cancelCeremony();
  }, [creating]);
  const title = active ? "Passkey" : "Add a passkey";
  function close() {
    if (location.hash === "#settings/passkey") {
      history.replaceState(null, "", "/#settings");
      row.current?.scrollIntoView({ block: "center" });
    }
    setShow(false);
    if (status) setError("");
  }
  async function change() {
    if (busy || !status?.recent) return;
    setError("");
    setNotice("");
    try {
      if (active) {
        setBusy(true);
        await exchange({ op: "remove", id: active.id }, tag);
        setNotice("Passkey removed. Google sign-in still works.");
      } else {
        if (!window.PublicKeyCredential)
          throw new Problem("This browser doesn’t support passkeys.");
        // A modal dialog blocks extension UI injected into the page. Remove
        // it before handing control to the browser or password manager.
        flushSync(() => setBusy(true));
        row.current?.scrollIntoView({ block: "center" });
        const optionsJSON = await exchange({ op: "add" }, tag);
        if (!row.current) return;
        const response = await startRegistration({ optionsJSON });
        if (!row.current) return;
        await exchange({ op: "finish", response }, tag);
        setNotice("Passkey added.");
      }
      setStatus(undefined);
      refresh((v) => v + 1);
      close();
    } catch (e) {
      if (e instanceof Problem && e.status === 428)
        setStatus({ ...status, recent: false });
      else if (e instanceof Problem && e.status === 409) {
        setStatus(undefined);
        refresh((v) => v + 1);
        setError(message(e));
      } else if (
        e instanceof Error &&
        ["NotAllowedError", "AbortError"].includes(e.name)
      )
        setError("Setup cancelled.");
      else
        setError(
          e instanceof Problem
            ? message(e)
            : "Check your connection and try again.",
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        ref={row}
        type="button"
        className="ownerKey row"
        aria-haspopup="dialog"
        disabled={busy}
        onClick={() => {
          setNotice("");
          setShow(true);
        }}
      >
        <Fingerprint />
        <span>
          {creating ? "Waiting for passkey…" : status ? title : "Passkey"}
          <small>
            {creating
              ? "Check your device or password manager."
              : active
                ? "Added " +
                  new Date(active.createdAt).toLocaleDateString(undefined, {
                    dateStyle: "medium",
                  })
                : "Face ID, Touch ID or screen lock"}
          </small>
        </span>
        {creating || (!status && !error) ? (
          <LoaderCircle className="spin" />
        ) : (
          <ChevronRight />
        )}
      </button>
      <span className="srOnly" role="status">
        {creating ? "Check your device or password manager." : notice}
      </span>
      {show && !creating && (
        <Modal
          title={active ? "Remove passkey?" : status ? title : "Passkey"}
          close={() => {
            if (!busy) close();
          }}
        >
          <div className="keyManage">
            {status && (
              <p>
                {active
                  ? "Devices using this passkey will sign out. Google sign-in stays available."
                  : "Sign in with your device lock. Google stays available as a backup."}
              </p>
            )}
            {error && <p role="alert">{error}</p>}
            {!status ? (
              error ? (
                <button
                  className="button subtle"
                  type="button"
                  onClick={() => {
                    setError("");
                    refresh((v) => v + 1);
                  }}
                >
                  Try again
                </button>
              ) : (
                <p role="status">Checking passkey…</p>
              )
            ) : !status.recent ? (
              <a className="button" href="/auth/login?next=passkey">
                Confirm with Google <ArrowRight />
              </a>
            ) : (
              <button
                className={active ? "button destructive" : "button"}
                disabled={busy}
                type="button"
                onClick={() => void change()}
              >
                {busy ? (
                  <>
                    <LoaderCircle className="spin" />
                    One moment…
                  </>
                ) : active ? (
                  "Remove passkey"
                ) : (
                  <>
                    <Fingerprint />
                    Create passkey
                  </>
                )}
              </button>
            )}
            {active && (
              <button
                type="button"
                disabled={busy}
                className="link"
                onClick={close}
              >
                Cancel
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
