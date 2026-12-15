import { formatAgeAgo, formatVerifiedCaseAge, workQueueSlaDeadline } from "../../fraudCases/workQueueFormat.js";
import { WorkQueueBadge } from "./WorkQueueBadge.jsx";
import { WorkQueueEmptyState } from "./WorkQueueEmptyState.jsx";
import { WorkQueueSkeletonCards } from "./WorkQueueSkeleton.jsx";
import type { WorkQueueItem } from "../../fraudCases/workQueueContracts.js";
import { formatCount } from "../../utils/intlFormatting.js";
import { formatDateTime } from "../../utils/format.js";

interface WorkQueueCardsProps {
  items: WorkQueueItem[];
  isLoading: boolean;
  onOpenCase: (caseId: string) => void;
}

export function WorkQueueCards({ items, isLoading, onOpenCase }: WorkQueueCardsProps) {
  return (
    <div className="workQueueCards" aria-label="Fraud case work queue cards">
      {isLoading && items.length === 0 && <WorkQueueSkeletonCards />}
      {!isLoading && items.length === 0 && <WorkQueueEmptyState />}
      {items.map((item) => (
        <WorkQueueCard item={item} key={item.caseId} onOpenCase={onOpenCase} />
      ))}
    </div>
  );
}

function WorkQueueCard({ item, onOpenCase }: Pick<WorkQueueCardsProps, "onOpenCase"> & { item: WorkQueueItem }) {
  const caseLabel = item.caseNumber || "Unknown case";
  const slaDeadline = workQueueSlaDeadline(item);
  return (
    <article className="workQueueCard">
      <div className="workQueueCardHeader">
        <div className="workQueueCardIdentity">
          <strong>{caseLabel}</strong>
          <span className="workQueueCaseId">ID: {item.caseId}</span>
        </div>
        <WorkQueueBadge type="sla" value={item.slaStatus} />
      </div>
      <dl>
        <div><dt>Status</dt><dd><WorkQueueBadge type="status" value={item.status} /></dd></div>
        <div><dt>Priority</dt><dd><WorkQueueBadge type="priority" value={item.priority} /></dd></div>
        <div><dt>Risk</dt><dd><WorkQueueBadge type="risk" value={item.riskLevel} /></dd></div>
        <div><dt>Assignee</dt><dd>{item.assignedInvestigatorId || "Unassigned"}</dd></div>
        <div>
          <dt>Age</dt>
          <dd>
            <strong>{formatVerifiedCaseAge(item.status, item.createdAt, item.caseAgeSeconds)}</strong>
            <small className="workQueueTimestamp">
              Created {item.createdAt
                ? <time dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time>
                : "Not available"}
            </small>
          </dd>
        </div>
        <div>
          <dt>Updated</dt>
          <dd>
            <strong>{formatAgeAgo(item.lastUpdatedAgeSeconds)}</strong>
            <small className="workQueueTimestamp">
              Recorded {item.updatedAt
                ? <time dateTime={item.updatedAt}>{formatDateTime(item.updatedAt)}</time>
                : "Not available"}
            </small>
          </dd>
        </div>
        <div>
          <dt>SLA deadline</dt>
          <dd>{slaDeadline.state === "available"
            ? <time dateTime={slaDeadline.timestamp}>{formatDateTime(slaDeadline.timestamp)}</time>
            : slaDeadline.state === "not-applicable" ? "Not applicable" : "Not available"}</dd>
        </div>
        <div><dt>Alerts</dt><dd>{item.linkedAlertCount == null ? "Not supplied" : formatCount(item.linkedAlertCount)}</dd></div>
      </dl>
      <button
        className="rowButton"
        type="button"
        data-detail-origin={`fraud-case-${item.caseId}`}
        onClick={() => onOpenCase(item.caseId)}
        aria-label={`Open fraud case ${caseLabel}`}
      >
        Open case
      </button>
    </article>
  );
}
