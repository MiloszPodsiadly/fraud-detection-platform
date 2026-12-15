export function isAbortError(error: unknown): boolean {
  const canHaveProperties = (typeof error === "object" && error !== null) || typeof error === "function";
  return canHaveProperties && "name" in error && error.name === "AbortError";
}
