import { Alert, Button, Callout, FormGroup, HTMLSelect, InputGroup, Intent, Switch, Tag } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/core";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ErrorState, LoadingState, Page, Panel } from "../components/ui";
import { apiGet, apiPost } from "../lib/api";
import { useSession } from "../lib/session";
import { showToast } from "../lib/toaster";
import type { SettingsResponse } from "../lib/types";
import { useApi } from "../lib/useApi";
import "./Settings.css";

type Values = Record<string, string>;

type FieldKind =
  | { type: "bool" }
  | { type: "text"; placeholder?: string }
  | { type: "id" } // single Discord ID, kept as string
  | { type: "ids" } // comma-separated Discord IDs
  | { type: "int"; min: number; max?: number }
  | { type: "select"; options: string[] }
  | { type: "vosk" };

interface Field {
  key: string;
  label: string;
  kind: FieldKind;
  help?: ReactNode;
  mono?: boolean;
}

interface Section {
  id: string;
  title: string;
  icon: IconName;
  intro?: ReactNode;
  fields: Field[];
}

const LOG_LEVELS = ["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"];

const SECTIONS: Section[] = [
  {
    id: "general",
    title: "General",
    icon: "cog",
    fields: [
      { key: "app_testing_mode", label: "App testing mode", kind: { type: "bool" }, help: "Redirects join logs and bot logs to the testing channel." },
      { key: "log_level", label: "Log level", kind: { type: "select", options: LOG_LEVELS } },
      {
        key: "discord_log_level",
        label: "Discord log level",
        kind: { type: "select", options: LOG_LEVELS },
        help: "Controls logging level for discord.* packages (gateway, http, etc.)",
      },
    ],
  },
  {
    id: "garmin",
    title: "Garmin recorder",
    icon: "record",
    fields: [
      { key: "stt_enabled", label: "STT enabled", kind: { type: "bool" } },
      { key: "stt_engine", label: "STT engine", kind: { type: "select", options: ["google", "vosk"] } },
      { key: "vosk_model_path", label: "Vosk model path", kind: { type: "vosk" }, mono: true },
      { key: "garmin_auto_join_enabled", label: "Garmin auto join enabled", kind: { type: "bool" } },
      { key: "garmin_auto_join_channels", label: "Garmin auto join channels (comma-separated IDs)", kind: { type: "ids" } },
      { key: "garmin_record_seconds", label: "Garmin record seconds", kind: { type: "int", min: 1 } },
      { key: "garmin_max_recording_duration", label: "Garmin max recording duration (seconds)", kind: { type: "int", min: 1 } },
      {
        key: "garmin_stt_output_enabled",
        label: "Garmin STT output enabled",
        kind: { type: "bool" },
        help: "When enabled, STT (Speech-to-Text) results will be logged to the console.",
      },
      {
        key: "garmin_silence_compression_enabled",
        label: "Silence compression enabled",
        kind: { type: "bool" },
        help: "When enabled, applies advanced silence compression to recordings. When disabled, files are simply copied to garmin-output.",
      },
      {
        key: "temp_dave_fix",
        label: "Temp DAVE fix (disable recording)",
        kind: { type: "bool" },
        help: (
          <>
            Discord&apos;s DAVE (End-to-End Encryption) currently breaks voice reception (pycord #3139), which crashes the bot when
            it tries to record and makes it leave the channel. When <strong>on</strong>, the bot joins voice channels WITHOUT recording,
            so it stays connected. Turn this off again once recording works with DAVE.
          </>
        ),
      },
    ],
  },
  {
    id: "cleanup",
    title: "Audio cleanup",
    icon: "trash",
    fields: [
      {
        key: "cleanup_aligned_recordings_hours",
        label: "Aligned recordings retention (hours)",
        kind: { type: "int", min: 1, max: 8760 },
        help: "Files in data/aligned-recordings older than this will be automatically deleted. Default: 48 hours (2 days).",
      },
      {
        key: "cleanup_garmin_output_hours",
        label: "Garmin output retention (hours)",
        kind: { type: "int", min: 1, max: 8760 },
        help: "Files in data/garmin-output older than this will be automatically deleted. Default: 72 hours (3 days).",
      },
    ],
  },
  {
    id: "timers",
    title: "Timers",
    icon: "time",
    fields: [
      {
        key: "purge_older_than_days",
        label: "Purge messages older than (days)",
        kind: { type: "int", min: 1, max: 14 },
        help: "Discord API limits bulk deletion to messages not older than 14 days.",
      },
      { key: "join_message_timer_enabled", label: "Join message timer enabled", kind: { type: "bool" } },
      { key: "join_message_timer_minutes", label: "Join message timer (minutes)", kind: { type: "int", min: 1 } },
      { key: "afk_timer_minutes", label: "AFK timer (minutes)", kind: { type: "int", min: 1 } },
    ],
  },
  {
    id: "access",
    title: "Access control",
    icon: "shield",
    // intro is rendered by the section itself (needs the detected session)
    fields: [
      {
        key: "access_group",
        label: "General access to the application",
        kind: { type: "text", placeholder: "discord_User+, discord_Moderator, discord_Administrator" },
        help: (
          <>
            Required for every page, and all that the dashboard and <strong>Voice Statistics</strong> need. List <strong>every</strong>{" "}
            group that should get in, admins and moderators included. Empty = open to anyone Authentik lets through.
          </>
        ),
      },
      {
        key: "join_logs_group",
        label: "Join logs",
        kind: { type: "text", placeholder: "discord_Moderator, discord_Administrator" },
        help: "Guards the raw join/leave log with individual user IDs and timestamps.",
      },
      { key: "settings_group", label: "Settings", kind: { type: "text", placeholder: "discord_Administrator" }, help: "Guards this settings page." },
      {
        key: "bot_control_group",
        label: "Bot control",
        kind: { type: "text", placeholder: "discord_Administrator" },
        help: "Guards restarting the bot and triggering the manual audio cleanup.",
      },
      {
        key: "recordings_group",
        label: "Recordings",
        kind: { type: "text", placeholder: "discord_Moderator, discord_Administrator" },
        help: "Guards the recordings list, downloads and the Garmin start/stop/save controls. Add the admin group here as well if admins should reach it.",
      },
    ],
  },
  {
    id: "channels",
    title: "Channel IDs",
    icon: "properties",
    fields: [
      { key: "hidden_channels", label: "Hidden channels (comma-separated IDs)", kind: { type: "ids" } },
      { key: "join_logs_id", label: "Join logs channel ID", kind: { type: "id" } },
      { key: "bot_logs_id", label: "Bot logs channel ID", kind: { type: "id" } },
      {
        key: "testing_channel_id",
        label: "Testing channel ID",
        kind: { type: "id" },
        help: "Channel ID used when testing mode is active. This channel will receive all bot logs and join logs during testing.",
      },
      { key: "techsupport_channel_id", label: "Tech support channel ID (forum)", kind: { type: "id" } },
      { key: "afk_channel_id", label: "AFK channel ID", kind: { type: "id" } },
    ],
  },
];

const ALL_FIELDS = SECTIONS.flatMap((s) => s.fields);
const FIELD_LABEL = Object.fromEntries(ALL_FIELDS.map((f) => [f.key, f.label]));

function validate(field: Field, value: string): string | undefined {
  const v = value.trim();
  switch (field.kind.type) {
    case "id":
      return /^\d*$/.test(v) ? undefined : "Digits only - a Discord ID, or empty to unset.";
    case "ids":
      return /^(\d+(\s*,\s*\d+)*)?\s*,?$/.test(v) ? undefined : "Comma-separated Discord IDs (digits only).";
    case "int": {
      if (!/^\d+$/.test(v)) return "Enter a whole number.";
      const n = Number(v);
      const { min, max } = field.kind;
      if (n < min || (max !== undefined && n > max)) return max !== undefined ? `Must be between ${min} and ${max}.` : `Must be at least ${min}.`;
      return undefined;
    }
    default:
      return undefined;
  }
}

function FieldRow(props: {
  field: Field;
  value: string;
  original: string;
  voskModels: string[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { field, value, original, voskModels, disabled } = props;
  const dirty = value !== original;
  const error = validate(field, value);
  const kind = field.kind;

  let control: ReactNode;
  switch (kind.type) {
    case "bool":
      control = (
        <Switch
          checked={value === "true"}
          disabled={disabled}
          label={value === "true" ? "On" : "Off"}
          style={{ margin: 0 }}
          onChange={(e) => props.onChange(e.currentTarget.checked ? "true" : "false")}
        />
      );
      break;
    case "select":
      control = (
        <HTMLSelect
          fill
          disabled={disabled}
          value={value}
          options={kind.options.map((o) => ({ value: o, label: o.toUpperCase() === o ? o : o[0].toUpperCase() + o.slice(1) }))}
          onChange={(e) => props.onChange(e.currentTarget.value)}
        />
      );
      break;
    case "vosk": {
      const models = voskModels.length ? [...voskModels] : [original || "data/assets/models/vosk-model-small-de-0.15/"];
      // Keep the stored value selectable even if its directory has disappeared.
      if (value && !models.includes(value)) models.unshift(value);
      control = (
        <>
          <HTMLSelect fill disabled={disabled} value={value} options={models} onChange={(e) => props.onChange(e.currentTarget.value)} />
          {!voskModels.length && (
            <p className="g-field-help">No Vosk models found in data/assets/models/ directory. Please add models to enable this feature.</p>
          )}
        </>
      );
      break;
    }
    case "int":
      control = (
        <InputGroup
          type="text"
          inputMode="numeric"
          className="g-mono"
          disabled={disabled}
          value={value}
          intent={error ? Intent.DANGER : Intent.NONE}
          onChange={(e) => props.onChange(e.currentTarget.value)}
        />
      );
      break;
    default:
      control = (
        <InputGroup
          type="text"
          className={kind.type === "text" ? undefined : "g-mono"}
          disabled={disabled}
          value={value}
          placeholder={kind.type === "text" ? kind.placeholder : undefined}
          intent={error ? Intent.DANGER : Intent.NONE}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => props.onChange(e.currentTarget.value)}
        />
      );
  }

  const hint = kind.type === "int" ? (kind.max !== undefined ? `${kind.min} - ${kind.max}` : `min ${kind.min}`) : undefined;

  return (
    <div className={`g-field ${dirty ? "is-dirty" : ""}`}>
      <FormGroup
        label={
          <span className="g-field-label">
            {field.label}
            {dirty && (
              <Tag minimal intent={Intent.WARNING} className="g-mono">
                CHANGED
              </Tag>
            )}
          </span>
        }
        labelFor={field.key}
        helperText={error}
        intent={error ? Intent.DANGER : Intent.NONE}
        labelInfo={hint ? <span className="g-mono">{hint}</span> : undefined}
      >
        <div className="g-field-control" id={field.key}>
          {control}
        </div>
      </FormGroup>
      {field.help && <p className="g-field-help">{field.help}</p>}
    </div>
  );
}

function AccessIntro(props: { groups: string[] | null; user: string }) {
  return (
    <>
      <Callout icon="info-sign" style={{ marginBottom: 12 }}>
        <p style={{ marginTop: 0 }}>
          Restrict parts of this dashboard to Authentik groups. Names must match exactly what Authentik sends in{" "}
          <code>X-authentik-groups</code>. <strong>Enter several groups separated by commas - holding any one of them grants access.</strong>
        </p>
        <p>
          Groups are <em>not</em> hierarchical: someone in <code>discord_Administrator</code> is usually not also in{" "}
          <code>discord_User+</code>, so every group that should reach an area has to be listed there. In particular, list the admin and
          moderator groups under general access too, or they lose access to the whole dashboard.
        </p>
        <p style={{ marginBottom: 0 }}>
          <strong>Leave a field empty to leave that area open to everyone.</strong> Requests without the header (local access, not through
          the proxy) are always allowed, so a misconfiguration here cannot lock you out permanently.
        </p>
      </Callout>
      <Callout icon="user" title="Your current session (as reported by Authentik)" style={{ marginBottom: 12 }}>
        {props.groups && props.groups.length ? (
          <>
            <div>
              User: <code>{props.user || "unknown"}</code>
            </div>
            <div style={{ marginTop: 6 }}>
              Groups:{" "}
              {props.groups.map((g) => (
                <Tag key={g} minimal className="g-mono" style={{ margin: "0 4px 4px 0" }}>
                  {g}
                </Tag>
              ))}
            </div>
          </>
        ) : (
          <>
            No <code>X-authentik-groups</code> header on this request - you are reaching the app directly rather than through the proxy.
            Access checks are skipped.
          </>
        )}
      </Callout>
    </>
  );
}

export function Settings() {
  const session = useSession();
  const navigate = useNavigate();
  const settings = useApi(() => apiGet<SettingsResponse>("/api/settings"), []);
  const [draft, setDraft] = useState<Values>({});
  const [saved, setSaved] = useState<Values>({});
  const [saving, setSaving] = useState(false);
  const [section, setSection] = useState(SECTIONS[0].id);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const leavingRef = useRef(false);
  // Extra metadata comes from the last response (also after a save).
  const [meta, setMeta] = useState<SettingsResponse>();

  const adopt = useCallback((response: SettingsResponse) => {
    setSaved(response.values);
    setDraft(response.values);
    setMeta(response);
  }, []);

  // First load only; later reloads go through adopt() so edits are never clobbered.
  useEffect(() => {
    if (settings.data && !meta) adopt(settings.data);
  }, [settings.data, meta, adopt]);

  const dirtyKeys = useMemo(() => Object.keys(draft).filter((k) => draft[k] !== saved[k]), [draft, saved]);
  const dirty = dirtyKeys.length > 0;
  const errors = useMemo(
    () => ALL_FIELDS.filter((f) => f.key in draft && validate(f, draft[f.key]) !== undefined).map((f) => f.key),
    [draft],
  );

  // Warn on reload / tab close.
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      if (leavingRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  // BrowserRouter has no navigation blocker, so intercept in-app link clicks.
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target === "_blank" || anchor.origin !== window.location.origin) return;
      const href = anchor.pathname + anchor.search + anchor.hash;
      if (anchor.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      setLeaveTo(href);
    };
    document.addEventListener("click", handler, true);
    return () => document.removeEventListener("click", handler, true);
  }, [dirty]);

  if (!meta) {
    return (
      <Page eyebrow="Configuration" title="Settings">
        {settings.error ? <ErrorState error={settings.error} onRetry={settings.reload} /> : <LoadingState />}
      </Page>
    );
  }

  async function save() {
    setSaving(true);
    try {
      const response = await apiPost<SettingsResponse>("/api/settings", draft);
      adopt(response);
      void showToast({ intent: Intent.SUCCESS, icon: "tick", message: response.message ?? "Settings saved.", timeout: 8000 });
    } catch (e) {
      void showToast({
        intent: Intent.DANGER,
        icon: "error",
        message: e instanceof Error ? e.message : "Saving failed.",
        timeout: 10000,
      });
    } finally {
      setSaving(false);
    }
  }

  async function restart() {
    setConfirmRestart(false);
    setRestarting(true);
    try {
      const response = await apiPost<{ message: string }>("/api/restart");
      void showToast({ intent: Intent.SUCCESS, icon: "refresh", message: response.message, timeout: 10000 });
    } catch (e) {
      void showToast({ intent: Intent.DANGER, icon: "error", message: e instanceof Error ? e.message : "Restart failed.", timeout: 10000 });
    } finally {
      setRestarting(false);
    }
  }

  const active = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
  const dirtyIn = (s: Section) => s.fields.filter((f) => dirtyKeys.includes(f.key)).length;

  return (
    <Page
      eyebrow="Configuration"
      title="Settings"
      actions={
        <>
          <Tag minimal className="g-mono" icon="key">
            Bot token {meta.token_display}
          </Tag>
          {session.can_bot_control && (
            <Button icon="refresh" text="Restart bot" intent={Intent.DANGER} variant="outlined" size="small" loading={restarting} onClick={() => setConfirmRestart(true)} />
          )}
        </>
      }
    >
      <div className="g-settings">
        <nav className="g-settings-nav" aria-label="Settings sections">
          {SECTIONS.map((s) => {
            const n = dirtyIn(s);
            return (
              <button key={s.id} type="button" className={s.id === active.id ? "is-active" : ""} onClick={() => setSection(s.id)}>
                {s.title}
                {n > 0 && (
                  <Tag minimal round intent={Intent.WARNING} className="g-count g-mono">
                    {n}
                  </Tag>
                )}
              </button>
            );
          })}
        </nav>

        <div style={{ minWidth: 0 }}>
          <Panel title={active.title} icon={active.icon}>
            {active.id === "access" && <AccessIntro groups={meta.detected_groups} user={meta.detected_user} />}
            {active.id === "garmin" && (
              <Callout icon="warning-sign" intent={draft.temp_dave_fix === "true" ? Intent.WARNING : Intent.NONE} style={{ marginBottom: 12 }}>
                Voice recording is {draft.temp_dave_fix === "true" ? "currently disabled by the Temp DAVE fix" : "enabled"}.
              </Callout>
            )}
            {active.fields.map((field) => (
              <FieldRow
                key={field.key}
                field={field}
                value={draft[field.key] ?? ""}
                original={saved[field.key] ?? ""}
                voskModels={meta.vosk_models}
                disabled={saving}
                onChange={(value) => setDraft((d) => ({ ...d, [field.key]: value }))}
              />
            ))}
            {active.id === "cleanup" && (
              <div className="g-field">
                <p className="g-field-help" style={{ marginTop: 0 }}>
                  {session.can_bot_control
                    ? "Run the cleanup now from Overview, Storage panel. Saved retention values apply to both the scheduled and the manual run."
                    : "Running the cleanup manually needs the Bot control group. The scheduled cleanup keeps running regardless."}
                </p>
              </div>
            )}
          </Panel>

          <div className="g-savebar">
            <Button icon="floppy-disk" text="Save settings" intent={Intent.PRIMARY} loading={saving} disabled={!dirty || errors.length > 0} onClick={save} />
            <Button text="Discard changes" variant="minimal" disabled={!dirty || saving} onClick={() => setConfirmDiscard(true)} />
            <span className="g-grow g-meta">
              {errors.length > 0
                ? `FIX ${errors.length} INVALID FIELD${errors.length > 1 ? "S" : ""}: ${errors.map((k) => FIELD_LABEL[k]).join(", ").toUpperCase()}`
                : dirty
                  ? `${dirtyKeys.length} UNSAVED CHANGE${dirtyKeys.length > 1 ? "S" : ""}: ${dirtyKeys.map((k) => FIELD_LABEL[k] ?? k).join(", ").toUpperCase()}`
                  : "NO CHANGES"}
            </span>
          </div>
        </div>
      </div>

      <Alert
        isOpen={confirmRestart}
        intent={Intent.DANGER}
        icon="refresh"
        confirmButtonText="Restart bot"
        cancelButtonText="Cancel"
        onConfirm={restart}
        onCancel={() => setConfirmRestart(false)}
      >
        <p>
          Restart the bot now? The bot disconnects from Discord and comes back a few seconds later. Any running recording is stopped.
          {dirty && " Unsaved settings changes stay unsaved."}
        </p>
      </Alert>
      <Alert
        isOpen={confirmDiscard}
        intent={Intent.WARNING}
        icon="undo"
        confirmButtonText="Discard"
        cancelButtonText="Keep editing"
        onConfirm={() => {
          setDraft(saved);
          setConfirmDiscard(false);
        }}
        onCancel={() => setConfirmDiscard(false)}
      >
        <p>Discard all {dirtyKeys.length} unsaved change(s)?</p>
      </Alert>
      <Alert
        isOpen={leaveTo !== null}
        intent={Intent.WARNING}
        icon="warning-sign"
        confirmButtonText="Leave without saving"
        cancelButtonText="Stay"
        onConfirm={() => {
          const to = leaveTo!;
          setLeaveTo(null);
          setDraft(saved);
          if (to === "/v2" || to.startsWith("/v2/")) {
            navigate(to.replace(/^\/v2/, "") || "/");
          } else {
            // Outside the app, e.g. "Classic UI": a full page load, without
            // the beforeunload prompt asking the same question again.
            leavingRef.current = true;
            window.location.assign(to);
          }
        }}
        onCancel={() => setLeaveTo(null)}
      >
        <p>You have {dirtyKeys.length} unsaved settings change(s). Leave this page and lose them?</p>
      </Alert>
    </Page>
  );
}
