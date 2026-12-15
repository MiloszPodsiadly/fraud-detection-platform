import { describe, expect, it } from "vitest";
import {
  isAuditRecoveryHistory, isAuditRecoveryReceipt, isAuditRecoveryView
} from "./policySecurityContracts.js";
import type { AuditRecoveryView } from "./policySecurityContracts.js";

const pendingObligation: AuditRecoveryView = {
  operationId: null,
  outboxId: "outbox-1",
  eventKind: "POLICY_PUBLISHED",
  eventId: "event-1",
  commitmentSha256: "a".repeat(64),
  auditRequestId: "gov:" + "a".repeat(64),
  action: "NONE",
  classification: "NO_APPEND_PROVEN",
  attemptCount: 5,
  recoveryCount: 0,
  actorId: null,
  diagnostic: "CONNECTION_UNAVAILABLE",
  occurredAt: null,
  receiptSha256: null,
  localReceiptStatus: "NOT_PRESENT",
  receiptIntegrityStatus: "NOT_VERIFIED",
  referencedEvidenceStatus: "NO_APPEND_PROVEN",
  independentWitnessStatus: "NOT_INDEPENDENTLY_ANCHORED"
};

describe("policy security audit recovery contracts", () => {
  it("accepts unresolved queue entries without inventing a completed operation", () => {
    expect(isAuditRecoveryView(pendingObligation)).toBe(true);
    expect(isAuditRecoveryHistory(pendingObligation)).toBe(false);
    expect(isAuditRecoveryReceipt(pendingObligation)).toBe(false);
  });

  it("requires complete operation identity for recovery history and receipts", () => {
    const history = {
      ...pendingObligation,
      operationId: "recovery-1",
      actorId: "oidc:" + "b".repeat(64),
      occurredAt: "2026-12-06T12:00:00Z",
      receiptIntegrityStatus: "INVALID"
    };

    expect(isAuditRecoveryHistory(history)).toBe(true);
    expect(isAuditRecoveryReceipt(history)).toBe(false);

    const receipt = {
      ...history,
      receiptSha256: "c".repeat(64),
      receiptIntegrityStatus: "VALID"
    };
    expect(isAuditRecoveryReceipt(receipt)).toBe(true);
  });
});
