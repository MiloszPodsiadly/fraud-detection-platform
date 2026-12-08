import { AUTHORITIES } from "./generatedAuthorities.js";
import type { AnalystAuthority } from "./generatedAuthorities.js";
import { MODEL_POLICY_AUTHORITY_PREFIX } from "./modelPolicyAuthorities.js";

export { AUTHORITIES } from "./generatedAuthorities.js";

export const MODEL_GOVERNANCE_READ_AUTHORITIES = Object.freeze([
  AUTHORITIES.SHADOW_PERFORMANCE_READ,
  AUTHORITIES.PROMOTION_READINESS_READ,
  AUTHORITIES.MODEL_CARD_READ,
  AUTHORITIES.MODEL_SHADOW_PERFORMANCE_READ,
  AUTHORITIES.MODEL_PROMOTION_READ
]);

export const ROLE_AUTHORITIES = {
  READ_ONLY_ANALYST: [
    AUTHORITIES.ALERT_READ,
    AUTHORITIES.ASSISTANT_SUMMARY_READ,
    AUTHORITIES.FRAUD_CASE_READ,
    AUTHORITIES.FRAUD_FEEDBACK_READ,
    AUTHORITIES.TRANSACTION_MONITOR_READ,
    AUTHORITIES.MODEL_PROMOTION_READ,
    AUTHORITIES.MODEL_PROMOTION_SCOPE_DEVELOPMENT,
    AUTHORITIES.MODEL_PROMOTION_SCOPE_TEST
  ],
  ANALYST: [
    AUTHORITIES.ALERT_READ,
    AUTHORITIES.ASSISTANT_SUMMARY_READ,
    AUTHORITIES.ALERT_DECISION_SUBMIT,
    AUTHORITIES.FRAUD_CASE_READ,
    AUTHORITIES.FRAUD_FEEDBACK_READ,
    AUTHORITIES.FRAUD_FEEDBACK_WRITE,
    AUTHORITIES.TRANSACTION_MONITOR_READ,
    AUTHORITIES.ENGINE_INTELLIGENCE_FEEDBACK_WRITE,
    AUTHORITIES.SUSPICIOUS_TRANSACTION_READ,
    AUTHORITIES.GOVERNANCE_ADVISORY_AUDIT_WRITE,
    AUTHORITIES.MODEL_PROMOTION_READ,
    AUTHORITIES.MODEL_PROMOTION_REGISTER,
    AUTHORITIES.MODEL_PROMOTION_PROPOSE,
    AUTHORITIES.MODEL_PROMOTION_SCOPE_DEVELOPMENT,
    AUTHORITIES.MODEL_PROMOTION_SCOPE_TEST
  ],
  REVIEWER: [
    AUTHORITIES.ALERT_READ,
    AUTHORITIES.ASSISTANT_SUMMARY_READ,
    AUTHORITIES.ALERT_DECISION_SUBMIT,
    AUTHORITIES.FRAUD_CASE_READ,
    AUTHORITIES.FRAUD_CASE_AUDIT_READ,
    AUTHORITIES.FRAUD_CASE_UPDATE,
    AUTHORITIES.FRAUD_FEEDBACK_READ,
    AUTHORITIES.FRAUD_FEEDBACK_WRITE,
    AUTHORITIES.TRANSACTION_MONITOR_READ,
    AUTHORITIES.ENGINE_INTELLIGENCE_FEEDBACK_READ,
    AUTHORITIES.ENGINE_INTELLIGENCE_FEEDBACK_WRITE,
    AUTHORITIES.SUSPICIOUS_TRANSACTION_READ,
    AUTHORITIES.GOVERNANCE_ADVISORY_AUDIT_WRITE,
    AUTHORITIES.MODEL_PROMOTION_READ,
    AUTHORITIES.MODEL_PROMOTION_APPROVE,
    AUTHORITIES.MODEL_PROMOTION_REJECT,
    AUTHORITIES.MODEL_PROMOTION_SCOPE_DEVELOPMENT,
    AUTHORITIES.MODEL_PROMOTION_SCOPE_TEST
  ],
  FRAUD_OPS_ADMIN: Object.values(AUTHORITIES).filter((authority) =>
    authority !== AUTHORITIES.MODEL_PROMOTION_SCOPE_PRODUCTION
      && authority !== AUTHORITIES.MODEL_PROMOTION_EMERGENCY_REQUEST
      && authority !== AUTHORITIES.MODEL_PROMOTION_EMERGENCY_AUTHORIZE
      && !authority.startsWith(MODEL_POLICY_AUTHORITY_PREFIX))
} satisfies Record<string, AnalystAuthority[]>;

export type DemoRole = keyof typeof ROLE_AUTHORITIES;

export interface AnalystSession {
  userId: string;
  actorId: string;
  issuer: string;
  subject: string;
  roles: DemoRole[];
  extraAuthorities: string[];
  authorities: string[];
}

interface SessionInput {
  userId?: unknown;
  actorId?: unknown;
  issuer?: unknown;
  subject?: unknown;
  roles?: unknown;
  extraAuthorities?: unknown;
}

export type SessionIdentity = Pick<AnalystSession, "userId"> | null | undefined;

export const AUTHORITY_LABELS: Partial<Record<string, string>> = {
  [AUTHORITIES.ALERT_READ]: "alert read access",
  [AUTHORITIES.ASSISTANT_SUMMARY_READ]: "assistant summary access",
  [AUTHORITIES.ALERT_DECISION_SUBMIT]: "submit analyst decision",
  [AUTHORITIES.FRAUD_CASE_READ]: "fraud case read access",
  [AUTHORITIES.FRAUD_CASE_AUDIT_READ]: "fraud case audit read access",
  [AUTHORITIES.FRAUD_CASE_UPDATE]: "update fraud case",
  [AUTHORITIES.TRANSACTION_MONITOR_READ]: "transaction monitor access",
  [AUTHORITIES.ENGINE_INTELLIGENCE_FEEDBACK_READ]: "read engine intelligence feedback",
  [AUTHORITIES.ENGINE_INTELLIGENCE_FEEDBACK_WRITE]: "submit engine intelligence feedback",
  [AUTHORITIES.SUSPICIOUS_TRANSACTION_READ]: "suspicious transaction read access",
  [AUTHORITIES.GOVERNANCE_ADVISORY_AUDIT_WRITE]: "record governance advisory review",
  [AUTHORITIES.SHADOW_PERFORMANCE_READ]: "read shadow performance summary",
  [AUTHORITIES.MODEL_CARD_READ]: "read exact model card",
  [AUTHORITIES.MODEL_SHADOW_PERFORMANCE_READ]: "read exact model shadow performance",
  [AUTHORITIES.AUDIT_READ]: "read platform audit events"
};

export function normalizeSession(session: SessionInput): AnalystSession {
  const userId = typeof session.userId === "string" ? session.userId.trim() : "";
  const actorId = typeof session.actorId === "string" ? session.actorId.trim() : "";
  const issuer = typeof session.issuer === "string" ? session.issuer.trim() : "";
  const subject = typeof session.subject === "string" ? session.subject.trim() : "";
  const roles = userId ? normalizeRoles(session.roles) : [];
  const extraAuthorities = userId ? splitValues(session.extraAuthorities) : [];
  return {
    userId,
    actorId,
    issuer,
    subject,
    roles,
    extraAuthorities,
    authorities: [...new Set([
      ...roles.flatMap((role) => ROLE_AUTHORITIES[role] || []),
      ...extraAuthorities
    ])]
  };
}

export function isAuthenticated(session: SessionIdentity): boolean {
  return Boolean(session?.userId);
}

type SessionAuthorities = Partial<Pick<AnalystSession, "authorities">> | null | undefined;

export function hasAuthority(session: SessionAuthorities, authority: string): boolean {
  return Boolean(session?.authorities?.includes(authority));
}

export function hasAnyAuthority(session: SessionAuthorities, authorities: readonly string[]): boolean {
  return authorities.some((authority) => hasAuthority(session, authority));
}

export function authorityLabel(authority: string): string {
  return AUTHORITY_LABELS[authority] || authority;
}

function normalizeRoles(roles: unknown): DemoRole[] {
  const values = splitValues(roles);
  return values.filter((role): role is DemoRole => Object.hasOwn(ROLE_AUTHORITIES, role));
}

function splitValues(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(String).map((item) => item.trim()).filter(Boolean);
  }
  return splitCsv(value || "");
}

function splitCsv(value: unknown): string[] {
  return String(value).split(",").map((item) => item.trim()).filter(Boolean);
}
