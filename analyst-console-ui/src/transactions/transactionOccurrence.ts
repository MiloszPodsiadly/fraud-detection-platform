const SCORING_OCCURRENCE_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

declare const scoringOccurrenceTokenBrand: unique symbol;
export type ScoringOccurrenceToken = string & { readonly [scoringOccurrenceTokenBrand]: true };

export function isScoringOccurrenceToken(value: unknown): value is ScoringOccurrenceToken {
  return typeof value === "string" && SCORING_OCCURRENCE_TOKEN_PATTERN.test(value);
}
