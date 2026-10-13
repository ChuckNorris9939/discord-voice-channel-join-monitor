import { Button, ButtonGroup, Callout, HTMLSelect, Intent, NonIdealState } from "@blueprintjs/core";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ErrorState, Kpi, LoadingState, Page, Panel, UpdatedAt } from "../components/ui";
import { apiGet } from "../lib/api";
import { useApi } from "../lib/useApi";
import "./Statistics.css";

interface RankItem {
  id: string;
  name: string;
  seconds: number;
  duration: string;
  sessions: number;
  display_global?: string;
  display_server?: string;
  share?: number;
  channel?: string;
  when?: string;
}
interface ColItem {
  label: string;
  seconds?: number;
  duration?: string;
  value?: number;
  tooltip?: string;
}
interface Kpis {
  total_time: string;
  total_sessions: number;
  unique_users: number;
  active_channels: number;
  avg_session: string;
  afk_share: number;
  afk_time: string;
  busiest_day: string;
  busiest_day_time: string;
  busiest_hour: string;
  busiest_weekday: string;
}
interface Stats {
  has_data: boolean;
  timezone: string;
  generated_at: string;
  period: {
    key: string;
    label: string;
    start: string;
    end: string;
    options: { key: string; label: string }[];
    custom_from: string;
    custom_to: string;
  };
  kpis: Kpis;
  top_users: RankItem[];
  top_channels: RankItem[];
  top_afk: RankItem[];
  by_hour: ColItem[];
  by_weekday: ColItem[];
  by_day: ColItem[];
  length_distribution: ColItem[];
  longest_sessions: RankItem[];
}

const FALLBACK_OPTIONS = [
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "365d", label: "Last 12 months" },
  { key: "all", label: "All time" },
  { key: "custom", label: "Custom range…" },
];

function userTip(item: RankItem): string | undefined {
  if (item.channel !== undefined) {
    return `${item.name}\nChannel: ${item.channel}\nStarted: ${item.when}\nDuration: ${item.duration}`;
  }
  if (item.display_global === undefined) return undefined;
  return [
    `Username: ${item.name}`,
    `Display name: ${item.display_global || "not recorded yet"}`,
    `Server nickname: ${item.display_server || "not recorded yet"}`,
  ].join("\n");
}

function Empty() {
  return <p className="g-meta">NO DATA FOR THIS PERIOD</p>;
}

function Ranking(props: { items: RankItem[]; metric: "seconds" | "sessions"; share?: boolean; warn?: boolean }) {
  const { items, metric } = props;
  if (!items.length) return <Empty />;
  const max = Math.max(...items.map((i) => i[metric])) || 1;
  return (
    <div className="gs-scroll">
      <table className="gs-rank">
        <tbody>
          {items.map((item, index) => {
            const tip = userTip(item);
            return (
              <tr key={`${item.id}-${index}`}>
                <td className="gs-n">{index + 1}</td>
                <td className={`gs-name ${tip && item.channel === undefined ? "has-tip" : ""}`} title={tip ?? item.name}>
                  {item.name}
                </td>
                <td className="gs-bar">
                  <div className="gs-track">
                    <div
                      className={`gs-fill ${props.warn ? "is-warn" : ""}`}
                      style={{ width: `${Math.max(2, (item[metric] / max) * 100)}%` }}
                    />
                  </div>
                </td>
                <td className="gs-val">
                  {metric === "sessions" ? `${item.sessions}×` : item.duration}
                  {props.share && metric === "seconds" && <span> · {item.share}%</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Columns(props: { items: ColItem[]; dense?: boolean }) {
  const amount = (i: ColItem) => i.value ?? i.seconds ?? 0;
  const caption = (i: ColItem) => i.tooltip ?? i.duration ?? "";
  const max = Math.max(...props.items.map(amount)) || 1;
  if (!props.items.length) return <Empty />;
  return (
    <div className={`gs-cols ${props.dense ? "is-dense" : ""}`}>
      {props.items.map((item) => (
        <div
          key={item.label}
          className={`gs-col ${amount(item) === max && max > 0 ? "is-peak" : ""}`}
          title={`${item.label}: ${caption(item)}`}
        >
          <div className="gs-col-bar-wrap">
            <div className="gs-col-bar" style={{ height: `${Math.max(1, (amount(item) / max) * 100)}%` }} />
          </div>
          <div className="gs-col-label">{item.label}</div>
        </div>
      ))}
    </div>
  );
}

function Trend(props: { items: ColItem[] }) {
  const { items } = props;
  const [hover, setHover] = useState<number | null>(null);
  if (!items.length) return <Empty />;
  const W = 1000;
  const H = 190;
  const PAD = 8;
  const max = Math.max(...items.map((i) => i.seconds ?? 0)) || 1;
  const step = items.length > 1 ? W / (items.length - 1) : 0;
  const y = (v: number) => H - PAD - (v / max) * (H - PAD * 2);
  const pts = items.map((it, i) => `${(i * step).toFixed(1)},${y(it.seconds ?? 0).toFixed(1)}`).join(" ");
  const active = hover !== null ? items[hover] : null;
  return (
    <>
      <svg
        className="gs-trend"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Voice time per day"
        onMouseLeave={() => setHover(null)}
      >
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} stroke="var(--g-border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        ))}
        <polygon points={`0,${H} ${pts} ${(items.length - 1) * step},${H}`} fill="var(--g-accent)" opacity={0.12} />
        <polyline points={pts} fill="none" stroke="var(--g-accent)" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {hover !== null && (
          <line x1={hover * step} x2={hover * step} y1={0} y2={H} stroke="var(--g-text-muted)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        )}
        {items.map((item, i) => (
          <rect
            key={i}
            x={Math.max(0, i * step - step / 2)}
            y={0}
            width={step || W}
            height={H}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
          >
            <title>{`${item.label}: ${item.duration}`}</title>
          </rect>
        ))}
      </svg>
      <div className="gs-axis">
        <span>{items[0].label}</span>
        <span style={{ color: "var(--g-text)" }}>{active ? `${active.label}: ${active.duration}` : ""}</span>
        <span>{items[items.length - 1].label}</span>
      </div>
    </>
  );
}

function ChartPanel(props: { title: string; icon: React.ComponentProps<typeof Panel>["icon"]; hint: string; full?: boolean; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Panel title={props.title} icon={props.icon} actions={props.actions} className={props.full ? "gs-full" : ""}>
      <p className="g-meta gs-hint">{props.hint}</p>
      {props.children}
    </Panel>
  );
}

function MetricToggle(props: { value: "seconds" | "sessions"; onChange: (v: "seconds" | "sessions") => void }) {
  return (
    <ButtonGroup size="small" variant="minimal">
      <Button text="Time" active={props.value === "seconds"} onClick={() => props.onChange("seconds")} />
      <Button text="Sessions" active={props.value === "sessions"} onClick={() => props.onChange("sessions")} />
    </ButtonGroup>
  );
}

export function Statistics() {
  const [params, setParams] = useSearchParams();
  const period = params.get("period") ?? "30d";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [userMetric, setUserMetric] = useState<"seconds" | "sessions">("seconds");
  const [channelMetric, setChannelMetric] = useState<"seconds" | "sessions">("seconds");

  useEffect(() => {
    setDraftFrom(from);
    setDraftTo(to);
  }, [from, to]);

  const query = useApi(async () => {
    const q = new URLSearchParams({ period });
    if (period === "custom") {
      if (from) q.set("from", from);
      if (to) q.set("to", to);
    }
    return (await apiGet<{ stats: Stats }>(`/api/statistics?${q}`)).stats;
  }, [period, from, to]);

  const stats = query.data;
  const options = stats?.period.options ?? FALLBACK_OPTIONS;

  function selectPeriod(key: string) {
    if (key === "custom") {
      setParams({ period: "custom", ...(draftFrom && { from: draftFrom }), ...(draftTo && { to: draftTo }) });
    } else {
      setParams({ period: key });
    }
  }
  function applyRange() {
    setParams({ period: "custom", ...(draftFrom && { from: draftFrom }), ...(draftTo && { to: draftTo }) });
  }

  const toolbar = (
    <div className="gs-toolbar">
      <HTMLSelect
        aria-label="Period"
        value={period}
        options={options.map((o) => ({ value: o.key, label: o.label }))}
        onChange={(e) => selectPeriod(e.target.value)}
      />
      {period === "custom" && (
        <span className="gs-range">
          <input className="bp6-input" type="date" aria-label="From" value={draftFrom} max={draftTo || undefined} onChange={(e) => setDraftFrom(e.target.value)} />
          <span className="g-meta">TO</span>
          <input className="bp6-input" type="date" aria-label="To" value={draftTo} min={draftFrom || undefined} onChange={(e) => setDraftTo(e.target.value)} />
          <Button intent={Intent.PRIMARY} text="Apply" onClick={applyRange} disabled={!draftFrom && !draftTo} />
        </span>
      )}
    </div>
  );

  const actions = (
    <>
      <UpdatedAt at={query.updatedAt} loading={query.loading} />
      <Button icon="refresh" variant="minimal" onClick={query.reload} aria-label="Refresh now" />
    </>
  );

  if (!stats) {
    return (
      <Page eyebrow="Analytics" title="Statistics" actions={actions}>
        {toolbar}
        {query.error ? <ErrorState error={query.error} onRetry={query.reload} /> : <LoadingState />}
      </Page>
    );
  }

  const k = stats.kpis;

  return (
    <Page eyebrow="Analytics" title="Statistics" actions={actions}>
      {toolbar}
      <p className="g-meta" style={{ marginTop: 0 }}>
        {stats.period.label.toUpperCase()} · {stats.period.start} → {stats.period.end} · TIMES IN {stats.timezone.toUpperCase()} · GENERATED {stats.generated_at}
      </p>
      {query.error && (
        <Callout intent={Intent.WARNING} icon="error" style={{ marginBottom: 12 }}>
          Could not refresh statistics: {query.error.message}. Showing the last loaded data.
        </Callout>
      )}

      {!stats.has_data ? (
        <div className="g-center-state">
          <NonIdealState
            icon="timeline-line-chart"
            title="No voice activity in this period"
            description="Pick a longer period, or wait for the bot to log some voice events."
            action={
              period !== "all" ? <Button text="Show all time" icon="history" onClick={() => selectPeriod("all")} /> : undefined
            }
          />
        </div>
      ) : (
        <>
          <div className="g-grid g-kpis">
            <Kpi label="Total voice time" icon="time" intent="primary" value={k.total_time} sub="Across all users" />
            <Kpi label="Sessions" icon="layers" value={k.total_sessions.toLocaleString()} sub={`Avg ${k.avg_session} per session`} />
            <Kpi label="Active users" icon="people" value={k.unique_users} sub={`In ${k.active_channels} channels`} />
            <Kpi label="AFK share" icon="moon" intent={k.afk_share >= 20 ? "warning" : undefined} value={`${k.afk_share}%`} sub={`${k.afk_time} idling`} />
            <Kpi label="Busiest day" icon="calendar" value={k.busiest_day} sub={`${k.busiest_day_time} of voice time`} />
            <Kpi label="Peak hour" icon="pulse" value={k.busiest_hour} sub={`Most active: ${k.busiest_weekday}`} />
          </div>

          <div className="g-grid g-cols-2">
            <ChartPanel
              title="Most active users"
              icon="user"
              hint="Ranked by time spent connected to voice"
              actions={<MetricToggle value={userMetric} onChange={setUserMetric} />}
            >
              <Ranking items={stats.top_users} metric={userMetric} />
            </ChartPanel>
            <ChartPanel
              title="Most active channels"
              icon="volume-up"
              hint="Grouped by channel ID, showing the current channel name"
              actions={<MetricToggle value={channelMetric} onChange={setChannelMetric} />}
            >
              <Ranking items={stats.top_channels} metric={channelMetric} />
            </ChartPanel>
            <ChartPanel title="Top AFK users" icon="moon" hint="Time parked in the AFK channel, and what share of their total that is">
              <Ranking items={stats.top_afk} metric="seconds" share warn />
            </ChartPanel>
            <ChartPanel title="Longest single sessions" icon="trending-up" hint="Hover for channel and start time. Sessions with a missing leave event are excluded.">
              <Ranking items={stats.longest_sessions} metric="seconds" />
            </ChartPanel>
            <ChartPanel title="Activity by weekday" icon="calendar" hint="Total voice time per day of the week">
              <Columns items={stats.by_weekday} />
            </ChartPanel>
            <ChartPanel title="Session length distribution" icon="horizontal-bar-chart" hint="How long a single stay in voice typically lasts">
              <Columns items={stats.length_distribution} />
            </ChartPanel>
            <ChartPanel full title="Activity by hour of day" icon="time" hint={`When the server is busiest (${stats.timezone})`}>
              <Columns items={stats.by_hour} dense />
            </ChartPanel>
            <ChartPanel full title="Voice time over period" icon="timeline-line-chart" hint="Total voice time per day">
              <Trend items={stats.by_day} />
            </ChartPanel>
          </div>
        </>
      )}
    </Page>
  );
}
