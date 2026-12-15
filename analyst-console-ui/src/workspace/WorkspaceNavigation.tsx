import type { MouseEvent } from "react";
import { WORKSPACE_ROUTE_ENTRIES } from "./WorkspaceRouteRegistry.js";
import type { WorkspaceKey, WorkspaceRoute } from "./WorkspaceRouteRegistry.js";

type WorkspaceNavigationIconName =
  | "overview"
  | "transactions"
  | "alerts"
  | "signals"
  | "cases"
  | "reports"
  | "evidence"
  | "policy"
  | "security"
  | "compliance";

const WORKSPACE_ICON_BY_KEY: Record<WorkspaceKey, WorkspaceNavigationIconName> = {
  operationsOverview: "overview",
  transactionScoring: "transactions",
  fraudTransaction: "alerts",
  suspiciousTransactions: "signals",
  analyst: "cases",
  reports: "reports",
  shadowPerformance: "evidence",
  policyGovernance: "policy",
  policySecurity: "security",
  compliance: "compliance"
};

const WORKSPACE_ICON_PATHS: Record<WorkspaceNavigationIconName, readonly string[]> = {
  overview: ["M3 3h8v8H3z", "M13 3h8v5h-8z", "M13 10h8v11h-8z", "M3 13h8v8H3z"],
  transactions: ["M4 19V5", "M4 19h16", "m7 15 4-4 3 2 5-6"],
  alerts: ["M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9", "M10 21h4"],
  signals: ["M3 12h4l3-7 4 14 3-7h4"],
  cases: ["M4 7.5h6l2 2h8v9H4z", "M4 7.5V5h7l2 2h4"],
  reports: ["M5 19V11", "M10 19V5", "M15 19v-7", "M20 19V8"],
  evidence: ["m12 3 8 4.5v9L12 21l-8-4.5v-9z", "m4.5 7.8 7.5 4.4 7.5-4.4", "M12 12.2V21"],
  policy: ["M4 6h16", "M4 12h16", "M4 18h16", "M8 4v4", "M16 10v4", "M10 16v4"],
  security: ["M12 3 20 6v5c0 5-3.4 8.2-8 10-4.6-1.8-8-5-8-10V6z", "m9 12 2 2 4-4"],
  compliance: ["M7 3h7l4 4v14H7z", "M14 3v5h5", "m10 14 2 2 4-4"]
};

const NAVIGATION_GROUPS: readonly { label: string; routes: readonly WorkspaceKey[] }[] = [
  { label: "Operations", routes: ["operationsOverview", "transactionScoring", "fraudTransaction", "suspiciousTransactions"] },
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
                    <WorkspaceNavigationIcon name={WORKSPACE_ICON_BY_KEY[route.key]} />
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

function WorkspaceNavigationIcon({ name }: { name: WorkspaceNavigationIconName }) {
  return (
    <svg
      className="workspaceNavigationIcon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {WORKSPACE_ICON_PATHS[name].map((path) => <path d={path} key={path} />)}
    </svg>
  );
}

function selectWorkspace(event: MouseEvent<HTMLAnchorElement>, page: WorkspaceKey, onWorkspaceChange: (page: WorkspaceKey) => void): void {
  event.preventDefault();
  onWorkspaceChange(page);
}
