const MAX_TRACKED_WRITES = 256;

type WriteToken = object;
type WriteState =
  | { status: "in-flight"; token: WriteToken }
  | { status: "uncertain" | "recorded"; token: null };
export type WriteStatus = WriteState["status"] | "idle" | "unavailable";
type Listener = () => void;

// Lives for one WorkspaceRuntimeProvider instance. It stores only bounded write state,
// never request bodies or feedback responses; unresolved entries survive panel remounts.
export function createFraudFeedbackWriteCoordinator() {
  const writes = new Map<string, WriteState>();
  const listeners = new Set<Listener>();

  return {
    getStatus(ownerKey: unknown, transactionId: unknown): WriteStatus {
      const key = operationKey(ownerKey, transactionId);
      return key ? writes.get(key)?.status || "idle" : "unavailable";
    },

    reserve(ownerKey: unknown, transactionId: unknown): WriteToken | null {
      const key = operationKey(ownerKey, transactionId);
      if (!key || writes.has(key) || !makeRoom(writes)) {
        return null;
      }
      const token = {};
      writes.set(key, { status: "in-flight", token });
      notify(listeners);
      return token;
    },

    markUncertain(ownerKey: unknown, transactionId: unknown, token: WriteToken) {
      const key = operationKey(ownerKey, transactionId);
      if (!key) {
        return;
      }
      const current = writes.get(key);
      if (!current || current.token !== token || current.status !== "in-flight") {
        return;
      }
      writes.set(key, { status: "uncertain", token: null });
      notify(listeners);
    },

    markRecorded(ownerKey: unknown, transactionId: unknown, token?: WriteToken | null) {
      const key = operationKey(ownerKey, transactionId);
      if (!key) {
        return;
      }
      const current = writes.get(key);
      if (token && current?.token !== token) {
        return;
      }
      if (!current && !makeRoom(writes)) {
        return;
      }
      writes.set(key, { status: "recorded", token: null });
      notify(listeners);
    },

    release(ownerKey: unknown, transactionId: unknown, token: WriteToken) {
      const key = operationKey(ownerKey, transactionId);
      if (!key) {
        return;
      }
      const current = writes.get(key);
      if (!current || current.token !== token || current.status !== "in-flight") {
        return;
      }
      writes.delete(key);
      notify(listeners);
    },

    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

function operationKey(ownerKey: unknown, transactionId: unknown): string | null {
  if (typeof ownerKey !== "string" || ownerKey.length === 0
      || typeof transactionId !== "string" || transactionId.length === 0) {
    return null;
  }
  return JSON.stringify([ownerKey, transactionId]);
}

function makeRoom(writes: Map<string, WriteState>): boolean {
  if (writes.size < MAX_TRACKED_WRITES) {
    return true;
  }
  for (const [key, state] of writes) {
    if (state.status === "recorded") {
      writes.delete(key);
      return true;
    }
  }
  return false;
}

function notify(listeners: Set<Listener>): void {
  listeners.forEach((listener) => listener());
}
