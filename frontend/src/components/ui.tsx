// Building blocks for every page. Use these instead of ad-hoc markup so the
// pages keep one look: Page > (Kpi grid) > Panels.
import { Button, Classes, Icon, NonIdealState, Spinner, Tag, type IconName, type Intent } from "@blueprintjs/core";
import type { ReactNode } from "react";
import { ApiError } from "../lib/api";

export function Page(props: { eyebrow: string; title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="g-page-header">
        <div>
          <div className="g-page-eyebrow">{props.eyebrow}</div>
          <h1 className="g-page-title">{props.title}</h1>
        </div>
        {props.actions && <div className="g-page-actions">{props.actions}</div>}
      </header>
      {props.children}
    </>
  );
}

export function Panel(props: {
  title: string;
  icon?: IconName;
  actions?: ReactNode;
  /** No body padding - for tables that run edge to edge */
  flush?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`g-panel ${props.className ?? ""}`}>
      <div className="g-panel-header">
        <div className="g-panel-title">
          {props.icon && <Icon icon={props.icon} size={12} />}
          {props.title}
        </div>
        {props.actions}
      </div>
      <div className={`g-panel-body ${props.flush ? "is-flush" : ""}`}>{props.children}</div>
    </section>
  );
}

export function Kpi(props: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: IconName;
  intent?: Intent;
}) {
  const intentClass = props.intent && props.intent !== "none" ? `intent-${props.intent}` : "";
  return (
    <div className={`g-kpi ${intentClass}`}>
      <div className="g-kpi-label">
        {props.icon && <Icon icon={props.icon} size={11} />}
        {props.label}
      </div>
      <div className="g-kpi-value">{props.value}</div>
      {props.sub !== undefined && <div className="g-kpi-sub">{props.sub}</div>}
    </div>
  );
}

export function StatusDot(props: { state: "ok" | "warn" | "danger" | "off"; live?: boolean }) {
  return <span className={`g-dot is-${props.state} ${props.live ? "is-live" : ""}`} aria-hidden />;
}

/** Two-column label/value list with monospace values. */
export function KeyValueList(props: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="g-kv">
      {props.items.map(([label, value], index) => (
        <div key={index} style={{ display: "contents" }}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function BoolTag(props: { value: boolean | undefined; on?: string; off?: string }) {
  return (
    <Tag minimal intent={props.value ? "success" : "none"} className="g-mono">
      {props.value ? props.on ?? "ON" : props.off ?? "OFF"}
    </Tag>
  );
}

export function LoadingState() {
  return (
    <div className="g-center-state">
      <Spinner size={28} />
    </div>
  );
}

/** Error with retry. Access-denied answers get a dedicated explanation. */
export function ErrorState(props: { error: Error; onRetry?: () => void }) {
  const forbidden = props.error instanceof ApiError ? props.error.forbidden : undefined;
  if (forbidden) {
    return (
      <div className="g-center-state">
        <NonIdealState
          icon="lock"
          title="Access denied"
          description={
            <>
              <p>
                <strong>{forbidden.area}</strong> requires one of these groups:
              </p>
              <p>
                {forbidden.allowed_groups.map((group) => (
                  <Tag key={group} minimal style={{ margin: 2 }}>{group}</Tag>
                ))}
              </p>
              <p className={Classes.TEXT_MUTED}>
                You are in: {forbidden.user_groups.length ? forbidden.user_groups.join(", ") : "no groups"}
              </p>
            </>
          }
        />
      </div>
    );
  }
  return (
    <div className="g-center-state">
      <NonIdealState
        icon="error"
        title="Could not load data"
        description={props.error.message}
        action={props.onRetry && <Button icon="refresh" text="Retry" onClick={props.onRetry} />}
      />
    </div>
  );
}

/** "Updated 12:34:56" plus a spinner while a refresh is running. */
export function UpdatedAt(props: { at: Date | undefined; loading?: boolean }) {
  return (
    <span className="g-meta" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      {props.loading && <Spinner size={12} />}
      {props.at ? `UPDATED ${props.at.toLocaleTimeString()}` : "LOADING"}
    </span>
  );
}
