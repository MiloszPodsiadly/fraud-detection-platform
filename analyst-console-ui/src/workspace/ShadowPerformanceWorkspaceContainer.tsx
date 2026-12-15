import { ShadowPerformanceDashboardPage } from "../pages/ShadowPerformanceDashboardPage.jsx";
import type { useShadowPerformanceSummary } from "./useShadowPerformanceSummary.js";
import type { usePromotionReviewReadinessReport } from "./usePromotionReviewReadinessReport.js";
import type { useModelCard } from "./useModelCard.js";
import type { useExactModelShadowPerformance } from "./useExactModelShadowPerformance.js";
import type { useModelPromotionWorkflow } from "./useModelPromotionWorkflow.js";

type SummaryState = Pick<ReturnType<typeof useShadowPerformanceSummary>, "summary" | "isLoading" | "error"> & { refresh: () => void };
type PromotionReadinessState = Pick<ReturnType<typeof usePromotionReviewReadinessReport>, "report" | "isLoading" | "error"> & { refresh?: () => void };
type ModelCardState = Pick<ReturnType<typeof useModelCard>, "card" | "isLoading" | "error"> & { refresh?: () => void };
type ExactModelState = ReturnType<typeof useExactModelShadowPerformance>;

interface ShadowPerformanceWorkspaceContainerProps {
  headingLabel?: string;
  summaryState: SummaryState;
  promotionReadinessState?: PromotionReadinessState;
  modelCardState?: ModelCardState;
  exactModelShadowPerformanceState?: ExactModelState;
  canReadShadowPerformance?: boolean;
  canReadPromotionReadiness?: boolean;
  canReadModelCard?: boolean;
  canReadExactModelShadowPerformance?: boolean;
  modelPromotionWorkflow?: ReturnType<typeof useModelPromotionWorkflow> | null;
  canReadModelPromotion?: boolean;
  canRegisterModelPromotion?: boolean;
  canProposeModelPromotion?: boolean;
  canApproveModelPromotion?: boolean;
  canRejectModelPromotion?: boolean;
  canRetireModelPromotion?: boolean;
  canRequestEmergencyModelRetirement?: boolean;
  canAuthorizeEmergencyModelRetirement?: boolean;
  canAuditEmergencyModelRetirement?: boolean;
}

export function ShadowPerformanceWorkspaceContainer({
  headingLabel = "Shadow Performance Summary",
  summaryState,
  promotionReadinessState = { report: null, isLoading: false, error: null },
  modelCardState = { card: null, isLoading: false, error: null },
  exactModelShadowPerformanceState = {
    summary: null, selector: null, isLoading: false, error: null,
    load: async () => null, refresh: async () => null, clear: () => undefined
  },
  canReadShadowPerformance,
  canReadPromotionReadiness,
  canReadModelCard,
  canReadExactModelShadowPerformance,
  modelPromotionWorkflow,
  canReadModelPromotion,
  canRegisterModelPromotion,
  canProposeModelPromotion,
  canApproveModelPromotion,
  canRejectModelPromotion,
  canRetireModelPromotion,
  canRequestEmergencyModelRetirement,
  canAuthorizeEmergencyModelRetirement,
  canAuditEmergencyModelRetirement
}: ShadowPerformanceWorkspaceContainerProps) {
  return (
    <ShadowPerformanceDashboardPage
      summary={summaryState.summary}
      isLoading={summaryState.isLoading}
      error={summaryState.error}
      promotionReadinessReport={promotionReadinessState.report}
      promotionReadinessIsLoading={promotionReadinessState.isLoading}
      promotionReadinessError={promotionReadinessState.error}
      onPromotionReadinessRetry={promotionReadinessState.refresh}
      modelCard={modelCardState.card}
      modelCardIsLoading={modelCardState.isLoading}
      modelCardError={modelCardState.error}
      onModelCardRetry={modelCardState.refresh}
      exactModelShadowPerformanceState={exactModelShadowPerformanceState}
    canReadShadowPerformance={canReadShadowPerformance}
    canReadPromotionReadiness={canReadPromotionReadiness}
    canReadModelCard={canReadModelCard}
    canReadExactModelShadowPerformance={canReadExactModelShadowPerformance}
      modelPromotionWorkflow={modelPromotionWorkflow}
      canReadModelPromotion={canReadModelPromotion}
      canRegisterModelPromotion={canRegisterModelPromotion}
      canProposeModelPromotion={canProposeModelPromotion}
      canApproveModelPromotion={canApproveModelPromotion}
      canRejectModelPromotion={canRejectModelPromotion}
      canRetireModelPromotion={canRetireModelPromotion}
      canRequestEmergencyModelRetirement={canRequestEmergencyModelRetirement}
      canAuthorizeEmergencyModelRetirement={canAuthorizeEmergencyModelRetirement}
      canAuditEmergencyModelRetirement={canAuditEmergencyModelRetirement}
      onRetry={summaryState.refresh}
      workspaceHeadingProps={workspaceHeadingProps(headingLabel)}
    />
  );
}

function workspaceHeadingProps(label: string) {
  return {
    tabIndex: -1,
    "data-workspace-heading": "",
    "data-workspace-label": label
  };
}
