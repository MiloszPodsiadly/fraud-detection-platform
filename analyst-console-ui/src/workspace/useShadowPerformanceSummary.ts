import { useCurrentModelEvidenceRead } from "./useModelEvidenceRead.js";
import type { ModelEvidenceClient, ModelEvidenceReadOptions } from "./useModelEvidenceRead.js";

type SummaryReadMethod = "getCurrentShadowPerformanceSummary";

export function useShadowPerformanceSummary(options: ModelEvidenceReadOptions<SummaryReadMethod> = {}) {
  const { data: summary, isLoading, error, refresh } =
    useCurrentModelEvidenceRead(options, "canReadShadowPerformance", readCurrentSummary);
  return { summary, isLoading, error, refresh };
}

function readCurrentSummary(client: ModelEvidenceClient<SummaryReadMethod>, _selection: null, signal: AbortSignal) {
  return client.getCurrentShadowPerformanceSummary({ signal });
}
