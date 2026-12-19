export interface EngineComparison {
  comparisonType: "RULES_VS_ML";
  comparedEngineIds: readonly string[];
  agreementStatus: string;
  riskMismatchStatus: string;
  scoreDeltaBucket: string;
}

export interface EngineResult {
  engineId: string;
  engineType: string;
  status: string;
  scoreBucket: string;
  riskLevel?: string | null;
  reasonCodes: readonly string[];
  modelIdentity?: {
    modelName: string;
    modelVersion: string;
    featureContractVersion: string;
  };
}

export type DedicatedEngineStatus =
  | "AVAILABLE"
  | "UNAVAILABLE"
  | "TIMEOUT"
  | "DEGRADED"
  | "FALLBACK_USED"
  | "SKIPPED";

/** Wire shape serialized by EngineIntelligenceReadModel with NON_NULL risk fields. */
export interface DedicatedEngineResult extends EngineResult {
  status: DedicatedEngineStatus;
  riskLevel?: string;
}

export interface EngineDiagnosticSignal {
  signalCategory: string;
  engineId: string;
  engineType: string;
  engineStatus: string;
  scoreBucket: string;
  riskLevel?: string | null;
  reasonCode: string;
}

/** Wire shape serialized by EngineIntelligenceDiagnosticSignalReadModel. */
export interface DedicatedEngineDiagnosticSignal extends EngineDiagnosticSignal {
  engineStatus: Exclude<DedicatedEngineStatus, "SKIPPED">;
  riskLevel?: string;
}

export interface EngineWarning {
  warningCode: string;
  count: number;
}
