export const WORKSPACE_DETAIL_RUNTIME_STATE = Object.freeze({
  AVAILABLE: "available",
  NOT_MOUNTED: "not-mounted"
} as const);

type WorkspaceDetailRuntimeState = (typeof WORKSPACE_DETAIL_RUNTIME_STATE)[keyof typeof WORKSPACE_DETAIL_RUNTIME_STATE];

export function normalizeWorkspaceDetailRuntimeState(state: unknown): WorkspaceDetailRuntimeState {
  return state === WORKSPACE_DETAIL_RUNTIME_STATE.AVAILABLE
    ? WORKSPACE_DETAIL_RUNTIME_STATE.AVAILABLE : WORKSPACE_DETAIL_RUNTIME_STATE.NOT_MOUNTED;
}

export function isWorkspaceDetailRuntimeAvailable(state: unknown): boolean {
  return normalizeWorkspaceDetailRuntimeState(state) === WORKSPACE_DETAIL_RUNTIME_STATE.AVAILABLE;
}
