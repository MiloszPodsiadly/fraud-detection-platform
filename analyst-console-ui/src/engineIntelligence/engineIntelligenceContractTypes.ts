export type EngineIntelligenceContractVersion = 2 | 3;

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

export interface EngineDiagnosticSignal {
  signalCategory: string;
  engineId: string;
  engineType: string;
  engineStatus: string;
  scoreBucket: string;
  riskLevel?: string | null;
  reasonCode: string;
}

export interface EngineWarning {
  warningCode: string;
  count: number;
}
