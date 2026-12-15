import type { WorkQueueItem } from "../../fraudCases/workQueueContracts.js";
import { WORK_QUEUE_CASE_STATUSES } from "../../fraudCases/workQueueContracts.js";

interface WorkQueueStatusStatsProps {
  items: WorkQueueItem[];
}

export function WorkQueueStatusStats({ items }: WorkQueueStatusStatsProps) {
  const counts = new Map<string, number>();

  for (const item of items) {
    const rawStatus = item.status?.trim().toUpperCase();
    const status = WORK_QUEUE_CASE_STATUSES.find((candidate) => candidate === rawStatus) ?? "UNKNOWN";
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }

  const statuses = [...WORK_QUEUE_CASE_STATUSES, "UNKNOWN"]
    .filter((status) => counts.has(status))
    .map((status) => ({ status, count: counts.get(status) ?? 0 }));

  return (
    <section className="workQueueStatusSummary" aria-label="Loaded fraud case status counts">
      <h3>Loaded case statuses</h3>
      <p>Counts cover cases loaded in this queue view, not the global case total.</p>
      {statuses.length === 0 ? (
        <p className="workQueueStatusEmpty">No cases are currently loaded.</p>
      ) : (
        <ul className="workQueueStatusStats">
          {statuses.map(({ status, count }) => (
            <li className="workQueueStatusStat" key={status}>
              <span>{status.replaceAll("_", " ")}</span>
              <strong>{count}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
