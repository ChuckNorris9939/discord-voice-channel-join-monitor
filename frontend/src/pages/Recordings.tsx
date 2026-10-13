import { Button, Callout, Classes, HTMLTable, Icon, Intent, NonIdealState, Tag } from "@blueprintjs/core";
import { Fragment, useState } from "react";
import { ErrorState, Kpi, LoadingState, Page, Panel, UpdatedAt } from "../components/ui";
import { apiGet } from "../lib/api";
import type { Recording, RecordingGroup } from "../lib/types";
import { useApi } from "../lib/useApi";

interface RecordingsResponse {
  groups: RecordingGroup[];
}

/** Served by the Flask root, not under /v2. The filename is user-visible data, so it is encoded. */
function downloadUrl(filename: string): string {
  return `/download_recording/${encodeURIComponent(filename)}`;
}

/** Same "dd.mm.yyyy HH:MM" format the backend uses for the per-file times. */
function formatGroupTime(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleString("de-DE", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function trackOwner(recording: Recording): string {
  return recording.recording_type === "mixed" ? "All users" : recording.username ?? recording.user_info;
}

export function Recordings() {
  const recordings = useApi(() => apiGet<RecordingsResponse>("/api/recordings"), []);
  // Groups are expanded by default; this holds the ones the user collapsed.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  // One player at a time, opened on demand instead of one per file.
  const [playing, setPlaying] = useState<string | null>(null);

  if (!recordings.data) {
    return (
      <Page eyebrow="Garmin" title="Recordings">
        {recordings.error ? <ErrorState error={recordings.error} onRetry={recordings.reload} /> : <LoadingState />}
      </Page>
    );
  }

  const groups = recordings.data.groups;
  const fileCount = groups.reduce((sum, group) => sum + group.recordings.length, 0);
  const totalMb = groups.reduce(
    (sum, group) => sum + group.recordings.reduce((inner, recording) => inner + recording.size_mb, 0),
    0,
  );
  const allCollapsed = groups.length > 0 && groups.every((group) => collapsed.has(group.base_filename));

  function toggleGroup(baseFilename: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(baseFilename)) next.delete(baseFilename);
      else next.add(baseFilename);
      return next;
    });
  }

  function toggleAll() {
    setCollapsed(allCollapsed ? new Set() : new Set(groups.map((group) => group.base_filename)));
  }

  return (
    <Page
      eyebrow="Garmin"
      title="Recordings"
      actions={
        <>
          <UpdatedAt at={recordings.updatedAt} loading={recordings.loading} />
          {groups.length > 0 && (
            <Button
              icon={allCollapsed ? "expand-all" : "collapse-all"}
              text={allCollapsed ? "Expand all" : "Collapse all"}
              variant="minimal"
              size="small"
              onClick={toggleAll}
            />
          )}
          <Button icon="refresh" variant="minimal" onClick={recordings.reload} aria-label="Refresh now" />
        </>
      }
    >
      {recordings.error && (
        <Callout intent={Intent.WARNING} icon="offline" style={{ marginBottom: 12 }}>
          Refresh failed: {recordings.error.message}. Showing the last known list.
        </Callout>
      )}

      <div className="g-grid g-kpis">
        <Kpi label="Sessions" icon="folder-open" intent="primary" value={groups.length} sub="Recording groups on disk" />
        <Kpi label="Files" icon="document" value={fileCount} sub="Mixed and per-user MP3s" />
        <Kpi label="Total size" icon="database" value={`${totalMb.toFixed(1)} MB`} sub="All recording files" />
      </div>

      {groups.length === 0 ? (
        <Panel title="Recordings" icon="headset">
          <NonIdealState
            icon="headset"
            title="No recordings found"
            description="The data/garmin-output directory is empty or does not contain any .mp3 files."
          />
        </Panel>
      ) : (
        <div className="g-grid" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
          {groups.map((group) => {
            const isCollapsed = collapsed.has(group.base_filename);
            return (
              <Panel
                key={group.base_filename}
                title={group.base_filename}
                icon="headset"
                flush
                actions={
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 8, minWidth: 0 }}>
                    <span className="g-meta">{formatGroupTime(group.modified_timestamp)}</span>
                    <Tag minimal className="g-mono">
                      {group.recordings.length} {group.recordings.length === 1 ? "FILE" : "FILES"}
                    </Tag>
                    <Button
                      size="small"
                      variant="minimal"
                      icon={isCollapsed ? "chevron-right" : "chevron-down"}
                      aria-expanded={!isCollapsed}
                      aria-label={isCollapsed ? "Expand recording" : "Collapse recording"}
                      onClick={() => toggleGroup(group.base_filename)}
                    />
                  </div>
                }
              >
                {!isCollapsed && (
                  <div style={{ overflowX: "auto" }}>
                    <HTMLTable compact interactive={false} style={{ width: "100%" }}>
                      <thead>
                        <tr>
                          <th>Type</th>
                          <th>User</th>
                          <th className="is-num">Size</th>
                          <th>Modified</th>
                          <th className="is-num">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.recordings.map((recording) => {
                          const isMixed = recording.recording_type === "mixed";
                          const src = downloadUrl(recording.filename);
                          return (
                            <Fragment key={recording.filename}>
                              <tr>
                                <td>
                                  <Tag minimal intent={isMixed ? Intent.PRIMARY : Intent.WARNING} className="g-mono">
                                    {isMixed ? "MIXED" : "USER"}
                                  </Tag>
                                </td>
                                <td>{trackOwner(recording)}</td>
                                <td className="is-num g-mono">{recording.size_mb.toFixed(2)} MB</td>
                                <td className="g-mono">{recording.modified}</td>
                                <td className="is-num" style={{ whiteSpace: "nowrap" }}>
                                  <Button
                                    size="small"
                                    variant="minimal"
                                    icon={playing === recording.filename ? "stop" : "play"}
                                    text={playing === recording.filename ? "Close" : "Play"}
                                    aria-label={`${playing === recording.filename ? "Close player for" : "Play"} ${recording.filename}`}
                                    onClick={() => setPlaying(playing === recording.filename ? null : recording.filename)}
                                  />
                                  <a
                                    className={`${Classes.BUTTON} ${Classes.MINIMAL} ${Classes.SMALL}`}
                                    href={src}
                                    download={recording.filename}
                                    title={recording.filename}
                                  >
                                    <Icon icon="download" />
                                    <span style={{ marginLeft: 6 }}>Download</span>
                                  </a>
                                </td>
                              </tr>
                              {playing === recording.filename && (
                              <tr>
                                <td colSpan={5} style={{ paddingTop: 0 }}>
                                  <audio
                                    controls
                                    autoPlay
                                    className="g-audio"
                                    src={src}
                                    aria-label={`Play ${recording.filename}`}
                                    style={{ width: "100%" }}
                                  />
                                </td>
                              </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </HTMLTable>
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      )}
    </Page>
  );
}
