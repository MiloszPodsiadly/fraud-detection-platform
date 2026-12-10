import { useCurrentModelEvidenceRead } from "./useModelEvidenceRead.js";
import type { ModelEvidenceClient, ModelEvidenceReadOptions } from "./useModelEvidenceRead.js";

type ReadinessReadMethod = "getCurrentPromotionReviewReadinessReport";

export function usePromotionReviewReadinessReport(options: ModelEvidenceReadOptions<ReadinessReadMethod> = {}) {
  const { data: report, isLoading, error, refresh } =
    useCurrentModelEvidenceRead(options, "canReadPromotionReadiness", readCurrentReport);
  return { report, isLoading, error, refresh };
}

function readCurrentReport(client: ModelEvidenceClient<ReadinessReadMethod>, _selection: null, signal: AbortSignal) {
  return client.getCurrentPromotionReviewReadinessReport({ signal });
}
