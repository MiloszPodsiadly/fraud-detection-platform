import { useCurrentModelEvidenceRead } from "./useModelEvidenceRead.js";
import type { ModelEvidenceClient, ModelEvidenceReadOptions } from "./useModelEvidenceRead.js";

type CardMethod = "getCurrentModelCard";

export function useModelCard(options: ModelEvidenceReadOptions<CardMethod> = {}) {
  const { data: card, isLoading, error, refresh } = useCurrentModelEvidenceRead(options, "canReadModelCard", readCard);
  return { card, isLoading, error, refresh };
}

function readCard(client: ModelEvidenceClient<CardMethod>, _selection: null, signal: AbortSignal) {
  return client.getCurrentModelCard({ signal });
}
