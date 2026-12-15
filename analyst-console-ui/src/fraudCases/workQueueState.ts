import type { WorkQueueItem, WorkQueueSlice } from "./workQueueContracts.js";

export const DEFAULT_FRAUD_CASE_WORK_QUEUE_SORT = "createdAt,desc";

export const FRAUD_CASE_WORK_QUEUE_SORT_OPTIONS = [
  { value: "createdAt,desc", label: "Created newest" },
  { value: "createdAt,asc", label: "Created oldest" },
  { value: "updatedAt,desc", label: "Updated newest" },
  { value: "updatedAt,asc", label: "Updated oldest" },
  { value: "priority,desc", label: "Priority descending" },
  { value: "priority,asc", label: "Priority ascending" },
  { value: "riskLevel,desc", label: "Risk descending" },
  { value: "riskLevel,asc", label: "Risk ascending" },
  { value: "caseNumber,asc", label: "Case number A-Z" },
  { value: "caseNumber,desc", label: "Case number Z-A" }
];

export interface WorkQueue {
  content: WorkQueueItem[];
  size: number;
  hasNext: boolean;
  nextCursor: string | null;
  sort: string;
  duplicateCaseIds: string[];
}

export interface WorkQueueRequest {
  size: number;
  status: string;
  priority: string;
  riskLevel: string;
  assignee: string;
  createdFrom: string;
  createdTo: string;
  updatedFrom: string;
  updatedTo: string;
  linkedAlertId: string;
  sort: string;
  cursor: string | null;
}

type WorkQueueFilterPatch = Partial<Omit<WorkQueueRequest, "size">> & { size?: number | string };

export function initialFraudCaseWorkQueue(): WorkQueue {
  return {
    content: [],
    size: 20,
    hasNext: false,
    nextCursor: null,
    sort: DEFAULT_FRAUD_CASE_WORK_QUEUE_SORT,
    duplicateCaseIds: []
  };
}

export function initialFraudCaseWorkQueueRequest(): WorkQueueRequest {
  return {
    size: 20,
    status: "ALL",
    priority: "ALL",
    riskLevel: "ALL",
    assignee: "",
    createdFrom: "",
    createdTo: "",
    updatedFrom: "",
    updatedTo: "",
    linkedAlertId: "",
    sort: DEFAULT_FRAUD_CASE_WORK_QUEUE_SORT,
    cursor: null
  };
}

export function mergeWorkQueueSlice(currentQueue: WorkQueue, nextSlice: WorkQueueSlice, { append = false } = {}): WorkQueue {
  const incoming = nextSlice.content;
  const { content, duplicateCaseIds } = dedupeByCaseIdWithDuplicates(
    append ? [...(currentQueue.content || []), ...incoming] : incoming
  );
  const existingDuplicateCaseIds = append ? currentQueue.duplicateCaseIds || [] : [];
  return {
    content,
    size: nextSlice.size,
    hasNext: nextSlice.hasNext,
    nextCursor: nextSlice.nextCursor || null,
    sort: nextSlice.sort || currentQueue.sort || DEFAULT_FRAUD_CASE_WORK_QUEUE_SORT,
    duplicateCaseIds: [...new Set([...existingDuplicateCaseIds, ...duplicateCaseIds])]
  };
}

export function resetWorkQueueRequestForFilterChange(current: WorkQueueRequest, patch: WorkQueueFilterPatch): WorkQueueRequest {
  return {
    ...current,
    ...patch,
    cursor: null,
    size: Math.min(Math.max(Number(patch.size ?? current.size) || 20, 1), 100)
  };
}

export function isInvalidWorkQueueCursorError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("status" in error) || error.status !== 400) {
    return false;
  }
  const code = "error" in error && typeof error.error === "string" ? error.error : "";
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  const text = code + " " + message;
  return (
    text.includes("INVALID_CURSOR") ||
    text.includes("INVALID_CURSOR_PAGE_COMBINATION")
  );
}

export function dedupeByCaseId<T extends { caseId?: string | null }>(items: readonly T[]): T[] {
  return dedupeByCaseIdWithDuplicates(items).content;
}

function dedupeByCaseIdWithDuplicates<T extends { caseId?: string | null }>(items: readonly T[]) {
  const seen = new Set<string>();
  const duplicateCaseIds: string[] = [];
  const content = items.filter((item) => {
    const key = item?.caseId;
    if (!key) {
      return true;
    }
    if (seen.has(key)) {
      duplicateCaseIds.push(key);
      return false;
    }
    seen.add(key);
    return true;
  });
  return { content, duplicateCaseIds };
}
