import type { AnalystSession, DemoRole } from "./session.js";
import { normalizeSession } from "./session.js";
import { AUTHORITIES } from "./generatedAuthorities.js";
import { MODEL_POLICY_AUTHORITIES } from "./modelPolicyAuthorities.js";
import { SESSION_STATES } from "./sessionState.js";
import type { SessionState } from "./sessionState.js";
import type { AuthHeaders } from "./authHeaders.js";

const OIDC_GROUP_ROLE_MAPPING: Readonly<Record<string, DemoRole>> = Object.freeze({
  "fraud-readonly-analyst": "READ_ONLY_ANALYST",
  "fraud-analyst": "ANALYST",
  "fraud-reviewer": "REVIEWER",
  "fraud-ops-admin": "FRAUD_OPS_ADMIN"
});

// Signed IdP groups provide UI capability hints. The API remains authoritative for every protected read and mutation.
const OIDC_GROUP_AUTHORITY_MAPPING: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "fraud-ops-admin": [
    ...Object.values(MODEL_POLICY_AUTHORITIES),
    AUTHORITIES.MODEL_PROMOTION_SCOPE_PRODUCTION,
    AUTHORITIES.MODEL_PROMOTION_EMERGENCY_REQUEST,
    AUTHORITIES.MODEL_PROMOTION_EMERGENCY_AUTHORIZE
  ],
  "model-policy-reader": [MODEL_POLICY_AUTHORITIES.READ, MODEL_POLICY_AUTHORITIES.AUDIT_READ],
  "model-policy-author": [MODEL_POLICY_AUTHORITIES.READ, MODEL_POLICY_AUTHORITIES.DIRECTORY_READ,
    MODEL_POLICY_AUTHORITIES.CREATE, MODEL_POLICY_AUTHORITIES.SUBMIT, MODEL_POLICY_AUTHORITIES.CREDENTIAL_ENROLL],
  "model-policy-approver": [MODEL_POLICY_AUTHORITIES.READ, MODEL_POLICY_AUTHORITIES.APPROVE,
    MODEL_POLICY_AUTHORITIES.REJECT, MODEL_POLICY_AUTHORITIES.CREDENTIAL_ENROLL],
  "model-policy-publisher": [MODEL_POLICY_AUTHORITIES.READ, MODEL_POLICY_AUTHORITIES.PUBLISH_REQUEST],
  "model-policy-recovery": [MODEL_POLICY_AUTHORITIES.READ, MODEL_POLICY_AUTHORITIES.PUBLICATION_RECOVER],
  "model-policy-audit-recovery": [MODEL_POLICY_AUTHORITIES.AUDIT_RECOVER],
  "model-policy-credential-admin": [MODEL_POLICY_AUTHORITIES.CREDENTIAL_ADMIN],
  "model-policy-credential-incident-revoker": [MODEL_POLICY_AUTHORITIES.CREDENTIAL_INCIDENT_REVOKE],
  "model-policy-credential-holder": [MODEL_POLICY_AUTHORITIES.CREDENTIAL_ENROLL],
  "model-policy-production": [MODEL_POLICY_AUTHORITIES.PRODUCTION],
  "model-policy-trust-requester": [MODEL_POLICY_AUTHORITIES.TRUST_READ, MODEL_POLICY_AUTHORITIES.TRUST_REQUEST],
  "model-policy-trust-approver": [MODEL_POLICY_AUTHORITIES.TRUST_READ, MODEL_POLICY_AUTHORITIES.TRUST_APPROVE],
  "model-promotion-emergency-requester": [AUTHORITIES.MODEL_PROMOTION_EMERGENCY_REQUEST],
  "model-promotion-emergency-authorizer": [AUTHORITIES.MODEL_PROMOTION_EMERGENCY_AUTHORIZE],
  "model-promotion-retirement-operator": [AUTHORITIES.MODEL_PROMOTION_RETIRE],
  "model-promotion-production": [AUTHORITIES.MODEL_PROMOTION_SCOPE_PRODUCTION]
});

export interface OidcProfile extends Record<string, unknown> {
  userId?: unknown;
  sub?: unknown;
  iss?: unknown;
  authorities?: unknown;
  groups?: unknown;
  roles?: unknown;
}

export interface OidcUserSnapshot {
  profile?: OidcProfile;
  access_token?: unknown;
  expires_at?: unknown;
  expired?: boolean;
}

interface OidcClientSessionSource {
  getUser(): Promise<OidcUserSnapshot | null>;
  completeLoginCallback(): Promise<OidcUserSnapshot>;
}

interface OidcSessionSnapshotInput {
  profile?: OidcProfile;
  session?: Partial<AnalystSession> | null;
  accessToken?: unknown;
  state?: unknown;
}

export interface OidcSessionSource {
  getSession(): AnalystSession;
  setSession(nextSession: AnalystSession): void;
  getAccessToken(): string;
  setAccessToken(nextAccessToken: unknown): void;
  getState(): SessionState;
  setState(nextState: unknown): void;
  replace(nextSnapshot: OidcSessionSnapshotInput): void;
  refresh?: () => Promise<AnalystSession>;
  completeLoginCallback?: () => Promise<AnalystSession>;
  clear?: () => void;
}

interface NormalizedOidcSessionSnapshot {
  session: AnalystSession;
  accessToken: string;
  state: SessionState;
}

export function createInMemoryOidcSessionSource(initialState: OidcSessionSnapshotInput = {}): OidcSessionSource {
  let snapshot = normalizeOidcSessionSnapshot(initialState);

  return {
    getSession: () => snapshot.session,
    setSession(nextSession) {
      snapshot = normalizeOidcSessionSnapshot({ ...snapshot, session: nextSession });
    },
    getAccessToken: () => snapshot.accessToken,
    setAccessToken(nextAccessToken) {
      snapshot = normalizeOidcSessionSnapshot({ ...snapshot, accessToken: nextAccessToken });
    },
    getState: () => snapshot.state,
    setState(nextState) {
      snapshot = normalizeOidcSessionSnapshot({ ...snapshot, state: nextState });
    },
    replace(nextSnapshot) {
      snapshot = normalizeOidcSessionSnapshot(nextSnapshot);
    }
  };
}

export function createOidcSessionSource(
  oidcClient: OidcClientSessionSource,
  initialState: OidcSessionSnapshotInput = {}
): OidcSessionSource {
  const source = createInMemoryOidcSessionSource(initialState);
  return {
    ...source,
    async refresh() {
      source.replace(snapshotFromOidcUser(await oidcClient.getUser()));
      return source.getSession();
    },
    async completeLoginCallback() {
      source.replace(snapshotFromOidcUser(await oidcClient.completeLoginCallback()));
      return source.getSession();
    },
    clear() {
      source.replace({});
    }
  };
}

export function oidcAuthHeaders(accessToken: unknown): AuthHeaders {
  const normalizedAccessToken = normalizeAccessToken(accessToken);
  return normalizedAccessToken ? { Authorization: `Bearer ${normalizedAccessToken}` } : {};
}

export function mapOidcProfileToSession(profile: OidcProfile = {}): AnalystSession {
  return normalizeSession({
    userId: profile.userId || profile.sub || "",
    issuer: profile.iss || "",
    subject: profile.sub || "",
    roles: resolveRoles(profile),
    extraAuthorities: resolveExtraAuthorities(profile)
  });
}

export function normalizeOidcSessionSnapshot(input: OidcSessionSnapshotInput = {}): NormalizedOidcSessionSnapshot {
  const session = normalizeSession(resolveSessionInput(input));
  const accessToken = normalizeAccessToken(input.accessToken);
  return { session, accessToken, state: normalizeSourceState(input.state, session, accessToken) };
}

export function snapshotFromOidcUser(user: OidcUserSnapshot | null | undefined): NormalizedOidcSessionSnapshot {
  if (!user) return normalizeOidcSessionSnapshot({});
  const expiresAt = normalizeExpiresAt(user.expires_at);
  return normalizeOidcSessionSnapshot({
    profile: user.profile || {},
    accessToken: user.access_token,
    state: { status: resolveUserStatus(user, expiresAt), expiresAt }
  });
}

function normalizeAccessToken(accessToken: unknown): string {
  return typeof accessToken === "string" ? accessToken.trim() : "";
}

function normalizeSourceState(state: unknown, session: AnalystSession, accessToken: string): SessionState {
  const normalizedStatus = normalizeStatus(state, session, accessToken);
  const expiresAt = isRecord(state) ? state.expiresAt : undefined;
  return { status: normalizedStatus, expiresAt: typeof expiresAt === "string" && expiresAt ? expiresAt : null };
}

function normalizeStatus(state: unknown, session: AnalystSession, accessToken: string): SessionState["status"] {
  const sourceStatus = isRecord(state) ? state.status : undefined;
  const validStatus = Object.values(SESSION_STATES).find((candidate) => candidate === sourceStatus);
  if (validStatus) return validStatus;
  return session.userId && accessToken ? SESSION_STATES.AUTHENTICATED : SESSION_STATES.UNAUTHENTICATED;
}

function resolveSessionInput(input: OidcSessionSnapshotInput): Partial<AnalystSession> {
  if (input.profile) return mapOidcProfileToSession(input.profile);
  const session = input.session;
  return session && typeof session === "object"
    ? {
      userId: session.userId,
      actorId: session.actorId,
      issuer: session.issuer,
      subject: session.subject,
      roles: session.roles,
      extraAuthorities: session.extraAuthorities
    }
    : { userId: "", roles: [], extraAuthorities: [] };
}

function resolveRoles(profile: OidcProfile): unknown {
  const groupRoles = resolveRolesFromGroups(profile.groups);
  return groupRoles.length > 0 ? groupRoles : profile.roles || [];
}

function resolveRolesFromGroups(groups: unknown): DemoRole[] {
  if (!Array.isArray(groups)) return [];
  return groups.flatMap((group): DemoRole[] => {
    const role = OIDC_GROUP_ROLE_MAPPING[String(group).trim()];
    return role ? [role] : [];
  });
}

function resolveExtraAuthorities(profile: OidcProfile): string[] {
  const claimed = Array.isArray(profile.authorities)
    ? profile.authorities.map(String)
    : typeof profile.authorities === "string" ? profile.authorities.split(",") : [];
  const fromGroups = Array.isArray(profile.groups)
    ? profile.groups.flatMap((group) => OIDC_GROUP_AUTHORITY_MAPPING[String(group).trim()] || [])
    : [];
  return [...new Set([...claimed, ...fromGroups].map((authority) => authority.trim()).filter(Boolean))];
}

function normalizeExpiresAt(expiresAt: unknown): string | null {
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null;
  return new Date(expiresAt * 1000).toISOString();
}

function resolveUserStatus(user: OidcUserSnapshot, expiresAt: string | null): SessionState["status"] | undefined {
  if (user.expired || (expiresAt && Date.parse(expiresAt) <= Date.now())) return SESSION_STATES.EXPIRED;
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
