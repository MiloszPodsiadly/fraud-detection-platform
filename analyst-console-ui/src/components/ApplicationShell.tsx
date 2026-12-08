import { useState } from "react";
import type { ReactNode } from "react";
import { normalizeSession } from "../auth/session.js";
import type { AnalystSession } from "../auth/session.js";
import type { SessionState } from "../auth/sessionState.js";
import { Drawer } from "../design-system/primitives.js";
import { SessionBadge, SessionSettingsMenu } from "./SessionBadge.js";
import { WorkspaceNavigation } from "../workspace/WorkspaceNavigation.js";
import type { WorkspaceKey, WorkspaceRoute } from "../workspace/WorkspaceRouteRegistry.js";

export interface ApplicationShellProps {
  workspacePage: WorkspaceKey;
  workspaceRoutes: readonly WorkspaceRoute[];
  onWorkspaceChange: (page: WorkspaceKey) => void;
  detailTitle?: string | null;
  session: AnalystSession;
  sessionState: SessionState;
  authProvider?: ApplicationShellAuthProvider | null;
  onSessionChange: (nextSession: Parameters<typeof normalizeSession>[0]) => void;
  children: ReactNode;
}

export interface ApplicationShellAuthProvider {
  kind: string;
  label: string;
  supportsSessionEditing: boolean;
  authenticatedModeLabel: string;
  unauthenticatedModeLabel: string;
  unauthenticatedDescription?: string;
  beginLogin?: () => unknown;
  beginLogout?: () => unknown;
  hasLoginConfiguration?: () => boolean;
}

export function ApplicationShell({
  workspacePage,
  workspaceRoutes,
  onWorkspaceChange,
  detailTitle,
  session,
  sessionState,
  authProvider,
  onSessionChange,
  children
}: ApplicationShellProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const currentRoute = workspaceRoutes.find((route) => route.key === workspacePage);
  const activeLabel = currentRoute?.navigationLabel ?? "Workspace";

  function navigateTo(page: WorkspaceKey) {
    setMobileNavigationOpen(false);
    onWorkspaceChange(page);
  }

  return (
    <div className={`appFrame${sidebarCollapsed ? " appFrameSidebarCollapsed" : ""}`}>
      <aside className="appSidebar" aria-label="Primary navigation panel">
        <a className="appSidebarBrand" href="/" onClick={(event) => { event.preventDefault(); navigateTo("analyst"); }}>
          <span className="brandMark" aria-hidden="true">FDP</span>
          {!sidebarCollapsed && <span className="appSidebarBrandCopy"><strong>Fraud Detection Platform</strong><small>Bank fraud operations</small></span>}
        </a>
        <button
          className="appSidebarCollapse"
          type="button"
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!sidebarCollapsed}
          onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
        >
          <span aria-hidden="true">{sidebarCollapsed ? "›" : "‹"}</span>
          {!sidebarCollapsed && <span>Collapse</span>}
        </button>
        <WorkspaceNavigation workspacePage={workspacePage} workspaceRoutes={workspaceRoutes} collapsed={sidebarCollapsed} onWorkspaceChange={navigateTo} />
      </aside>

      <div className="appMainColumn">
        <header className="appTopbar">
          <button
            className="appMobileNavigationToggle"
            type="button"
            aria-label="Open workspace navigation"
            aria-expanded={mobileNavigationOpen}
            onClick={() => setMobileNavigationOpen(true)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          <nav className="appBreadcrumbs" aria-label="Breadcrumb">
            <ol>
              <li><a href={currentRoute?.href ?? "/"} onClick={(event) => { event.preventDefault(); navigateTo(workspacePage); }}>{activeLabel}</a></li>
              {detailTitle ? <li aria-current="page">{detailTitle}</li> : null}
            </ol>
          </nav>
          <div className="topbarActions">
            <SessionSettingsMenu session={session} sessionState={sessionState} authProvider={authProvider} onSessionChange={onSessionChange} />
            <SessionBadge session={session} sessionState={sessionState} authProvider={authProvider} onSessionChange={onSessionChange} showDetails={false} />
          </div>
        </header>

        <main className="appMainRegion" id="main-content">
          <div className="appPageHeading">
            <p className="eyebrow">{activeLabel}</p>
            <h1>{detailTitle ?? currentRoute?.label ?? "Fraud Detection Platform"}</h1>
          </div>
          {children}
        </main>
      </div>

      <Drawer
        open={mobileNavigationOpen}
        title="Workspace navigation"
        description="Choose an authorized workspace."
        onClose={() => setMobileNavigationOpen(false)}
        className="appMobileDrawer"
      >
        <WorkspaceNavigation workspacePage={workspacePage} workspaceRoutes={workspaceRoutes} onWorkspaceChange={navigateTo} />
      </Drawer>
    </div>
  );
}
