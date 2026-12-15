import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiTransport } from "./apiTransport.js";

describe("api transport retry metadata", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("preserves Retry-After from an HTTP error response without exposing response bodies", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: "rate limited" }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": "7" }
    })));
    const request = createApiTransport({ baseUrl: "", session: null, authProvider: null });

    await expect(request("/api/read-only-resource")).rejects.toMatchObject({
      name: "ApiError",
      status: 429,
      retryAfter: "7"
    });
  });
});
