import { useEffect, useState } from "react";
import type { ComponentProps } from "react";
import { Tabs } from "../design-system/primitives.js";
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
  const [activeSectionId, setActiveSectionId] = useState(() => sectionForHash(window.location.hash) ?? "overview");
  const hasLifecycleWorkflow = Boolean(modelPromotionWorkflow);

  useEffect(() => {
    const syncFromLocation = () => {
      const section = sectionForHash(window.location.hash);
      setActiveSectionId(section === "lifecycle" && !hasLifecycleWorkflow ? "overview" : section ?? "overview");
    };
    window.addEventListener("popstate", syncFromLocation);
    window.addEventListener("hashchange", syncFromLocation);
    return () => {
      window.removeEventListener("popstate", syncFromLocation);
      window.removeEventListener("hashchange", syncFromLocation);
    };
  }, [hasLifecycleWorkflow]);

  function navigateToSection(sectionId: string) {
    setActiveSectionId(sectionId);
    const target = SECTION_HASHES[sectionId];
    if (!target || window.location.hash === `#${target}`) return;
    window.history.pushState(null, "", `${window.location.pathname}${window.location.search}#${target}`);
  }

  const sections = [
    {
      id: "overview",
      label: "Overview",
      content: (
        <ShadowPerformanceDashboard
          summary={summary}
          isLoading={isLoading}
          error={error}
          canReadShadowPerformance={canReadShadowPerformance}
          onRetry={onRetry}
          headingProps={workspaceHeadingProps}
        />
      )
    },
    {
      id: "model-card",
      label: "Model Card & artifact evidence",
      content: (
        <ModelCardPanel
          card={modelCard}
          isLoading={modelCardIsLoading}
          error={modelCardError}
          canReadModelCard={canReadModelCard}
          onRetry={onModelCardRetry}
        />
      )
    },
    {
      id: "shadow-performance",
      label: "Shadow Performance",
      content: (
        <ExactModelShadowPerformancePanel
          state={exactModelShadowPerformanceState}
          canRead={canReadExactModelShadowPerformance}
          modelCard={modelCard}
        />
      )
    },
    {
      id: "readiness",
      label: "Readiness",
      content: (
        <PromotionReviewReadinessPanel
          report={promotionReadinessReport}
          isLoading={promotionReadinessIsLoading}
          error={promotionReadinessError}
          canReadPromotionReadiness={canReadPromotionReadiness}
          onRetry={onPromotionReadinessRetry}
        />
      )
    },
    ...(modelPromotionWorkflow ? [{
      id: "lifecycle",
      label: "Lifecycle",
      content: (
        <div id="model-governance-lifecycle">
          <ModelPromotionPanel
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
          />
        </div>
      )
    }] : [])
  ];

  return (
    <Tabs
      label="Model intelligence sections"
      items={sections}
      keepMounted
      activeTabId={activeSectionId}
      onActiveTabChange={navigateToSection}
    />
  );
}

const SECTION_HASHES: Record<string, string> = {
  overview: "shadow-performance-summary",
  "model-card": "model-card",
  "shadow-performance": "exact-model-shadow-performance",
  readiness: "promotion-review-readiness",
  lifecycle: "model-governance-lifecycle"
};

function sectionForHash(hash: string): string | null {
  const target = hash.replace(/^#/, "");
  return Object.entries(SECTION_HASHES).find(([, sectionHash]) => sectionHash === target)?.[0] ?? null;
}
