/** Dedicated backend-owned authorities for institutional model policy workflows. */
export const MODEL_POLICY_AUTHORITIES = Object.freeze({
  READ: "model-policy:read",
  CREATE: "model-policy:create",
  SUBMIT: "model-policy:submit",
  APPROVE: "model-policy:approve",
  REJECT: "model-policy:reject",
  PUBLISH_REQUEST: "model-policy:publish:request",
  PUBLICATION_RECOVER: "model-policy:publication:recover",
  DIRECTORY_READ: "model-policy:directory:read",
  TRUST_READ: "model-policy:trust:read",
  TRUST_REQUEST: "model-policy:trust:request",
  TRUST_APPROVE: "model-policy:trust:approve",
  AUDIT_READ: "model-policy:audit:read",
  AUDIT_RECOVER: "model-policy:audit:recover",
  PRODUCTION: "model-policy:scope:production",
  CREDENTIAL_ENROLL: "model-policy:credential:enroll",
  CREDENTIAL_ADMIN: "model-policy:credential:admin",
  CREDENTIAL_INCIDENT_REVOKE: "model-policy:credential:incident-revoke"
} as const);

export type ModelPolicyAuthority = (typeof MODEL_POLICY_AUTHORITIES)[keyof typeof MODEL_POLICY_AUTHORITIES];

export const MODEL_POLICY_AUTHORITY_PREFIX = "model-policy:";
