import { describe, expect, it } from "vitest";
import {
  MAX_DISPLAYED_REASON_CODES,
  presentFeatureSnapshot,
  presentReasonCode,
  presentReasonCodes,
  presentScoreDetails
} from "./scoringEvidenceAdapters.js";

describe("scoring evidence adapters", () => {
  it("maps the canonical feature contract without losing zero or false", () => {
    const presentation = presentFeatureSnapshot(completeFeatureSnapshot());

    expect(presentation.state).toBe("available");
    expect(field(presentation.groups, "recentTransactionCount")).toMatchObject({ value: "1", state: "available" });
    expect(field(presentation.groups, "recentAmountSumPln")).toMatchObject({ value: "0.00 PLN", state: "available" });
    expect(field(presentation.groups, "currentTransactionAmountPln")).toMatchObject({ value: "0.00 PLN", state: "available" });
    expect(field(presentation.groups, "deviceNovelty")).toMatchObject({ value: "False", state: "available" });
    expect(field(presentation.groups, "countryMismatch")).toMatchObject({ value: "False", state: "available" });
    expect(field(presentation.groups, "proxyOrVpnDetected")).toMatchObject({ value: "False", state: "available" });
    expect(field(presentation.groups, "suspiciousFactRatio")).toMatchObject({ value: "0%", state: "available" });
    expect(field(presentation.groups, "rapidTransferBurst")).toMatchObject({ value: "False", state: "available" });
    expect(presentation.transactionIds).toMatchObject({ count: 1, items: ["txn-current"], state: "available" });
    expect(field(presentation.groups, "recentTransactionCountWindow")).toMatchObject({ value: "1 minute", state: "available" });
    expect(field(presentation.groups, "merchantFrequency7d")?.note).toContain("seven-day window");
    expect(presentation.note).toContain("do not carry their own contract-version");
  });

  it("keeps partial and unknown feature snapshots distinct from absent false or zero values", () => {
    const presentation = presentFeatureSnapshot({ deviceNovelty: true, futureFeature: "new-schema-value" });

    expect(presentation.state).toBe("available");
    expect(field(presentation.groups, "deviceNovelty")).toMatchObject({ value: "True", state: "available" });
    expect(field(presentation.groups, "recentTransactionCount")).toBeUndefined();
    expect(presentation.groups.some((group) => group.fields.some((item) => item.key === "futureFeature"))).toBe(false);
    expect(presentation.note).toContain("not interpreted as false or zero");
  });

  it("identifies malformed windows, unsupported currencies, invalid amounts and inconsistent velocity", () => {
    const presentation = presentFeatureSnapshot({
      recentTransactionCount: 2,
      recentTransactionCountWindow: "P1D",
      recentAmountSumWindow: "PT1M",
      recentAmountSumPln: -1,
      currentTransactionAmountPln: 100,
      currency: "XYZ",
      transactionVelocityPerMinute: 4,
      deviceNovelty: "false"
    });

    expect(field(presentation.groups, "recentTransactionCountWindow")).toMatchObject({ state: "invalid" });
    expect(field(presentation.groups, "recentAmountSumPln")).toMatchObject({ state: "invalid" });
    expect(field(presentation.groups, "currency")).toMatchObject({ state: "invalid" });
    expect(field(presentation.groups, "transactionVelocityPerMinute")).toMatchObject({ state: "invalid" });
    expect(field(presentation.groups, "deviceNovelty")).toMatchObject({ state: "invalid" });
  });

  it("bounds visible transaction references and rejects inconsistent identity counts", () => {
    const ids = Array.from({ length: 30 }, (_, index) => `txn-${index}`);
    const presentation = presentFeatureSnapshot({ recentTransactionCount: 30, rapidTransferTransactionIds: ids });

    expect(presentation.transactionIds).toMatchObject({ count: 30, items: ids.slice(0, 25), truncated: true, state: "available" });
    expect(presentFeatureSnapshot({ recentTransactionCount: 2, rapidTransferTransactionIds: ids }).transactionIds)
      .toMatchObject({ state: "invalid", count: 30 });
    expect(presentFeatureSnapshot({ rapidTransferTransactionIds: ["safe", "x\n<svg>"] }).transactionIds)
      .toMatchObject({ state: "invalid", items: [] });
  });

  it("maps Rules V2 output and calls weights weights rather than score contributions", () => {
    const presentation = presentScoreDetails({
      rulesInputVersion: "v2",
      baseScore: 0.05,
      finalScore: 0.47,
      riskLevel: "MEDIUM",
      deviceNoveltyRulesV2Weight: 0.18,
      highTransactionAmountDiagnostic: false,
      explanationMetadata: {
        engineType: "RULE_BASED",
        explanationType: "CANONICAL_WEIGHTED_REASON_CODES",
        reasonCodeCount: 1
      }
    });

    expect(presentation.state).toBe("rules-v2");
    expect(field(presentation.groups, "baseScore")).toMatchObject({ value: "0.05", state: "available" });
    expect(field(presentation.groups, "finalScore")).toMatchObject({ value: "0.47", state: "available" });
    expect(field(presentation.groups, "deviceNoveltyRulesV2Weight")?.label).toBe("Device novelty weight");
    expect(field(presentation.groups, "deviceNoveltyRulesV2Weight")?.note).toContain("not shown as an isolated score contribution");
    expect(field(presentation.groups, "highTransactionAmountDiagnostic")).toMatchObject({ value: "False", state: "available" });
    expect(field(presentation.groups, "reasonCodeCount")).toMatchObject({ value: "1", state: "available" });
  });

  it("does not assign Rules V2 meanings to missing, future or malformed versions", () => {
    const future = presentScoreDetails({ rulesInputVersion: "v3", finalScore: 0.9 });
    const missing = presentScoreDetails({ finalScore: 0.9 });
    const invalid = presentScoreDetails({ rulesInputVersion: "v2\nmalicious", finalScore: 0.9 });

    expect(future).toMatchObject({ state: "unmapped-version", version: "v3", groups: [] });
    expect(future.note).toContain("No Rules V2 meanings are applied");
    expect(missing).toMatchObject({ state: "unmapped-version", version: null, groups: [] });
    expect(missing.note).toContain("not supplied");
    expect(invalid).toMatchObject({ state: "invalid", version: null, groups: [] });
  });

  it("marks invalid Rules V2 values while retaining a valid version adapter", () => {
    const presentation = presentScoreDetails({
      rulesInputVersion: "v2",
      baseScore: -0.5,
      finalScore: 2,
      riskLevel: "FRAUD",
      explanationMetadata: { engineType: "OTHER", explanationType: "UNKNOWN", reasonCodeCount: -1 }
    });

    expect(field(presentation.groups, "baseScore")).toMatchObject({ state: "invalid" });
    expect(field(presentation.groups, "finalScore")).toMatchObject({ state: "invalid" });
    expect(field(presentation.groups, "riskLevel")).toMatchObject({ state: "invalid" });
    expect(field(presentation.groups, "engineType")).toMatchObject({ state: "invalid" });
    expect(field(presentation.groups, "reasonCodeCount")).toMatchObject({ state: "invalid" });
  });

  it("uses canonical known reason descriptions and preserves safe unmapped codes exactly", () => {
    expect(presentReasonCode("DEVICE_NOVELTY")).toMatchObject({
      code: "DEVICE_NOVELTY",
      title: "Device novelty",
      description: "Device context differed from previously observed customer behavior.",
      known: true
    });
    expect(presentReasonCode("NEW_RULE_CODE")).toMatchObject({
      code: "NEW_RULE_CODE",
      title: "Unmapped reason code",
      known: false
    });
    expect(presentReasonCode("<img src=x onerror=alert(1)> ")).toMatchObject({
      code: "<img src=x onerror=alert(1)> ",
      title: "Unmapped reason code",
      known: false
    });
  });

  it("bounds the displayed reason-code list while reporting the preserved total", () => {
    const presentation = presentReasonCodes(Array.from({ length: MAX_DISPLAYED_REASON_CODES + 2 }, (_, index) => `RULE_${index}`));

    expect(presentation.items).toHaveLength(MAX_DISPLAYED_REASON_CODES);
    expect(presentation.total).toBe(MAX_DISPLAYED_REASON_CODES + 2);
    expect(presentation.truncated).toBe(true);
    expect(presentation.items[0].code).toBe("RULE_0");
  });
});

function field(groups: readonly { fields: readonly { key: string; label: string; value: string; state: string; note?: string }[] }[], key: string) {
  return groups.flatMap((group) => group.fields).find((item) => item.key === key);
}

function completeFeatureSnapshot() {
  return {
    recentTransactionCount: 1,
    recentTransactionCountWindow: "PT1M",
    recentAmountSumWindow: "PT1M",
    recentAmountSumPln: 0,
    currentTransactionAmountPln: 0,
    rapidTransferTransactionIds: ["txn-current"],
    transactionVelocityPerMinute: 1,
    merchantFrequency7d: 0,
    deviceNovelty: false,
    countryMismatch: false,
    proxyOrVpnDetected: false,
    customerSegment: "RETAIL",
    merchantCategory: "ECOMMERCE",
    currency: "PLN",
    suspiciousFactRatio: 0,
    rapidTransferBurst: 0
  };
}
