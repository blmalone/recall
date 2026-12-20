"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import {
  BookOpen,
  ChartNoAxesColumn,
  Settings,
  Sun,
  LoaderCircle,
  X,
  ArrowRight,
  PanelLeft,
  GraduationCap,
} from "lucide-react";
import { day, type Snapshot, type Action } from "../lib/model";
import { request, saveStudy, go, type Stream } from "./client";
import { Today, Progress } from "./overview";
import { Learn } from "./learn";
import { Quiz } from "./quiz";
import { Review } from "./review";
import { ChatImport } from "./chat-import";
import { Import } from "./import";
import { Library } from "./library";
import { Preferences } from "./preferences";

function Brand() {
  return (
    <a className="brand" href="#today">
      <span />
      Recall
    </a>
  );
}
const nav = [
  ["today", "Today", Sun],
  ["learn", "Learn", GraduationCap],
  ["library", "Library", BookOpen],
  ["progress", "Progress", ChartNoAxesColumn],
  ["settings", "Settings", Settings],
] as const;
export default function Home() {
  const [page, setPage] = useState(""),
    [data, setData] = useState<Snapshot>(),
    [message, notify] = useState(""),
    [auth, setAuth] = useState<boolean>();
  const [collapsed, collapse] = useState(false);
  useEffect(() => {
    try {
      collapse(localStorage.getItem("recall.sidebar") === "closed");
    } catch {}
  }, []);
  const [loading, setLoading] = useState("");
  const busy = !!loading;
  const snapshot = useRef<Snapshot | undefined>(undefined),
    waiting = useRef(false);
  const update = useCallback((s: Snapshot) => {
    setData(s);
    snapshot.current = s;
    document.documentElement.dataset.theme = s.settings.theme;
  }, []);
  useEffect(() => {
    function navigate() {
      setPage(location.hash.slice(1));
      window.scrollTo(0, 0);
      notify("");
    }
    navigate();
    async function refresh() {
      if (waiting.current || document.hidden) return;
      const last = snapshot.current;
      try {
        const res = await request();
        if (waiting.current || snapshot.current !== last) return;
        if ("configured" in res) {
          setAuth(res.configured);
          setData(undefined);
          snapshot.current = undefined;
        } else if (!last || last.revision === res.revision) update(res);
        else notify("Changes saved elsewhere. Reload to continue.");
      } catch {
        notify("Unable to reach Recall. Check your connection and reload.");
      }
    }
    refresh();
    const timer = setInterval(() => {
      const last = snapshot.current;
      if (!last || document.hidden) return;
      const now = new Date();
      const zone = last.settings.zone;
      const due = last.cards.some(
        (c) =>
          c.status === "active" &&
          c.memory.reps &&
          new Date(c.memory.dueAt) <= now &&
          new Date(c.memory.dueAt) > new Date(last.now),
      );
      if (due || day(now, zone) !== day(last.now, zone)) refresh();
    }, 30000);
    window.addEventListener("hashchange", navigate);
    document.addEventListener("visibilitychange", refresh);
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator)
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    return () => {
      clearInterval(timer);
      window.removeEventListener("hashchange", navigate);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [update]);
  async function run(action: Action, stream?: Stream) {
    if (waiting.current) return;
    waiting.current = true;
    setLoading(
      stream
        ? "Replying…"
        : action.op === "plan"
          ? action.instant
            ? "Preparing your lesson…"
            : "Planning lessons…"
          : action.op === "lesson"
            ? "Writing lesson…"
            : action.op === "lessonQuiz"
              ? "Preparing your questions…"
              : action.op === "recordQuiz"
                ? "Saving score…"
                : "Working…",
    );
    notify("");
    try {
      const current = snapshot.current;
      const result =
        current && (action.op === "grade" || action.op === "recordQuiz")
          ? await saveStudy(action, current)
          : await request(
              action,
              snapshot.current?.revision,
              stream?.signal,
              stream?.show,
            );
      if (result.cleared) {
        location.replace("/");
        return;
      }
      if (result.revision) {
        const { turn, ...updated } = result;
        update(updated);
        return { ...updated, turn };
      }
    } catch (e) {
      if (!stream?.signal.aborted)
        notify(
          e instanceof Error ? e.message : "Unable to save. Please retry.",
        );
    } finally {
      waiting.current = false;
      setLoading("");
    }
  }
  if (!data)
    return (
      <main className="welcome">
        <Brand />
        {message ? (
          <>
            <p>{message}</p>
            <button type="button" onClick={() => location.reload()}>
              Reload
            </button>
          </>
        ) : auth === undefined ? (
          <LoaderCircle className="spin" />
        ) : (
          <div className="hero">
            <h1>Welcome back</h1>
            {auth ? (
              <>
                {location.search.includes("denied") && (
                  <p>Sign-in failed or this account does not have access.</p>
                )}
                {page.startsWith("import/extension/") && (
                  <p>
                    After signing in, return to the source tab and click the
                    Recall button again.
                  </p>
                )}
                <a className="primary" href="/auth/login">
                  Continue with Google <ArrowRight />
                </a>
              </>
            ) : (
              <p>This private instance needs configuration before sign-in.</p>
            )}
          </div>
        )}
      </main>
    );
  const props = { data, run };
  const [view, filter, transfer] = (
    page || (data.ai ? "learn" : "today")
  ).split("/");
  const focus = view === "review" || view === "quiz";
  const plans = data.plans.slice(0, 4);
  const topics = data.topics
    .filter((t) => !plans.some((p) => p.topicId === t.id && p.topic === t.name))
    .slice(0, 5);
  return (
    <>
      {!focus && (
        <header className={collapsed ? "collapsed" : ""}>
          <div className="bar">
            <div className="side-top">
              <Brand />
              <button
                type="button"
                className="toggle-sidebar"
                aria-expanded={!collapsed}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                onClick={() => {
                  collapse(!collapsed);
                  try {
                    localStorage.setItem(
                      "recall.sidebar",
                      collapsed ? "open" : "closed",
                    );
                  } catch {}
                }}
              >
                <PanelLeft />
              </button>
            </div>
            <nav>
              {nav.map(([id, label, Icon]) =>
                id === "learn" && !data.ai ? null : (
                  <a
                    key={id}
                    title={label}
                    aria-label={label}
                    aria-current={
                      (view === "import" ? "library" : view) === id
                        ? "page"
                        : undefined
                    }
                    href={"#" + id}
                    className={"nav-" + id}
                  >
                    <Icon />
                    <span>{label}</span>
                    {id === "library" &&
                      data.cards.some((c) => c.status === "draft") && <i />}
                  </a>
                ),
              )}
            </nav>
            <div className="shortcuts">
              {plans.length > 0 && <a href="#library/plans">Learning plans</a>}
              {plans.map((p) => (
                <a
                  className="shortcut"
                  key={p.id}
                  title={p.topic}
                  aria-current={p.id === filter ? "page" : undefined}
                  href={"#learn/" + p.id}
                >
                  {p.topic}
                </a>
              ))}
              {topics.length > 0 && <a href="#library/topics">Topics</a>}
              {topics.map((t) => (
                <a
                  className="shortcut"
                  key={t.id}
                  title={t.name}
                  aria-current={t.id === transfer ? "page" : undefined}
                  href={"#library/topics/" + t.id}
                >
                  {t.name}
                </a>
              ))}
            </div>
          </div>
        </header>
      )}
      {message && (
        <aside role="alert">
          {message}
          {message.toLowerCase().includes("reload") && (
            <button
              type="button"
              className="link"
              onClick={() => location.reload()}
            >
              Reload
            </button>
          )}
          <button type="button" aria-label="Dismiss" onClick={() => notify("")}>
            <X />
          </button>
        </aside>
      )}
      {busy && loading !== "Replying…" && loading !== "Saving score…" && (
        <div
          role="status"
          className={loading === "Working…" ? "loading saving" : "loading"}
        >
          <LoaderCircle className="spin" />
          {loading}
        </div>
      )}
      <main
        key={page || view}
        className={focus ? "focus" : ""}
        aria-busy={busy}
      >
        {view === "learn" ? (
          <Learn key={filter} {...props} id={filter} busy={busy} />
        ) : view === "quiz" ? (
          <Quiz {...props} initialTopic={filter} />
        ) : view === "review" ? (
          <Review {...props} busy={busy} />
        ) : view === "library" ? (
          <Library key={page} {...props} filter={filter} sub={transfer} />
        ) : view === "progress" ? (
          <Progress data={data} />
        ) : view === "import" && filter === "extension" ? (
          <ChatImport key={transfer} {...props} id={transfer} />
        ) : view === "import" ? (
          <Import {...props} />
        ) : view === "settings" ? (
          <Preferences {...props} />
        ) : (
          <Today data={data} start={() => go("review")} />
        )}
      </main>
    </>
  );
}
