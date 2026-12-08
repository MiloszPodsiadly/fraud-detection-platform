import { useCallback } from "react";
import type { ModelEvidenceSelector } from "../governance/exactModelShadowPerformanceValidation.js";
import { useModelEvidenceRead } from "./useModelEvidenceRead.js";
import type { ModelEvidenceClient, ModelEvidenceReadOptions } from "./useModelEvidenceRead.js";

type ExactReadMethod = "getExactModelShadowPerformance";

export function useExactModelShadowPerformance(options: ModelEvidenceReadOptions<ExactReadMethod> = {}) {
  const { data: summary, selection: selector, isLoading, error, load, refresh, clear } =
    useModelEvidenceRead(options, "canReadExactModelShadowPerformance", readExactEvidence);
  const loadSelection = useCallback((next?: ModelEvidenceSelector | null) => {
    if (next === undefined) return refresh();
    return next === null ? Promise.resolve(null) : load({ ...next });
  }, [load, refresh]);

  return { summary, selector, isLoading, error, load: loadSelection, refresh, clear };
}

function readExactEvidence(
  client: ModelEvidenceClient<ExactReadMethod>, selector: ModelEvidenceSelector, signal: AbortSignal
) {
  return client.getExactModelShadowPerformance(selector, { signal });
}
