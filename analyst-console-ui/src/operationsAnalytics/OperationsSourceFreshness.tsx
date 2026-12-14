import type { OperationsAnalyticsPanel, OperationsAnalyticsPanelStatus } from "./useOperationsAnalytics.js";

export interface OperationsSourceFreshnessEntry {
  label: string;
  panel: OperationsAnalyticsPanel<{ generatedAt: string }>;
}

interface OperationsSourceFreshnessProps {
  sources: readonly OperationsSourceFreshnessEntry[];
}

export function OperationsSourceFreshness({ sources }: OperationsSourceFreshnessProps) {
  return (
    <dl className="operationsSourceFreshness" aria-label="Source refresh timestamps">
      {sources.map(({ label, panel }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd><FreshnessValue status={panel.status} generatedAt={panel.data?.generatedAt ?? null} /></dd>
        </div>
      ))}
    </dl>
  );
}

function FreshnessValue({ status, generatedAt }: { status: OperationsAnalyticsPanelStatus; generatedAt: string | null }) {
  const timestamp = generatedAt && Number.isFinite(Date.parse(generatedAt))
    ? <time dateTime={generatedAt}>{formatUtc(generatedAt)} UTC</time>
    : null;

  if (timestamp && status === "error") return <>Refresh failed · last successful {timestamp}</>;
  if (timestamp && status === "loading") return <>Refreshing · last successful {timestamp}</>;
  if (timestamp) return timestamp;

  switch (status) {
    case "restricted": return "Restricted";
    case "unavailable": return "Unavailable";
    case "loading": return "Loading";
    case "error": return "Unavailable after refresh error";
    case "ready": return "Timestamp not reported";
  }
}

function formatUtc(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC", year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).format(new Date(value));
}
