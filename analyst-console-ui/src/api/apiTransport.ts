import { authHeadersForSession } from "../auth/authHeaders.js";
import type { AuthHeaders, RequestAuthProvider } from "../auth/authHeaders.js";
import { ApiError } from "./apiError.js";

interface ApiTransportOptions extends Omit<RequestInit, "headers"> {
  headers?: AuthHeaders;
  includeAuth?: boolean;
  maxResponseBytes?: number | null;
}

interface ApiTransportContext<Session> {
  baseUrl: string;
  session: Session;
  authProvider: RequestAuthProvider<Session> | null | undefined;
}

export function createApiTransport<Session>({ baseUrl, session, authProvider }: ApiTransportContext<Session>) {
  return async function request(path: string, options: ApiTransportOptions = {}): Promise<unknown> {
    const { includeAuth = true, headers = {}, maxResponseBytes = null, ...fetchOptions } = options;
    const requestHeaders: AuthHeaders = {
      "Content-Type": "application/json",
      ...(includeAuth ? authHeadersForSession(authProvider, session) : {}),
      ...headers
    };
    const useBff = authProvider?.kind === "bff";
    if (useBff) {
      delete requestHeaders.Authorization;
      delete requestHeaders.authorization;
    }

    const response = await fetch(baseUrl + path, {
      ...fetchOptions,
      ...(useBff ? { credentials: "same-origin" } : {}),
      headers: requestHeaders
    });

    if (!response.ok) {
      throw await readApiError(response, maxResponseBytes);
    }
    return response.status === 204 ? null : readJsonResponse(response, maxResponseBytes);
  };
}

async function readApiError(response: Response, maxResponseBytes: number | null): Promise<ApiError> {
  const { status } = response;
  const retryAfter = response.headers.get("Retry-After");
  const fallback = "Request failed with status " + status;
  let payload: unknown;
  try {
    payload = await readJsonResponse(response, maxResponseBytes);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return new ApiError({ status, message: fallback, retryAfter });
    }
    throw error;
  }

  if (!isJsonObject(payload)) {
    return new ApiError({ status, message: fallback, retryAfter });
  }

  const details = payload.details || payload.validationErrors || [];
  const entries: unknown[] = Array.isArray(details) ? details : [];
  const messages = entries.filter((entry) => typeof entry === "string");
  const detailText = messages.length > 0 ? " " + messages.join(" ") : "";
  const message = typeof payload.message === "string" && payload.message ? payload.message : fallback;
  return new ApiError({ status, error: payload.error, message: message + detailText, details, retryAfter });
}

function isJsonObject(payload: unknown): payload is Record<string, unknown> {
  return typeof payload === "object" && payload !== null && !Array.isArray(payload);
}

async function readJsonResponse(response: Response, maxResponseBytes: number | null): Promise<unknown> {
  return maxResponseBytes === null ? response.json() : readBoundedJsonResponse(response, maxResponseBytes);
}

async function readBoundedJsonResponse(response: Response, maximumBytes: number): Promise<unknown> {
  const reader = response.body?.getReader?.();
  if (!reader) {
    throw new Error("ENGINE_INTELLIGENCE_RESPONSE_BODY_UNAVAILABLE");
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value.byteLength === 0) {
      continue;
    }
    totalBytes += value.byteLength;
    if (totalBytes > maximumBytes) {
      await reader.cancel().catch(() => {});
      throw new Error("ENGINE_INTELLIGENCE_RESPONSE_BYTES_INVALID");
    }
    chunks.push(value);
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new Error("ENGINE_INTELLIGENCE_RESPONSE_JSON_INVALID");
  }
}
