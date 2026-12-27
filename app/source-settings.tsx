import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Link2Off,
  RefreshCw,
  Smartphone,
  Trash2,
  Upload,
} from "lucide-react";
import { dayAt, prettyDate } from "../lib/calendar";
import { latestHabitDay } from "../lib/habitkit";
import { collectionNames } from "../lib/ring";
import type { Signal } from "../lib/signals";
import type { Provider, SourceStatus } from "../lib/types";
import { ago, names, providers, type Controls } from "./client";
import type { BackupCheck, FolderLink } from "./folder";
import { HabitKitSync } from "./habitkit-sync";
import { SourceMark } from "./shared";
import { Delivery } from "./live";

const descriptions = {
  oura: "Sleep, recovery & activity",
  hevy: "Workouts, sets & weights",
  habitkit: "Habits & daily totals",
};
export type SourceProps = Pick<
  Controls,
  "model" | "trend" | "sync" | "busy" | "reload" | "open"
> & {
  folder?: FolderLink;
  backupCheck?: BackupCheck;
  unlink: () => void;
};
function RingCoverage({ model, trend }: Pick<Controls, "model" | "trend">) {
  const [expanded, setExpanded] = useState(false);
  const { ring } = model.data;
  const dates = Object.keys(ring).sort();
  const signals = model.available.filter((m) => m.group === "Oura");
  if (!signals.length) return null;
  return (
    <details
      className="sourceCoverage"
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>
        {signals.length} metrics · {prettyDate(dates[0], "long")} –{" "}
        {prettyDate(dates[dates.length - 1], "long")}
      </summary>
      {expanded && (
        <div>
          {signals.map((m) => {
            const observed = dates.filter((date) =>
              m.id.startsWith("activity:")
                ? m.values[date] > 0
                : ring[date][m.id as Signal] != null,
            );
            return (
              <button
                type="button"
                key={m.id}
                onClick={() => trend(m.id, observed.at(-1) ?? model.today)}
              >
                <span>{m.name}</span>
                <span>
                  {observed.length.toLocaleString()} <ChevronRight />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </details>
  );
}
function sourceUpdate(
  provider: Provider,
  status: SourceStatus,
  zone: string,
  backup: BackupCheck | undefined,
  busy: string,
) {
  if (backup === "permission") return "Folder access needed. Choose Refresh.";
  if (backup === "review") return "Backup differs. Check it in Update import.";
  if (backup === "error") return "Last backup check failed. Try Refresh.";
  if (backup) {
    const checked = `Checked ${ago(backup.at)}`;
    if (!backup.backupAt) return checked;
    const saved = new Date(backup.backupAt).toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: zone,
    });
    return `Backup from ${saved} · ${checked}`;
  }
  if (!status.connected && provider === "hevy" && status.synced)
    return `File imported ${ago(status.synced)}`;
  if (!status.connected && status.archiveAt)
    return `Imported ${ago(status.archiveAt)}`;
  if (status.synced)
    return (
      (provider === "oura"
        ? "Loaded "
        : provider === "hevy"
          ? "Checked "
          : "Updated ") + ago(status.synced)
    );
  return provider === "oura" && busy === "oura"
    ? "Loading readings…"
    : "Awaiting first refresh";
}

function missingStress(status: SourceStatus) {
  return status.loaded && !status.loaded.includes(collectionNames.daily_stress);
}

function OuraDetails({
  model,
  trend,
  busy,
  sync,
  status,
}: Pick<SourceProps, "model" | "trend" | "busy" | "sync"> & {
  status: SourceStatus;
}) {
  return (
    <>
      {status.loaded &&
        !status.loaded.includes(collectionNames.workout) &&
        !status.unavailable?.includes(collectionNames.workout) && (
          <small className="sourceNote">
            Reconnect with Workouts to see activities.
          </small>
        )}
      {status.activities &&
        !status.unavailable?.includes(collectionNames.workout) && (
          <small className="sourceNote">
            {status.activities.length === 1
              ? "1 activity loaded"
              : `${status.activities.length.toLocaleString()} activities loaded`}
          </small>
        )}
      {status.unavailable?.length ? (
        <small className="sourceWarning">
          {status.unavailable.join(", ")} unavailable. Check Oura permissions.
        </small>
      ) : (
        missingStress(status) && (
          <small className="sourceWarning">
            Reconnect with Stress enabled to include stress and recovery.
          </small>
        )
      )}
      {status.pulse === "failed" && (
        <small className="sourceWarning">
          Heart rate unavailable. Refresh to retry.
        </small>
      )}
      {status.pulse === "loading" && (
        <small className="sourceNote" role="status">
          {status.pulseTo
            ? "Loading heart rate history through " +
              prettyDate(status.pulseTo, "long") +
              "…"
            : "Loading heart rate samples…"}
        </small>
      )}
      <RingCoverage model={model} trend={trend} />
      {status.connected && !status.full && (
        <button
          className="link secondary"
          type="button"
          disabled={!!busy}
          onClick={() => sync("oura", true)}
        >
          Load full history <RefreshCw />
        </button>
      )}
    </>
  );
}

function sourceSummary(provider: Provider, model: SourceProps["model"]) {
  const { settings, habits, workouts, ring } = model.data;
  function describe(n: number, unit: string, last?: string) {
    const count = `${n.toLocaleString()} ${unit}${n === 1 ? "" : "s"}`;
    if (!last) return count;
    const sameYear = last.slice(0, 4) === model.today.slice(0, 4);
    return `${count} · Latest ${prettyDate(last, sameYear ? "short" : "long")}`;
  }
  switch (provider) {
    case "oura": {
      const days = Object.keys(ring).sort();
      return describe(days.length, "day", days.at(-1));
    }
    case "hevy":
      return describe(
        workouts.length,
        "workout",
        workouts[0] && dayAt(workouts[0].start, settings.zone),
      );
    case "habitkit":
      return describe(habits.length, "habit", latestHabitDay(habits));
  }
}

function SourceRow({
  provider,
  openPhone,
  ...props
}: SourceProps & { provider: Provider; openPhone: () => void }) {
  const { model, open, busy, backupCheck, unlink, sync, folder, reload } =
    props;
  const status = model.data.sources[provider];
  const linked = provider === "habitkit" && !!folder;
  const phone = provider === "habitkit" ? model.data.habitkitSync : undefined;
  const showPhone =
    provider === "habitkit" &&
    (phone !== undefined || model.data.habitkitShortcut);
  const archive = provider === "oura" && (
    <div className="updatesLine archiveAction">
      <button
        type="button"
        className="link"
        disabled={!!busy}
        onClick={() => open("archive")}
      >
        {status?.archiveDays ? "Manage Oura export" : "Import Oura export"}{" "}
        <Upload />
      </button>
      {status?.archiveDays ? (
        <small>{status.archiveDays.toLocaleString()} days from files</small>
      ) : null}
    </div>
  );
  if (!status)
    return (
      <div className="sourceSettings">
        <div className="source">
          <SourceMark source={provider} />
          <span className="sourceTitle">
            {names[provider]}
            <small>
              {phone ? "Waiting for first backup" : descriptions[provider]}
            </small>
          </span>
          <button
            type="button"
            className="button subtle"
            disabled={!!busy}
            onClick={showPhone ? openPhone : () => open(provider)}
          >
            {showPhone
              ? "iPhone sync"
              : provider === "habitkit"
                ? "Import JSON"
                : "Connect"}
          </button>
        </div>
        {showPhone && (
          <div className="updatesLine archiveAction">
            <button
              type="button"
              className="link"
              disabled={!!busy}
              onClick={() => open("habitkit")}
            >
              Import JSON <Upload />
            </button>
          </div>
        )}
        {archive}
      </div>
    );
  const update = sourceUpdate(
    provider,
    status,
    model.data.settings.zone,
    linked ? backupCheck : undefined,
    busy,
  );
  const warning =
    linked && typeof backupCheck === "string"
      ? update
      : status.unavailable?.length ||
          status.pulse === "failed" ||
          missingStress(status)
        ? "Some readings unavailable"
        : undefined;
  const connection = phone?.backup
    ? "iPhone sync"
    : linked
      ? folder.onOpen
        ? "Auto-import on"
        : "Folder linked"
      : provider === "habitkit" || !status.connected
        ? "Imported"
        : "Connected";
  return (
    <details className="sourceSettings">
      <summary className="source">
        <SourceMark source={provider} />
        <span className="sourceTitle">
          {names[provider]}
          <span className="connected">
            <Check />
            {connection}
          </span>
          {warning ? (
            <small className="sourceWarning">{warning}</small>
          ) : (
            <small>{sourceSummary(provider, model)}</small>
          )}
        </span>
        <ChevronDown />
      </summary>
      <div className="sourceDetails">
        {warning !== update && (
          <small
            title={
              status.synced ? new Date(status.synced).toLocaleString() : ""
            }
          >
            {update}
          </small>
        )}
        <div className="sourceActions">
          {status.connected && (provider !== "habitkit" || linked) && (
            <button
              className="button subtle"
              disabled={!!busy}
              type="button"
              onClick={() => sync(provider)}
            >
              <RefreshCw className={busy === provider ? "spin" : ""} />
              Refresh
            </button>
          )}
          <button
            disabled={!!busy}
            type="button"
            className="button subtle"
            onClick={() => open(provider)}
          >
            {provider === "habitkit" ||
            (provider === "hevy" && !status.connected)
              ? "Update import"
              : status.connected
                ? "Reconnect"
                : "Connect"}
          </button>
          <button
            disabled={!!busy}
            className="icon danger"
            type="button"
            aria-label={`Remove ${names[provider]}`}
            onClick={() => open({ remove: provider })}
          >
            <Trash2 />
          </button>
        </div>
        {provider === "oura" && <OuraDetails {...props} status={status} />}
        {archive}
        {model.data.delivery && status.connected && provider !== "habitkit" && (
          <Delivery provider={provider} status={status} reload={reload} />
        )}
        {showPhone && (
          <div className="updatesLine">
            <button
              type="button"
              className="link"
              disabled={!!busy}
              onClick={openPhone}
            >
              {phone ? "Manage iPhone sync" : "Set up iPhone sync"}{" "}
              <Smartphone />
            </button>
            {phone && !phone.backup && <small>Waiting for first backup</small>}
          </div>
        )}
        {linked && (
          <button
            className="link secondary"
            type="button"
            disabled={!!busy}
            onClick={unlink}
          >
            Unlink local folder <Link2Off />
          </button>
        )}
      </div>
    </details>
  );
}
export function SourceSettings(props: SourceProps) {
  const [phoneOpen, setPhoneOpen] = useState(
    () => location.hash === "#settings/habitkit",
  );
  return (
    <div>
      <h2>Data sources</h2>
      <section className="panel sources">
        {providers.map((provider) => (
          <SourceRow
            key={provider}
            provider={provider}
            openPhone={() => setPhoneOpen(true)}
            {...props}
          />
        ))}
      </section>
      {phoneOpen &&
        (props.model.data.habitkitShortcut ||
          props.model.data.habitkitSync) && (
          <HabitKitSync
            data={props.model.data}
            reload={props.reload}
            close={() => {
              setPhoneOpen(false);
              if (location.hash === "#settings/habitkit")
                history.replaceState(null, "", "/#settings");
            }}
          />
        )}
    </div>
  );
}
