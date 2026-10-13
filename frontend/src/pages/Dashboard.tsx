import { Button, ButtonGroup, Callout, Intent, Switch, Tag } from "@blueprintjs/core";
import { useState } from "react";
import { Link } from "react-router-dom";
import { BoolTag, ErrorState, KeyValueList, Kpi, LoadingState, Page, Panel, StatusDot, UpdatedAt } from "../components/ui";
import { apiGet, apiPost } from "../lib/api";
import { useSession } from "../lib/session";
import { dismissToast, showToast } from "../lib/toaster";
import type { Overview } from "../lib/types";
import { useApi } from "../lib/useApi";

const REFRESH_MS = 5000;

type GarminCommand = "start" | "stop" | "save" | "autojoin" | "stt_output";

interface GarminResult {
  message?: string;
  filename?: string;
  duration?: string;
}

const COMMAND_LABELS: Record<GarminCommand, string> = {
  start: "Start recording",
  stop: "Stop recording",
  save: "Save recording",
  autojoin: "Toggle auto-join",
  stt_output: "Toggle STT output",
};

export function Dashboard() {
  const session = useSession();
  const overview = useApi(() => apiGet<Overview>("/api/overview"), [], { refreshMs: REFRESH_MS });
  const [busy, setBusy] = useState<GarminCommand | "cleanup" | null>(null);

  async function runGarmin(command: GarminCommand) {
    setBusy(command);
    // Saving mixes and encodes the whole buffer and can take minutes.
    const progressKey =
      command === "save"
        ? await showToast({ message: "Saving recording - mixing and encoding audio…", icon: "floppy-disk", timeout: 0 })
        : undefined;
    try {
      const result = await apiPost<GarminResult>(`/garmin/${command}`);
      const detail = result.filename ? `${result.filename}${result.duration ? ` (${result.duration})` : ""}` : result.message;
      void showToast({ intent: Intent.SUCCESS, icon: "tick", message: detail ?? `${COMMAND_LABELS[command]}: done` });
    } catch (e) {
      void showToast({
        intent: Intent.DANGER,
        icon: "error",
        message: `${COMMAND_LABELS[command]} failed: ${e instanceof Error ? e.message : e}`,
        timeout: 8000,
      });
    } finally {
      if (progressKey) void dismissToast(progressKey);
      setBusy(null);
      void overview.reload();
    }
  }

  async function runCleanup() {
    setBusy("cleanup");
    try {
      const result = await apiPost<{ message: string }>("/cleanup/run");
      void showToast({ intent: Intent.SUCCESS, icon: "trash", message: result.message });
    } catch (e) {
      void showToast({ intent: Intent.DANGER, icon: "error", message: `Cleanup failed: ${e instanceof Error ? e.message : e}` });
    } finally {
      setBusy(null);
      void overview.reload();
    }
  }

  if (!overview.data) {
    return (
      <Page eyebrow="Operations" title="Overview">
        {overview.error ? <ErrorState error={overview.error} onRetry={overview.reload} /> : <LoadingState />}
      </Page>
    );
  }

  const { status, uptime, bot_ready, latency_ms } = overview.data;
  const garmin = status.garmin_health;
  const { aligned_recordings: aligned, garmin_output: garminFiles } = status.cleanup_stats;
  const totalMb = (aligned.total_size_mb || 0) + (garminFiles.total_size_mb || 0);
  const errorCount = Number.parseInt(garmin.errors, 10) || 0;

  return (
    <Page
      eyebrow="Operations"
      title="Overview"
      actions={
        <>
          <UpdatedAt at={overview.updatedAt} loading={overview.loading} />
          <Button icon="refresh" variant="minimal" onClick={overview.reload} aria-label="Refresh now" />
        </>
      }
    >
      {overview.error && (
        <Callout intent={Intent.WARNING} icon="offline" style={{ marginBottom: 12 }}>
          Live refresh failed: {overview.error.message}. Showing the last known state.
        </Callout>
      )}

      <div className="g-grid g-kpis">
        <Kpi
          label="Bot"
          icon="pulse"
          intent={bot_ready ? "success" : "danger"}
          value={
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <StatusDot state={bot_ready ? "ok" : "danger"} live={bot_ready} />
              {bot_ready ? "ONLINE" : "OFFLINE"}
            </span>
          }
          sub={latency_ms !== null ? `Gateway latency ${latency_ms} ms` : "No gateway connection"}
        />
        <Kpi label="Uptime" icon="time" value={uptime} sub={`py-cord ${session.pycord_version}`} />
        <Kpi label="Users in voice" icon="people" intent="primary" value={status.online_users} sub="Across all voice channels" />
        <Kpi
          label="Voice events"
          icon="history"
          value={status.voice_events.toLocaleString()}
          sub={session.can_join_logs ? <Link to="/logs">Open join logs</Link> : "Logged joins, switches, leaves"}
        />
        <Kpi
          label="Recordings"
          icon="headset"
          value={status.recordings}
          sub={session.can_recordings ? <Link to="/recordings">Browse recordings</Link> : "MP3 files on disk"}
        />
      </div>

      <div className="g-grid g-cols-2">
        <Panel
          title="Garmin recorder"
          icon="record"
          actions={
            garmin.recording ? (
              <Tag intent={Intent.DANGER} minimal className="g-mono" icon={<StatusDot state="danger" live />}>
                RECORDING
              </Tag>
            ) : (
              <Tag minimal className="g-mono">IDLE</Tag>
            )
          }
        >
          {session.can_recordings ? (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 16, marginBottom: 12 }}>
              <ButtonGroup>
                <Button icon="play" text="Start" loading={busy === "start"} disabled={busy !== null || garmin.recording} onClick={() => runGarmin("start")} />
                <Button icon="stop" text="Stop" loading={busy === "stop"} disabled={busy !== null || !garmin.recording} onClick={() => runGarmin("stop")} />
                <Button icon="floppy-disk" text="Save" intent={Intent.PRIMARY} loading={busy === "save"} disabled={busy !== null || !garmin.recording} onClick={() => runGarmin("save")} />
              </ButtonGroup>
              <Switch
                checked={garmin.autojoin}
                disabled={busy !== null}
                label="Auto-join"
                style={{ margin: 0 }}
                onChange={() => runGarmin("autojoin")}
              />
              <Switch
                checked={Boolean(garmin.stt_output)}
                disabled={busy !== null}
                label="STT output"
                style={{ margin: 0 }}
                onChange={() => runGarmin("stt_output")}
              />
            </div>
          ) : (
            <Callout icon="lock" style={{ marginBottom: 12 }}>
              Recording control needs the recordings group.
            </Callout>
          )}
          <KeyValueList
            items={[
              ["Duration", garmin.duration],
              ["Buffer", garmin.buffer],
              [
                "Errors",
                <span style={{ color: errorCount > 0 ? "var(--g-warn)" : undefined }}>{garmin.errors}</span>,
              ],
              ["Processing", garmin.processing],
              ["Auto-join", <BoolTag value={garmin.autojoin} />],
              ["STT output", <BoolTag value={garmin.stt_output} />],
            ]}
          />
        </Panel>

        <Panel
          title="Storage"
          icon="database"
          actions={
            session.can_bot_control && (
              <Button
                size="small"
                icon="trash"
                text="Run cleanup"
                variant="minimal"
                loading={busy === "cleanup"}
                disabled={busy !== null}
                onClick={runCleanup}
              />
            )
          }
        >
          <KeyValueList
            items={[
              ["Garmin output files", garminFiles.exists ? garminFiles.file_count : "-"],
              ["Garmin output size", garminFiles.exists ? `${garminFiles.total_size_mb.toFixed(1)} MB` : "-"],
              ["Aligned files", aligned.exists ? aligned.file_count : "-"],
              ["Aligned size", aligned.exists ? `${aligned.total_size_mb.toFixed(1)} MB` : "-"],
              ["Total", `${totalMb.toFixed(1)} MB`],
            ]}
          />
          <p className="g-meta" style={{ marginTop: 12, marginBottom: 0 }}>
            Old recordings are removed automatically every 6 h according to the retention set in Settings.
          </p>
        </Panel>
      </div>
    </Page>
  );
}
