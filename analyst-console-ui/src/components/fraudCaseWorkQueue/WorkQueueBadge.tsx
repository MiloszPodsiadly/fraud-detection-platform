import { WORK_QUEUE_CASE_STATUSES } from "../../fraudCases/workQueueContracts.js";

type BadgeType = "status" | "priority" | "risk" | "sla";

const BADGE_VALUES: Record<BadgeType, readonly string[]> = {
  status: WORK_QUEUE_CASE_STATUSES,
  priority: ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
  risk: ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
  sla: ["WITHIN_SLA", "NEAR_BREACH", "BREACHED", "NOT_APPLICABLE"]
};

interface WorkQueueBadgeProps {
  type: BadgeType;
  value: string | null | undefined;
}

export function WorkQueueBadge({ type, value }: WorkQueueBadgeProps) {
  const normalized = normalizeBadgeValue(type, value);
  return (
    <span className={`queueBadge queueBadge${type} queueBadge${type}${normalized}`}>
      {normalized.replaceAll("_", " ")}
    </span>
  );
}

function normalizeBadgeValue(type: BadgeType, value: string | null | undefined): string {
  const normalized = String(value || "UNKNOWN").trim().toUpperCase();
  return BADGE_VALUES[type]?.includes(normalized) ? normalized : "UNKNOWN";
}
