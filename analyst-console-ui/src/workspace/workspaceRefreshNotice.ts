export interface WorkspaceRefreshNotice {
  tone: "warning";
  title: string;
  message: string;
}

export function noticeForWorkspaceRefreshResult(result: unknown): WorkspaceRefreshNotice | null {
  if (!isRecord(result) || result.refreshed === true) {
    return null;
  }
  if (result.reason === "blocked-session") {
    return null;
  }
  if (result.reason === "refresh-failed") {
    return {
      tone: "warning",
      title: "Refresh could not start.",
      message: "Refresh could not be started. Try again."
    };
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
