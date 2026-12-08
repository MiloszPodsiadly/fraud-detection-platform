export type AuthHeaders = Record<string, string>;

export interface RequestAuthProvider<Session> {
  kind?: string;
  getRequestHeaders?: (session: Session) => AuthHeaders | null | undefined;
}

export function authHeadersForSession<Session>(
  authProvider: RequestAuthProvider<Session> | null | undefined,
  session: Session
): AuthHeaders {
  if (!authProvider || typeof authProvider.getRequestHeaders !== "function") {
    return {};
  }

  return authProvider.getRequestHeaders(session) || {};
}
