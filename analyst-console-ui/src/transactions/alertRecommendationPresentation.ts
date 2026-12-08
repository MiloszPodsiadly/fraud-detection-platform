interface RecommendationPresentation {
  label: string;
  className: string;
}

const REVIEW_RECOMMENDED: RecommendationPresentation = Object.freeze({
  label: "Review recommended",
  className: "classificationReview"
});
const NO_REVIEW_RECOMMENDATION: RecommendationPresentation = Object.freeze({
  label: "No review recommendation",
  className: "classificationNeutral"
});
const UNKNOWN_RECOMMENDATION: RecommendationPresentation = Object.freeze({
  label: "Unknown",
  className: "classificationNeutral"
});

export function alertRecommendationPresentation(value: unknown): RecommendationPresentation {
  if (value === true) {
    return REVIEW_RECOMMENDED;
  }
  if (value === false) {
    return NO_REVIEW_RECOMMENDATION;
  }
  return UNKNOWN_RECOMMENDATION;
}
