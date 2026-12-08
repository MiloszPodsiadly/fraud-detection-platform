import type { ComponentProps } from "react";
import { ShadowPerformanceDashboard } from "../components/ShadowPerformanceDashboard.jsx";
import { PromotionReviewReadinessPanel } from "../components/PromotionReviewReadinessPanel.jsx";
import { ModelCardPanel } from "../components/ModelCardPanel.jsx";
import { ExactModelShadowPerformancePanel } from "../components/ExactModelShadowPerformancePanel.jsx";
import { ModelPromotionPanel } from "../components/ModelPromotionPanel.jsx";
import type { useModelPromotionWorkflow } from "../workspace/useModelPromotionWorkflow.js";

interface Props {
  summary: ComponentProps<typeof ShadowPerformanceDashboard>["summary"];
  isLoading: boolean;
  error: unknown;
  promotionReadinessReport: ComponentProps<typeof PromotionReviewReadinessPanel>["report"];
  promotionReadinessIsLoading: boolean;
  promotionReadinessError: unknown;
  onPromotionReadinessRetry?: () => void;
  modelCard: ComponentProps<typeof ModelCardPanel>["card"];
  modelCardIsLoading: boolean;
  modelCardError: unknown;
  onModelCardRetry?: () => void;
  exactModelShadowPerformanceState: ComponentProps<typeof ExactModelShadowPerformancePanel>["state"];
  canReadShadowPerformance: boolean | undefined;
  canReadPromotionReadiness: boolean | undefined;
  canReadModelCard: boolean | undefined;
  canReadExactModelShadowPerformance: boolean | undefined;
  modelPromotionWorkflow?: ReturnType<typeof useModelPromotionWorkflow> | null;
  canReadModelPromotion: boolean | undefined;
  canRegisterModelPromotion: boolean | undefined;
  canProposeModelPromotion: boolean | undefined;
  canApproveModelPromotion: boolean | undefined;
  canRejectModelPromotion: boolean | undefined;
  canRetireModelPromotion: boolean | undefined;
  canRequestEmergencyModelRetirement: boolean | undefined;
  canAuthorizeEmergencyModelRetirement: boolean | undefined;
  canAuditEmergencyModelRetirement: boolean | undefined;
  onRetry?: () => void;
  workspaceHeadingProps?: ComponentProps<typeof ShadowPerformanceDashboard>["headingProps"];
}

export function ShadowPerformanceDashboardPage({
  summary,
  isLoading,
  error,
  promotionReadinessReport,
  promotionReadinessIsLoading,
  promotionReadinessError,
  onPromotionReadinessRetry,
  modelCard,
  modelCardIsLoading,
  modelCardError,
  onModelCardRetry,
  exactModelShadowPerformanceState,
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
  canAuditEmergencyModelRetirement,
  onRetry,
  workspaceHeadingProps = {}
}: Props) {
  return (
    <>
      <ShadowPerformanceDashboard
        summary={summary}
        isLoading={isLoading}
        error={error}
        canReadShadowPerformance={canReadShadowPerformance}
        onRetry={onRetry}
        headingProps={workspaceHeadingProps}
      />
      <PromotionReviewReadinessPanel
        report={promotionReadinessReport}
        isLoading={promotionReadinessIsLoading}
        error={promotionReadinessError}
        canReadPromotionReadiness={canReadPromotionReadiness}
        onRetry={onPromotionReadinessRetry}
      />
      <ModelCardPanel
        card={modelCard}
        isLoading={modelCardIsLoading}
        error={modelCardError}
        canReadModelCard={canReadModelCard}
        onRetry={onModelCardRetry}
      />
      <ExactModelShadowPerformancePanel
        state={exactModelShadowPerformanceState}
        canRead={canReadExactModelShadowPerformance}
        modelCard={modelCard}
      />
      {modelPromotionWorkflow && <ModelPromotionPanel
        workflow={modelPromotionWorkflow}
        modelCard={modelCard}
        canRead={canReadModelPromotion}
        canRegister={canRegisterModelPromotion}
        canPropose={canProposeModelPromotion}
        canApprove={canApproveModelPromotion}
        canReject={canRejectModelPromotion}
        canRetire={canRetireModelPromotion}
        canRequestEmergency={canRequestEmergencyModelRetirement}
        canAuthorizeEmergency={canAuthorizeEmergencyModelRetirement}
        canAuditEmergency={canAuditEmergencyModelRetirement}
      />}
    </>
  );
}
