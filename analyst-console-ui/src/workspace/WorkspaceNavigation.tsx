import type { MouseEvent } from "react";
import { WORKSPACE_ROUTE_ENTRIES } from "./WorkspaceRouteRegistry.js";
import type { WorkspaceKey, WorkspaceRoute } from "./WorkspaceRouteRegistry.js";

const NAVIGATION_GROUPS: readonly { label: string; routes: readonly WorkspaceKey[] }[] = [
  { label: "Operations", routes: ["transactionScoring", "fraudTransaction", "suspiciousTransactions"] },
  { label: "Intelligence", routes: ["analyst", "reports", "shadowPerformance"] },
  { label: "Platform", routes: ["policyGovernance", "policySecurity", "compliance"] }
];

export interface WorkspaceNavigationProps {
  workspacePage: WorkspaceKey;
  workspaceRoutes?: readonly WorkspaceRoute[];
  collapsed?: boolean;
  onWorkspaceChange: (page: WorkspaceKey) => void;
}

export function WorkspaceNavigation({
  workspacePage,
  workspaceRoutes = WORKSPACE_ROUTE_ENTRIES,
  collapsed = false,
  onWorkspaceChange
}: WorkspaceNavigationProps) {
  const routesByKey = new Map(workspaceRoutes.map((route) => [route.key, route]));

  return (
    <nav className="workspaceNavigation" aria-label="Primary workspace sections">
      {NAVIGATION_GROUPS.map((group) => {
        const groupRoutes = group.routes.map((key) => routesByKey.get(key)).filter((route): route is WorkspaceRoute => Boolean(route));
        if (groupRoutes.length === 0) return null;

        return (
          <section className="workspaceNavigationGroup" key={group.label} aria-label={group.label}>
            {!collapsed && <h2>{group.label}</h2>}
            <ul>
              {groupRoutes.map((route) => (
                <li key={route.key}>
                  <a
                    href={route.href}
                    className={workspacePage === route.key ? "workspaceNavigationActive" : undefined}
                    aria-current={workspacePage === route.key ? "page" : undefined}
                    aria-label={route.navigationLabel}
                    title={collapsed ? route.navigationLabel : undefined}
                    onClick={(event) => selectWorkspace(event, route.key, onWorkspaceChange)}
                  >
                    <span className="workspaceNavigationMark" aria-hidden="true">{route.navigationLabel.slice(0, 2).toUpperCase()}</span>
                    {!collapsed && <span className="workspaceNavigationLabel">{route.navigationLabel}</span>}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}

function selectWorkspace(event: MouseEvent<HTMLAnchorElement>, page: WorkspaceKey, onWorkspaceChange: (page: WorkspaceKey) => void): void {
  event.preventDefault();
  onWorkspaceChange(page);
}
