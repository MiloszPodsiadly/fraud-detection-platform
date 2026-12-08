import type { UserManager, UserManagerSettings, WebStorageStateStore } from "oidc-client-ts";
import type { OidcUserSnapshot } from "./oidcSessionSource.js";

const DEFAULT_SCOPE = "openid profile email";
const CALLBACK_PATH = "/auth/callback";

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
