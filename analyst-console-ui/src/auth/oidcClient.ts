import type { UserManager, UserManagerSettings, WebStorageStateStore } from "oidc-client-ts";
import type { OidcUserSnapshot } from "./oidcSessionSource.js";

const DEFAULT_SCOPE = "openid profile email";
const CALLBACK_PATH = "/auth/callback";
const RETURN_PATH_KEY = "fdp.oidc.return-path";
const RETURN_QUERY_KEYS = new Set([
  "workspace",
  "alertId",
  "fraudCaseId",
  "suspiciousTransactionId",
  "linkedAlertContext",
  "transactionId",
  "scoringOccurrenceToken"
]);
const WORKSPACE_VALUES = new Set([
  "transaction-scoring",
  "fraud-transaction",
  "suspicious-transactions",
  "analyst",
  "reports",
  "shadow-performance",
  "policy-governance",
  "policy-security",
  "compliance"
]);

type OidcEnvironment = Partial<Pick<ImportMetaEnv,
  "VITE_OIDC_AUTHORITY" | "VITE_OIDC_CLIENT_ID" | "VITE_OIDC_REDIRECT_URI"
  | "VITE_OIDC_POST_LOGOUT_REDIRECT_URI" | "VITE_OIDC_SCOPE">>;
type OidcSettings = Pick<UserManagerSettings,
  "authority" | "client_id" | "redirect_uri" | "post_logout_redirect_uri" | "scope" | "response_type">;
type UserManagerConstructor = new (settings: UserManagerSettings) => UserManager;
type UserStoreConstructor = typeof WebStorageStateStore;
interface OidcSdk {
  UserManager: UserManagerConstructor;
  WebStorageStateStore: UserStoreConstructor;
}
interface OidcClientOptions {
  settings?: OidcSettings;
  loadOidcSdk?: () => Promise<OidcSdk>;
}

export interface OidcClient {
  hasConfiguration(): boolean;
  getUser(): Promise<OidcUserSnapshot | null>;
  beginLogin(): Promise<void>;
  completeLoginCallback(): Promise<OidcUserSnapshot>;
  beginLogout(): Promise<void>;
  consumeLoginReturnPath(): string | null;
}

export function createOidcClientSettings(env: OidcEnvironment = import.meta.env): OidcSettings {
  return {
    authority: normalizeEnv(env.VITE_OIDC_AUTHORITY),
    client_id: normalizeEnv(env.VITE_OIDC_CLIENT_ID),
    redirect_uri: normalizeEnv(env.VITE_OIDC_REDIRECT_URI),
    post_logout_redirect_uri: normalizeEnv(env.VITE_OIDC_POST_LOGOUT_REDIRECT_URI),
    scope: normalizeEnv(env.VITE_OIDC_SCOPE) || DEFAULT_SCOPE,
    response_type: "code"
  };
}

export function isOidcCallbackPath(pathname: string = window.location.pathname): boolean {
  return pathname === CALLBACK_PATH;
}

export function createOidcClient({
  settings = createOidcClientSettings(),
  loadOidcSdk = defaultLoadOidcSdk
}: OidcClientOptions = {}): OidcClient {
  let userManagerPromise: Promise<UserManager> | null = null;

  return {
    hasConfiguration: () => Boolean(settings.authority && settings.client_id && settings.redirect_uri),
    async getUser() {
      const userManager = await getUserManager();
      return userManager.getUser();
    },
    async beginLogin() {
      preserveCurrentReturnPath();
      const userManager = await getUserManager();
      if (typeof userManager.removeUser === "function") await userManager.removeUser();
      await userManager.signinRedirect();
    },
    async completeLoginCallback() {
      const userManager = await getUserManager();
      return userManager.signinRedirectCallback();
    },
    async beginLogout() {
      const userManager = await getUserManager();
      const user = typeof userManager.getUser === "function" ? await userManager.getUser() : null;
      const args = compactLogoutArgs({
        client_id: settings.client_id,
        id_token_hint: user?.id_token,
        post_logout_redirect_uri: settings.post_logout_redirect_uri
      });
      await userManager.signoutRedirect(args);
    },
    consumeLoginReturnPath() {
      return consumePreservedReturnPath();
    }
  };

  async function getUserManager(): Promise<UserManager> {
    if (!userManagerPromise) {
      userManagerPromise = loadOidcSdk().then(({ UserManager: Manager, WebStorageStateStore: Store }) => {
        if (!settings.authority || !settings.client_id || !settings.redirect_uri) {
          throw new Error("OIDC client is missing authority, client_id, or redirect_uri configuration.");
        }
        return new Manager({ ...settings, userStore: createUserStore(Store) });
      });
    }
    return userManagerPromise;
  }
}

function preserveCurrentReturnPath(): void {
  if (typeof window === "undefined" || isOidcCallbackPath()) return;
  const returnPath = normalizeApplicationReturnPath(`${window.location.pathname}${window.location.search}`);
  if (!returnPath) return;
  try {
    window.sessionStorage.setItem(RETURN_PATH_KEY, returnPath);
  } catch {
    // Login remains available when session storage is disabled; callback then returns to the application root.
  }
}

function consumePreservedReturnPath(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.sessionStorage.getItem(RETURN_PATH_KEY);
    window.sessionStorage.removeItem(RETURN_PATH_KEY);
    return stored ? normalizeApplicationReturnPath(stored) : null;
  } catch {
    return null;
  }
}

function normalizeApplicationReturnPath(candidate: string): string | null {
  if (!candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\")) return null;
  let url: URL;
  try {
    url = new URL(candidate, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin || url.pathname === CALLBACK_PATH || url.pathname.startsWith(`${CALLBACK_PATH}/`)) {
    return null;
  }

  const params = new URLSearchParams(url.search);
  for (const key of [...params.keys()]) {
    if (!RETURN_QUERY_KEYS.has(key)) params.delete(key);
  }
  const workspace = params.get("workspace");
  if (workspace && !WORKSPACE_VALUES.has(workspace)) params.delete("workspace");
  for (const key of ["alertId", "fraudCaseId", "suspiciousTransactionId", "transactionId", "scoringOccurrenceToken"]) {
    const value = params.get(key);
    if (value !== null && (!value.trim() || value.length > 256)) params.delete(key);
  }
  if (params.get("linkedAlertContext") !== "1") params.delete("linkedAlertContext");
  const query = params.toString();
  return `${url.pathname}${query ? `?${query}` : ""}`;
}

async function defaultLoadOidcSdk(): Promise<OidcSdk> {
  const sdk = await import("oidc-client-ts");
  return { UserManager: sdk.UserManager, WebStorageStateStore: sdk.WebStorageStateStore };
}

function createUserStore(Store: UserStoreConstructor): WebStorageStateStore | undefined {
  if (typeof window === "undefined" || !window.sessionStorage) return undefined;
  return new Store({ store: window.sessionStorage });
}

function normalizeEnv(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function compactLogoutArgs(args: {
  client_id?: string;
  id_token_hint?: string;
  post_logout_redirect_uri?: string;
}): { client_id?: string; id_token_hint?: string; post_logout_redirect_uri?: string } {
  return {
    ...(normalizeEnv(args.client_id) ? { client_id: args.client_id } : {}),
    ...(normalizeEnv(args.id_token_hint) ? { id_token_hint: args.id_token_hint } : {}),
    ...(normalizeEnv(args.post_logout_redirect_uri)
      ? { post_logout_redirect_uri: args.post_logout_redirect_uri }
      : {})
  };
}
