import { useState } from "react";
import { ChevronRight, Globe, LogOut, Smile, Trash2 } from "lucide-react";
import { profileText } from "../lib/profile";
import { BriefSettings } from "./daily-brief";
import { OwnerPasskey, UnlinkGoogle } from "./access";
import { SourceSettings, type SourceProps } from "./source-settings";

export function Settings({
  signedOut,
  ...sources
}: SourceProps & { signedOut: () => void }) {
  const { model, open, reload } = sources;
  const { settings, email } = model.data;
  const [logout, setLogout] = useState<"idle" | "busy" | "failed">("idle");
  async function signOut() {
    if (logout === "busy") return;
    setLogout("busy");
    try {
      // A form navigation can send Origin: null with our no-referrer policy.
      // Use the same kind of request as our other authenticated writes.
      const response = await fetch("/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json" },
      });
      if (response.ok && (await response.json()).signedOut === true) {
        signedOut();
        return;
      }
    } catch {
      // Keep this page available for a retry until the server confirms.
    }
    setLogout("failed");
  }
  return (
    <div className="settings">
      <h1>Settings</h1>
      <div className="settingsGrid">
        <SourceSettings {...sources} />
        <div>
          <h2>Preferences</h2>
          <section className="panel prefs preferenceList">
            {model.data.dailyBrief && (
              <BriefSettings status={model.data.dailyBrief} reload={reload} />
            )}
            <button
              type="button"
              className="preferenceRow"
              onClick={() => open("settings")}
            >
              <Globe />
              <span>
                Time zone, units &amp; profile
                <small>
                  {settings.zone.replaceAll("_", " ")} ·{" "}
                  {profileText(settings) || settings.weight}
                </small>
              </span>
              <ChevronRight />
            </button>
            <a href="#journal" className="preferenceRow">
              <Smile />
              <span>Mood history</span>
              <ChevronRight />
            </a>
            {(Object.keys(model.data.focus ?? {}).length > 0 ||
              Object.keys(model.data.workRatings ?? {}).length > 0) && (
              <button
                type="button"
                className="preferenceRow clearFocus"
                onClick={() => open({ focus: null })}
              >
                <Trash2 />
                <span>Clear focus history</span>
                <ChevronRight />
              </button>
            )}
          </section>
        </div>
        <div>
          <h2>Account</h2>
          <section className="panel prefs accountPrefs">
            <div className="row">
              <span>
                {email}
                <small>
                  {model.data.member
                    ? model.data.googleLinked
                      ? "Google and passkey"
                      : "Passkey"
                    : "Google account"}
                </small>
              </span>
              <button
                className="button subtle"
                type="button"
                onClick={signOut}
                disabled={logout === "busy"}
              >
                <LogOut />
                {logout === "busy" ? "Signing out…" : "Sign out"}
              </button>
            </div>
            {model.data.member &&
              model.data.googleLinked &&
              model.data.viewTag && (
                <UnlinkGoogle tag={model.data.viewTag} reload={reload} />
              )}
            {!model.data.member &&
              model.data.passkey &&
              model.data.viewTag &&
              model.data.secureSetup && (
                <OwnerPasskey tag={model.data.viewTag} />
              )}
          </section>
          {logout === "failed" && (
            <p role="alert" className="hint">
              Couldn’t confirm sign-out. Try again.
            </p>
          )}
          <div className="policyLinks">
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
          </div>
        </div>
      </div>
    </div>
  );
}
