import { Alignment, Classes, Icon, Navbar, PopoverNext, Tag, type IconName } from "@blueprintjs/core";
import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useSession } from "../lib/session";

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  visible: boolean;
}

function BrandMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
      <path d="M16 3 29 16 16 29 3 16Z" fill="none" stroke="var(--g-accent)" strokeWidth="2.5" />
      <path d="M16 10 22 16 16 22 10 16Z" fill="var(--g-accent)" />
    </svg>
  );
}

function UserMenu() {
  const session = useSession();
  const groups = session.groups;
  return (
    <PopoverNext
      placement="bottom-end"
      content={
        <div style={{ padding: 12, maxWidth: 320 }}>
          <div className="g-panel-title" style={{ marginBottom: 8 }}>Signed in via Authentik</div>
          {groups === null ? (
            <p className={Classes.TEXT_MUTED} style={{ margin: 0 }}>
              No proxy header - direct access, all areas open.
            </p>
          ) : groups.length ? (
            groups.map((group) => (
              <Tag key={group} minimal style={{ margin: 2 }}>{group}</Tag>
            ))
          ) : (
            <p className={Classes.TEXT_MUTED} style={{ margin: 0 }}>No groups</p>
          )}
        </div>
      }
    >
      <button type="button" className={`${Classes.BUTTON} ${Classes.MINIMAL}`}>
        <Icon icon="user" />
        <span className={`${Classes.BUTTON_TEXT} g-mono g-user-name`}>{session.username || "local"}</span>
      </button>
    </PopoverNext>
  );
}

export function AppShell(props: { children: ReactNode }) {
  const session = useSession();
  const items: NavItem[] = [
    { to: "/", label: "Overview", icon: "dashboard", visible: true },
    { to: "/statistics", label: "Statistics", icon: "timeline-bar-chart", visible: true },
    { to: "/logs", label: "Join Logs", icon: "th-list", visible: session.can_join_logs },
    { to: "/recordings", label: "Recordings", icon: "headset", visible: session.can_recordings },
    { to: "/settings", label: "Settings", icon: "cog", visible: session.can_settings },
  ];

  return (
    <div className="g-shell">
      <div className={`g-env-banner ${session.testing_mode ? "is-testing" : ""}`}>
        {session.testing_mode ? "Testing mode · logs go to the testing channel" : "Live"}
      </div>
      <Navbar className="g-navbar">
        <Navbar.Group align={Alignment.START}>
          <NavLink to="/" className="g-brand">
            <BrandMark />
            <span className="g-brand-name">GOTHAM</span>
            <span className="g-brand-sub">Voice Monitor</span>
          </NavLink>
          <Navbar.Divider />
          {items
            .filter((item) => item.visible)
            .map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                title={item.label}
                end={item.to === "/"}
                className={({ isActive }) =>
                  `${Classes.BUTTON} ${Classes.MINIMAL} g-nav-link ${isActive ? "is-active" : ""}`
                }
              >
                <Icon icon={item.icon} />
                <span className={Classes.BUTTON_TEXT}>{item.label}</span>
              </NavLink>
            ))}
        </Navbar.Group>
        <Navbar.Group align={Alignment.END}>
          <span className="g-meta g-nav-version" style={{ marginRight: 8 }}>v{session.bot_version}</span>
          <a href="/" className={`${Classes.BUTTON} ${Classes.MINIMAL} g-nav-classic`} title="Back to the old interface">
            <Icon icon="history" />
            <span className={Classes.BUTTON_TEXT}>Classic UI</span>
          </a>
          <UserMenu />
        </Navbar.Group>
      </Navbar>
      <main className="g-main">{props.children}</main>
    </div>
  );
}
