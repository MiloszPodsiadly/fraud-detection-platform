import type { SetStateAction } from "react";
import { isAbortError } from "../api/apiErrors.js";
import { isGovernanceAdvisoryQueue, isGovernanceAuditHistory } from "./governanceReadContracts.js";
import type { GovernanceAdvisoryQueue, GovernanceAuditHistory } from "./governanceReadContracts.js";
import { useGovernanceRead } from "./useGovernanceRead.js";
import type { GovernanceReadClient, GovernanceReadOptions } from "./useGovernanceRead.js";

type QueueMethod = "listGovernanceAdvisories" | "getGovernanceAdvisoryAudit";
type AuditHistories = Record<string, GovernanceAuditHistory>;
interface QueueRequest {
  severity: string;
  modelVersion: string;
  lifecycleStatus: string;
  limit: number;
}
interface QueueData {
  queue: GovernanceAdvisoryQueue;
  auditHistories: AuditHistories;
}

const INITIAL_QUEUE: GovernanceAdvisoryQueue = {
  status: "UNAVAILABLE", count: 0, retention_limit: 0, advisory_events: []
};
const INITIAL_DATA: QueueData = { queue: INITIAL_QUEUE, auditHistories: {} };
const INITIAL_REQUEST: QueueRequest = {
  severity: "ALL", modelVersion: "", lifecycleStatus: "ALL", limit: 25
};

export function useGovernanceQueue(options: GovernanceReadOptions<QueueMethod> = {}) {
  const { query, data, updateQuery, updateData, isLoading, error, refresh } = useGovernanceRead(options, {
    initialQuery: INITIAL_REQUEST,
    initialData: INITIAL_DATA,
    read: readQueue,
    retainAfterFailure: clearAuditHistories
  });

  return {
    ...data,
    request: query,
    isLoading,
    error,
    setRequest: (update: SetStateAction<QueueRequest>) => updateQuery((previous) =>
      typeof update === "function" ? update(previous) : update),
    setQueue: (update: SetStateAction<GovernanceAdvisoryQueue>) => updateData((previous) => ({
      ...previous, queue: typeof update === "function" ? update(previous.queue) : update
    })),
    setAuditHistories: (update: SetStateAction<AuditHistories>) => updateData((previous) => ({
      ...previous, auditHistories: typeof update === "function" ? update(previous.auditHistories) : update
    })),
    refresh: async () => (await refresh())?.queue ?? null
  };
}

async function readQueue(client: GovernanceReadClient<QueueMethod>, request: QueueRequest, signal: AbortSignal): Promise<QueueData> {
  const queue = await client.listGovernanceAdvisories(request, { signal });
  signal.throwIfAborted();
  if (!isGovernanceAdvisoryQueue(queue, request.limit)) {
    throw new Error("The governance advisory queue response is malformed.");
  }
  const histories = await Promise.all(queue.advisory_events.map(async ({ event_id: eventId }) => {
    const history = await readHistory(client, eventId, signal);
    return [eventId, history] as const;
  }));
  return { queue, auditHistories: Object.fromEntries(histories) };
}

async function readHistory(
  client: GovernanceReadClient<QueueMethod>, eventId: string, signal: AbortSignal
): Promise<GovernanceAuditHistory> {
  const unavailable: GovernanceAuditHistory = { advisory_event_id: eventId, status: "UNAVAILABLE", audit_events: [] };
  try {
    const history = await client.getGovernanceAdvisoryAudit(eventId, { signal });
    return isGovernanceAuditHistory(history, eventId) ? history : unavailable;
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    return unavailable;
  }
}

function clearAuditHistories(data: QueueData): QueueData {
  return { ...data, auditHistories: {} };
}
