"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ChartNoAxesCombined,
  ChartSpline,
  Check,
  CircleAlert,
  LayoutGrid,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  Settings2,
  X,
} from "lucide-react";
import { dayAt, fromNoon, prettyDate, shift, validDay } from "../lib/calendar";
import {
  Problem,
  type Dashboard,
  type OuraView,
  type Provider,
} from "../lib/types";
import { buildModel } from "../lib/metrics";
import { mergeRing, replaceReadings } from "../lib/ring";
import { replaceActivities } from "../lib/activities";
import { ArchiveImport } from "./archive";
import { StravaSetup } from "./strava";
import type { ActivityPage } from "../lib/strava-activity";
import { Passkey, SetupLink } from "./access";
import {
  SignInRequired,
  api,
  ago,
  message,
  names,
  type Panel,
  type Controls,
} from "./client";
import { Brand, Orbit } from "./shared";
import { MoodJournal } from "./journal";
import { Overview } from "./overview";
import { FocusDialog } from "./focus";
import { Settings, Setup, type Submit } from "./settings";
import { Insights, Trends } from "./explore";
import {
  FolderAccess,
  newest,
  readFile,
  storedFolder,
  type BackupCheck,
  type FolderLink,
} from "./folder";
import { habitChanges } from "../lib/habitkit";
import { LiveChecks } from "./live";

const pages = [
  ["overview", "Overview", LayoutGrid],
  ["trends", "Trends", ChartSpline],
  ["insights", "Insights", ChartNoAxesCombined],
  ["settings", "Settings", Settings2],
] as const;
type Page = (typeof pages)[number][0] | "journal" | "invite";
const ouraIssues = new Map([
  ["expired", "The connection request expired. Start again in this browser."],
  ["denied", "Access was declined. Choose Connect when you’re ready."],
  ["scope", "Check which permissions are enabled in your Oura developer app."],
  ["permission", "Allow Daily when connecting your ring."],
  [
    "credentials",
    "Oura rejected the app credentials or authorization code. Check your client ID and secret.",
  ],
  [
    "exchange",
    "Oura didn’t respond to the authorization request. Try again shortly.",
  ],
  [
    "format",
    "Oura returned an incomplete authorization. Reconnect to continue.",
  ],
  ["save", "The connection could not be saved. Check your database settings."],
  ["changed", "Your connection changed in another tab. Reload this page."],
]);
function Login({ passkey, invite }: { passkey: boolean; invite?: string }) {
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
          <a href="/auth/login" className="button">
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
          ) : (
            <small>
              <LockKeyhole />
              Private access
            </small>
          )}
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

export default function Home() {
  const [account, setAccount] = useState<Dashboard>();
  const [strava, setStrava] = useState<ActivityPage & { revision: string }>();
  const requestedStrava = useRef<string | undefined>(undefined);
  const [oura, setOura] = useState<OuraView>();
  const data = useMemo(() => {
    const status = account?.sources.oura;
    if (!account || !status || !oura || status.revision !== oura.revision)
      return account;
    const { ring, ...live } = oura;
    return {
      ...account,
      ring: Object.keys(account.ring).length
        ? mergeRing(account.ring, ring)
        : ring,
      sources: { ...account.sources, oura: { ...status, ...live } },
    };
  }, [account, oura]);
  const [passkey, setPasskey] = useState(false);
  const [invite, setInvite] = useState<string>();
  const [unauthorized, setUnauthorized] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [page, setPage] = useState<Page>("overview");
  const [journalDate, setJournalDate] = useState<string>();
  const [panel, setPanel] = useState<Panel>();
  const [folder, setFolder] = useState<FolderLink>();
  const [backupCheck, setBackupCheck] = useState<BackupCheck>();
  const checkedOnOpen = useRef(false);
  const loadedOura = useRef<string | undefined>(undefined);
  const latestRead = useRef(0);
  const [selected, setSelected] = useState<{ id: string; date: string }>();
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState<{
    text: string;
    issue: boolean;
    access?: boolean;
  }>();
  const mounted = useRef(false);
  const pending = useRef(false);
  const afterAuth = useRef(false);
  const clearSession = useCallback(() => {
    ++latestRead.current;
    setUnauthorized(true);
    setAccount(undefined);
    setStrava(undefined);
    requestedStrava.current = undefined;
    setOura(undefined);
    loadedOura.current = undefined;
    setPanel(undefined);
    setNotice(undefined);
    setFolder(undefined);
    setBackupCheck(undefined);
  }, []);
  const sessionChannel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (!("BroadcastChannel" in window)) return;
    const channel = new BroadcastChannel("baseline-session");
    sessionChannel.current = channel;
    channel.onmessage = ({ data }) => {
      if (data === "signed-out") clearSession();
    };
    return () => {
      channel.close();
      sessionChannel.current = null;
    };
  }, [clearSession]);
  const read = useCallback(async () => {
    const request = ++latestRead.current;
    try {
      const result = await api<Dashboard>();
      if (latestRead.current !== request) return false;
      setPasskey(!!result.passkey);
      setInvite(undefined);
      setAccount(result);
      setStrava((current) =>
        current?.revision === result.sources.strava?.revision
          ? current
          : undefined,
      );
      setOura((view) =>
        view?.revision === result.sources.oura?.revision ? view : undefined,
      );
      setError("");
      setUnauthorized(false);
      setNow(Date.now());
      return true;
    } catch (e) {
      if (latestRead.current !== request) return false;
      if (e instanceof Problem && e.status === 401) {
        if (e instanceof SignInRequired) setPasskey(e.passkey);
        clearSession();
      } else setError(message(e));
      return false;
    }
  }, [clearSession]);
  useEffect(() => {
    if (mounted.current) return;
    mounted.current = true;
    const inviteOpened = location.hash.startsWith("#join=");
    if (inviteOpened) {
      const value = location.hash.slice(6);
      history.replaceState(null, "", "/");
      if (/^[\w-]{43}$/.test(value)) setInvite(value);
    }
    if (location.hash.startsWith("#oura-")) {
      if (location.hash === "#oura-ready") afterAuth.current = true;
      else
        setNotice({
          text:
            "Oura did not connect. " +
            (ouraIssues.get(location.hash.slice(6)) ??
              "Check your app details and try again."),
          issue: true,
        });
      history.replaceState(null, "", "/#settings");
    }
    if (location.hash.startsWith("#strava-")) {
      const outcome = location.hash.slice(8);
      const ok = outcome === "ready" || outcome === "limited";
      const messages: Record<string, string> = {
        ready: "Strava connected",
        limited: "Strava connected without private activities.",
        cancelled: "Strava connection cancelled.",
        expired: "Strava sign-in expired. Try again.",
        permission: "Allow activity access in Strava and try again.",
        changed:
          "Check your Strava account and try again. One dashboard per athlete.",
      };
      setNotice({
        text: Object.hasOwn(messages, outcome)
          ? messages[outcome]
          : "Couldn’t connect Strava. Try again.",
        issue: !ok,
      });
      history.replaceState(null, "", ok ? "/#overview" : "/#settings");
    }
    void read().then((signedIn) => {
      if (signedIn && inviteOpened)
        setNotice({
          text: "Sign out before opening an invitation.",
          issue: true,
        });
    });
    if ("serviceWorker" in navigator)
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.unregister())
        .catch(() => {});
  }, [read]);
  useEffect(() => {
    function navigate() {
      const [section, date] = location.hash.split("/");
      const current =
        location.hash === "#settings/passkey"
          ? "settings"
          : location.hash === "#invite"
            ? "invite"
            : section === "#journal"
              ? "journal"
              : (pages.find(([id]) => location.hash === "#" + id)?.[0] ??
                "overview");
      setJournalDate(
        current === "journal" && date && validDay(date) && date >= "2013-01-01"
          ? date
          : undefined,
      );
      setPage(current);
      setPanel(location.hash === "#focus" ? { focus: "today" } : undefined);
      window.scrollTo(0, 0);
      if (current !== "trends") setSelected(undefined);
      document.title =
        (current === "invite"
          ? "Account setup"
          : current === "journal"
            ? "Mood history"
            : pages.find(([id]) => id === current)?.[1]) + " · Baseline";
    }
    navigate();
    window.addEventListener("hashchange", navigate);
    const interval = setInterval(() => setNow(Date.now()), 60000);
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void read();
    }
    function leave() {
      requestedStrava.current = undefined;
      setStrava(undefined);
      loadedOura.current = undefined;
      setOura(undefined);
      setAccount(undefined);
    }
    const focus = () => {
      if (document.visibilityState === "visible" && !pending.current)
        void read();
    };
    window.addEventListener("pageshow", restore);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", focus);
    return () => {
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("pagehide", leave);
      clearInterval(interval);
      window.removeEventListener("hashchange", navigate);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [read]);
  useEffect(() => {
    if (!data?.email || !window.showDirectoryPicker || !data.sources.habitkit) {
      setFolder(undefined);
      setBackupCheck(undefined);
      return;
    }
    let active = true;
    void storedFolder(data.email)
      .then((link) => {
        if (active) setFolder(link);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [data?.email, !!data?.sources.habitkit]);
  useEffect(() => {
    if (!notice || notice.issue) return;
    const timer = setTimeout(() => setNotice(undefined), 4200);
    return () => clearTimeout(timer);
  }, [notice]);
  const zone = data?.settings.zone;
  const today = zone ? dayAt(new Date(now), zone) : "";
  const model = useMemo(
    () => (data ? buildModel(data, today) : undefined),
    [data, today],
  );
  function notify(text: string, issue = false) {
    setNotice({ text, issue });
  }
  async function unlink() {
    try {
      if (!data) return;
      await storedFolder(data.email, null);
      setFolder(undefined);
      setBackupCheck(undefined);
      notify("Folder unlinked on this device");
    } catch {
      notify(
        "Unable to unlink. Clear this site’s storage in your browser.",
        true,
      );
    }
  }
  const submit: Submit = async (payload, label, link) => {
    if (!data || pending.current) return;
    pending.current = true;
    setBusy(String(payload?.op ?? "link"));
    setNotice(undefined);
    try {
      let revocationFailed = false;
      if (payload) {
        const result = await api<{ url?: string; revoked?: boolean }>(payload);
        revocationFailed = result.revoked === false;
        if (result.url) {
          location.assign(result.url);
          return;
        }
      }
      setPanel(undefined);
      if (revocationFailed)
        notify(
          "Removed from Baseline. Revoke access in Strava’s My Apps too.",
          true,
        );
      else notify(label);
      if (link) {
        try {
          await storedFolder(data.email, {
            handle: link.handle,
            onOpen: link.onOpen,
          });
          checkedOnOpen.current = true;
          setFolder(link);
          setBackupCheck({
            at: new Date().toISOString(),
            backupAt: link.backupAt,
          });
        } catch {
          notify(
            (payload ? "Imported. " : "") +
              "Chrome couldn’t save the folder link on this device.",
            true,
          );
        }
      }
      if (payload?.op === "remove" && payload.provider === "habitkit" && folder)
        await unlink();
      if ((await read()) && payload?.op === "stravaFile")
        location.hash = "overview";
    } catch (e) {
      if (e instanceof Problem && e.status === 401) await read();
      throw e;
    } finally {
      pending.current = false;
      setBusy("");
    }
  };
  const sync = useCallback(
    async (
      source?: Provider,
      full = false,
      from?: string,
      opening = false,
      recent = false,
    ) => {
      if (!data || pending.current) return;
      const actions: Provider[] = source
        ? [source]
        : [
            ...(folder ? ["habitkit" as const] : []),
            ...(["strava", "oura", "hevy"] as const).filter(
              (p) => data.sources[p]?.connected,
            ),
          ];
      if (!actions.length) {
        location.hash = "settings";
        return;
      }
      pending.current = true;
      if (!opening) setNotice(undefined);
      const issues: string[] = [];
      let changed = false;
      let needsAccess = false;
      let reload = false;
      for (const p of actions) {
        setBusy(p);
        try {
          if (p === "habitkit" && folder) {
            if (!data.sources.habitkit) continue;
            const { file, backupAt } = await newest(folder.handle, !opening);
            const version = [
              data.sources.habitkit.revision,
              backupAt,
              file.lastModified,
              file.size,
            ].join("/");
            const checked = { at: new Date().toISOString(), backupAt, version };
            if (
              opening &&
              typeof backupCheck === "object" &&
              backupCheck.version === version
            ) {
              setBackupCheck(checked);
              continue;
            }
            const habits = await readFile(file);
            const delta = habitChanges(data.habits, habits);
            if (delta.lost || delta.removed) {
              setBackupCheck("review");
              if (!opening || delta.newEntries || delta.changed)
                issues.push(
                  "HabitKit · This backup would reduce your history. Review it in Settings.",
                );
              continue;
            }
            setBackupCheck(checked);
            if (!(delta.newEntries || delta.added || delta.changed)) continue;
            await api({
              op: p,
              habits,
              revision: data.sources.habitkit.revision,
            });
            reload = true;
          } else if (p === "oura") {
            const current = data.sources.oura;
            if (!current?.connected) continue;
            const view = await api<OuraView>({
              op: p,
              full: full || !!current.full,
              from: from ?? current.from,
              recent: recent && !!current.from,
            });
            if (view.revision !== current.revision) {
              reload = true;
              continue;
            }
            setOura((previous) => {
              if (previous?.revision !== view.revision) return view;
              if (!recent || !current.from)
                return {
                  ...view,
                  activities:
                    view.activities ??
                    (view.unavailable?.includes("Workouts")
                      ? previous.activities
                      : undefined),
                  ring: view.unavailable?.includes("Workouts")
                    ? replaceReadings(
                        previous.ring,
                        view.ring,
                        view.from,
                        dayAt(view.synced, data.settings.zone),
                        view.loaded ?? [],
                        view.pulse === "ready",
                      )
                    : view.ring,
                  trace: view.pulse ? previous.trace : undefined,
                };
              const backfill =
                !!previous.pulseTo && previous.pulse === "loading";
              return {
                ...view,
                from: previous.from,
                full: previous.full,
                pulse: backfill ? "loading" : view.pulse,
                pulseTo: backfill ? previous.pulseTo : undefined,
                pulseFrom: backfill ? previous.pulseFrom : undefined,
                trace: view.trace ?? (view.pulse ? previous.trace : undefined),
                activities:
                  view.activities || view.unavailable?.includes("Workouts")
                    ? replaceActivities(
                        previous.activities,
                        view.activities,
                        view.from,
                        dayAt(view.synced, data.settings.zone),
                      )
                    : undefined,
                ring: replaceReadings(
                  previous.ring,
                  view.ring,
                  view.from,
                  dayAt(view.synced, data.settings.zone),
                  view.loaded ?? [],
                  view.pulse === "ready",
                ),
              };
            });
          } else if (p === "strava") {
            const status = data.sources.strava;
            if (!status) continue;
            const revision = status.revision;
            const result = await api<ActivityPage>({
              op: "stravaPage",
              revision,
              page: 1,
            });
            setStrava({ ...result, revision });
            if (status.connected)
              setAccount((current) => {
                if (!current || current.sources.strava?.revision !== revision)
                  return current;
                return {
                  ...current,
                  sources: {
                    ...current.sources,
                    strava: {
                      ...current.sources.strava,
                      synced: result.checked,
                    },
                  },
                };
              });
          } else if (p === "hevy") {
            await api({ op: p });
            reload = true;
          } else continue;
          changed = true;
        } catch (e) {
          if (p === "strava") setStrava(undefined);
          if (p === "habitkit") {
            needsAccess = e instanceof FolderAccess;
            setBackupCheck(needsAccess ? "permission" : "error");
          }
          if (e instanceof Problem && [401, 403, 409].includes(e.status)) {
            reload = true;
            if (p === "oura") setOura(undefined);
          }
          issues.push(names[p] + " · " + message(e));
        }
      }
      if (reload) await read();
      pending.current = false;
      setBusy("");
      if (
        opening &&
        (!changed || source === "oura" || source === "strava") &&
        !issues.length
      )
        return;
      setNotice((previous) =>
        opening && previous?.issue
          ? previous
          : {
              text:
                issues.join(" ") ||
                (!changed
                  ? "No new HabitKit entries"
                  : actions.length === 1
                    ? names[actions[0]] + " updated"
                    : "Sources updated"),
              issue: !!issues.length,
              access: needsAccess,
            },
      );
    },
    [data, folder, read, backupCheck],
  );
  useEffect(() => {
    if (!data || busy || pending.current || panel) return;
    const stravaSource = data.sources.strava;
    if (
      page === "overview" &&
      stravaSource &&
      requestedStrava.current !== stravaSource.revision
    ) {
      requestedStrava.current = stravaSource.revision;
      void sync("strava", false, undefined, true);
      return;
    }
    const connection = data.sources.oura;
    const id = connection?.revision + "/" + data.settings.zone;
    if (connection?.connected && loadedOura.current !== id) {
      loadedOura.current = id;
      void sync("oura", afterAuth.current, undefined, true);
      afterAuth.current = false;
      return;
    }
    if (!folder?.onOpen || checkedOnOpen.current || !data.sources.habitkit)
      return;
    checkedOnOpen.current = true;
    void sync("habitkit", false, undefined, true);
  }, [folder, busy, panel, data, sync, now, page]);
  // Heart-rate samples can take longer than the rest of the daily data.
  // Load them in parallel with use of the dashboard and ignore obsolete reads.
  const pulseRevision = oura?.pulse === "loading" ? oura.revision : undefined;
  const pulseTo =
    oura && zone ? (oura.pulseTo ?? dayAt(oura.synced, zone)) : undefined;
  const pulseFrom =
    oura?.pulseFrom ??
    (oura && (Object.keys(oura.ring).sort()[0] ?? oura.from));
  const historic = !!oura?.pulseTo;
  useEffect(() => {
    if (!pulseRevision || !pulseFrom || !pulseTo) return;
    // Keep years of high-frequency data out of a single server request.
    // Newest days appear first, with no overlapping local calendar days.
    const to = pulseTo,
      first = pulseFrom;
    const from = [first, shift(to, historic ? -111 : -6)].sort()[1];
    const more = from > first;
    const controller = new AbortController();
    void api<Pick<OuraView, "ring" | "trace">>(
      { op: "pulse", revision: pulseRevision, from, to },
      controller.signal,
    )
      .then(({ ring, trace }) => {
        if (!controller.signal.aborted)
          setOura((current) =>
            current?.revision === pulseRevision && current.pulse === "loading"
              ? {
                  ...current,
                  ring: mergeRing(current.ring, ring),
                  trace: trace ?? current.trace,
                  pulse: more ? "loading" : "ready",
                  pulseTo: more ? shift(from, -1) : undefined,
                  pulseFrom: first,
                }
              : current,
          );
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof Problem && [401, 409].includes(error.status))
          void read();
        setOura((current) =>
          current?.revision === pulseRevision
            ? { ...current, pulse: "failed" }
            : current,
        );
      });
    return () => controller.abort();
  }, [pulseRevision, pulseFrom, pulseTo, historic, read, zone]);
  if (unauthorized) return <Login passkey={passkey} invite={invite} />;
  if (!model || !data)
    return (
      <main className="loading">
        <Brand />
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button type="button" className="button subtle" onClick={read}>
              Retry
            </button>
          </>
        ) : (
          <LoaderCircle className="spin" aria-label="Loading dashboard" />
        )}
      </main>
    );
  const controls: Controls = {
    model,
    strava:
      strava?.revision === data.sources.strava?.revision ? strava : undefined,
    afternoon: fromNoon(new Date(now), data.settings.zone),
    reload: read,
    recordJournal(day, row) {
      // A save returns just one versioned record. Never reload the full
      // source history or let a pending earlier read restore yesterday's edit.
      latestRead.current++;
      setAccount((current) => {
        if (
          !current ||
          current.email !== data.email ||
          current.viewTag !== data.viewTag
        )
          return current;
        const journal = { ...current.journal };
        if (row) journal[day] = row;
        else delete journal[day];
        return { ...current, journal };
      });
    },
    busy,
    open: setPanel,
    trend: (id, date) => {
      setSelected({ id, date });
      location.hash = "trends";
    },
    sync,
  };
  const syncable =
    folder ||
    data.sources.oura?.connected ||
    data.sources.hevy?.connected ||
    data.sources.strava?.connected;
  // A background workout check must not make an older Oura sync look fresh.
  const { oura: ring, hevy, habitkit } = data.sources;
  const last =
    ring?.synced ??
    hevy?.synced ??
    data.sources.strava?.synced ??
    habitkit?.synced;
  return (
    <>
      <LiveChecks
        data={data}
        paused={!!(busy || panel)}
        read={read}
        folder={!!folder?.onOpen}
        updateTimes={(provider, revision, times) =>
          setAccount((current) => {
            const source = current?.sources[provider];
            if (!current || source?.revision !== revision) return current;
            return {
              ...current,
              sources: {
                ...current.sources,
                [provider]: { ...source, ...times },
              },
            };
          })
        }
        refresh={(provider) =>
          sync(provider, false, undefined, true, provider === "oura")
        }
      />
      <header className="top">
        <div className="shell">
          <Brand />
          <nav aria-label="Main">
            {pages.map(([id, title, Icon]) => (
              <a
                href={"#" + id}
                key={id}
                aria-current={
                  (page === "journal" ? "overview" : page) === id
                    ? "page"
                    : undefined
                }
              >
                <Icon />
                {title}
              </a>
            ))}
          </nav>
          <div className="tools">
            {busy ? (
              <small role="status">
                {names[busy as Provider]
                  ? "Updating " + names[busy as Provider]
                  : "Saving…"}
              </small>
            ) : last ? (
              <small title={new Date(last).toLocaleString()}>
                {ring?.synced
                  ? "Oura " + ago(last)
                  : hevy?.synced
                    ? "Hevy " + ago(last)
                    : data.sources.strava?.synced
                      ? "Strava " + ago(last)
                      : !ring && !hevy && model.latest
                        ? "Last entry " + prettyDate(model.latest)
                        : "HabitKit " + ago(last)}
              </small>
            ) : (
              <small>
                <LockKeyhole />
                Private
              </small>
            )}
            {!!(busy || syncable || data.sources.habitkit) && (
              <button
                className="icon"
                disabled={!!busy}
                type="button"
                aria-label={syncable ? "Refresh sources" : "Update HabitKit"}
                title={syncable ? "Refresh sources" : "Update HabitKit"}
                onClick={() => (syncable ? sync() : setPanel("habitkit"))}
              >
                <RefreshCw className={busy ? "spin" : ""} />
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="shell content" key={page}>
        {error && (
          <p role="alert">
            {error}{" "}
            <button type="button" className="link" onClick={read}>
              Retry
            </button>
          </p>
        )}
        {page === "invite" && !data.member && data.canInvite ? (
          <SetupLink />
        ) : page === "journal" ? (
          <MoodJournal key={journalDate} initial={journalDate} {...controls} />
        ) : page === "overview" || page === "invite" ? (
          <Overview {...controls} />
        ) : page === "trends" ? (
          <Trends {...controls} initial={selected} />
        ) : page === "insights" ? (
          <Insights {...controls} />
        ) : (
          <Settings
            {...controls}
            signedOut={() => {
              clearSession();
              history.replaceState(null, "", "/");
              sessionChannel.current?.postMessage("signed-out");
            }}
            folder={folder}
            backupCheck={backupCheck}
            unlink={unlink}
          />
        )}
      </main>
      {notice && (
        <div
          className={notice.issue ? "toast issue" : "toast"}
          role={notice.issue ? "alert" : "status"}
        >
          {notice.issue ? <CircleAlert /> : <Check />}
          {notice.text}
          {notice.access && folder && (
            <button
              type="button"
              className="link"
              disabled={!!busy}
              onClick={() => sync("habitkit")}
            >
              Allow access
            </button>
          )}
          <button
            type="button"
            className="icon"
            aria-label="Dismiss"
            onClick={() => setNotice(undefined)}
          >
            <X />
          </button>
        </div>
      )}
      {typeof panel === "object" && "focus" in panel ? (
        <FocusDialog
          model={model}
          requested={panel.focus}
          reload={read}
          trend={controls.trend}
          close={() => {
            if (location.hash === "#focus")
              history.replaceState(null, "", "/#overview");
            setPanel(undefined);
          }}
        />
      ) : panel === "strava" ? (
        <StravaSetup
          data={data}
          busy={!!busy}
          close={() => setPanel(undefined)}
          submit={submit}
        />
      ) : panel === "archive" ? (
        <ArchiveImport
          data={data}
          busy={!!busy}
          close={() => setPanel(undefined)}
          submit={submit}
        />
      ) : (
        panel && (
          <Setup
            model={model}
            panel={panel}
            busy={busy}
            close={() => setPanel(undefined)}
            submit={submit}
          />
        )
      )}
    </>
  );
}
