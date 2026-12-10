import { useCallback, useEffect, useState } from "react";
import { noticeForWorkspaceRefreshResult } from "./workspaceRefreshNotice.js";

import type { WorkspaceRefreshNotice } from "./workspaceRefreshNotice.js";

export function useWorkspaceRefreshNotice(workspaceKey: string) {
  const [refreshNotice, setRefreshNotice] = useState<WorkspaceRefreshNotice | null>(null);

  useEffect(() => {
    setRefreshNotice(null);
  }, [workspaceKey]);

  const consumeRefreshResult = useCallback(<Result,>(result: Result): Result => {
    const nextNotice = noticeForWorkspaceRefreshResult(result);
    setRefreshNotice(nextNotice);
    return result;
  }, []);

  return {
    refreshNotice,
    consumeRefreshResult
  };
}
