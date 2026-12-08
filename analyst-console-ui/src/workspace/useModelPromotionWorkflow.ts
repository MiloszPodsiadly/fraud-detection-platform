import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import { createIdempotencyKey } from "../utils/idempotencyKey.js";
import { confirmPolicyAssertion } from "../governance/policyWebAuthn.js";
import { isOrderedCanonicalUtcTimestamp } from "../governance/canonicalUtcTimestamp.js";
import { hasExactKeys, isPlainObject, isSha256 } from "../governance/modelEvaluationGovernanceValidation.js";
import type {
  LifecycleState, ModelPromotionAssessment, ModelPromotionSelector, ModelPromotionState, ReviewOutcome
} from "../governance/modelPromotionContracts.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";
import { useOptionalWorkspaceRuntime } from "./useWorkspaceRuntime.js";

const SIGNED_PENDING_KEY = "model-promotion-pending-signed-review";
const SIGNED_PENDING_VERSION = 1;
const ACTOR_ID_PATTERN = /^oidc:[a-f0-9]{64}$/;
const SELECTION_FIELDS = [
  "modelName", "modelVersion", "featureContractVersion", "modelArtifactSha256",
  "environment", "intendedUse", "fromInclusive", "toInclusive"
] as const;

type PromotionClient = Pick<NonNullable<WorkspaceRuntime["apiClient"]>,
  "getModelPromotionState" | "getModelPromotionAssessment" | "registerModelPromotionCandidate"
  | "proposeModelPromotionTransition" | "proposeModelRetirement" | "reviewModelPromotionProposal"
  | "startSignedModelPromotionReview" | "finishSignedModelPromotionReview" | "getSignedModelPromotionReviewOperation">;
type Selection = ModelPromotionSelector & { fromInclusive: string; toInclusive: string };
type CheckContext = () => Promise<boolean>;
type MutationResult = { ok: true; recovered?: true } | { ok: false; error?: unknown; reason?: "rationale-required" };
type ReceiptMetadata = { operationId: string; approvalId: string; outcome: ReviewOutcome; rationaleSha256: string };
type SignedReviewOperation = { payload: ReceiptMetadata; proposalId: string };
type MutationCommand = {
  send: (client: PromotionClient, isCurrent: CheckContext | null) => Promise<unknown>;
  signed?: SignedReviewOperation;
};
type SignedReviewContext = { ownerKey: string; selectionHash: string; boundaryKey: string };
type PendingSignedReview = SignedReviewOperation & {
  checkOnly: true;
  mutationSelection: Selection;
  ownerKey: string;
  selectionHash: string;
};
type StoredSignedReview = Pick<PendingSignedReview, "payload" | "proposalId" | "ownerKey" | "selectionHash">
  & { version: typeof SIGNED_PENDING_VERSION };
type RetryableMutation = PendingSignedReview
  | { checkOnly: false; command: MutationCommand; mutationSelection: Selection };

interface ModelPromotionWorkflowOptions {
  enabled?: boolean;
  apiClient?: PromotionClient | null;
}

class ModelPromotionWorkflowError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

export function useModelPromotionWorkflow({ enabled = true, apiClient }: ModelPromotionWorkflowOptions = {}) {
  const runtime = useOptionalWorkspaceRuntime();
  const client = apiClient !== undefined ? apiClient : runtime?.apiClient;
  const boundaryKey = runtime?.sessionOwnerBoundaryKey || "";
  const sessionBootstrapPending = runtime?.sessionBootstrapPending;
  const sessionStatus = runtime?.sessionState?.status;
  const owner = useMemo(() => ({ boundaryKey, client, enabled, sessionBootstrapPending, sessionStatus }),
    [boundaryKey, client, enabled, sessionBootstrapPending, sessionStatus]);
  const runtimeRef = useRef(runtime);
  const enabledRef = useRef(enabled);
  const clientRef = useRef(client);
  runtimeRef.current = runtime;
  enabledRef.current = enabled;
  clientRef.current = client;

  const [loadedState, setLoadedState] = useState<{ value: ModelPromotionState; selection: Selection } | null>(null);
  const [assessment, setAssessment] = useState<ModelPromotionAssessment | null>(null);
  const [stateError, setStateError] = useState<unknown>(null);
  const [assessmentError, setAssessmentError] = useState<unknown>(null);
  const [mutationError, setMutationError] = useState<unknown>(null);
  const [hasRetryableMutation, setHasRetryableMutation] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const selectionRef = useRef<Selection | null>(null);
  const sequenceRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const mutationInFlightRef = useRef(false);
  const mutationSequenceRef = useRef(0);
  const retryableMutationRef = useRef<RetryableMutation | null>(null);
  const ownerRef = useRef<typeof owner | null>(null);

  const cancelRead = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    sequenceRef.current += 1;
    setIsLoading(false);
  }, []);

  const clear = useCallback((discardPending = false) => {
    cancelRead();
    mutationSequenceRef.current += 1;
    const unresolved = !discardPending && retryableMutationRef.current?.checkOnly;
    if (discardPending) {
      clearPersistedSignedReview();
      retryableMutationRef.current = null;
    } else if (!unresolved) {
      retryableMutationRef.current = null;
    }
    selectionRef.current = null;
    setLoadedState(null);
    setAssessment(null);
    setStateError(null);
    setAssessmentError(null);
    if (!unresolved || discardPending) setMutationError(null);
    setHasRetryableMutation(Boolean(unresolved));
    setIsMutating(mutationInFlightRef.current);
  }, [cancelRead]);

  const hasCurrentOwnerContext = useCallback(() => Boolean(client && clientRef.current === client
    && ownerRef.current === owner && enabledRef.current
    && workflowOwnerContextIsCurrent(runtimeRef.current, owner.boundaryKey)), [client, owner]);

  const load = useCallback(async (selected: Selection | null = selectionRef.current, { preserveMutationError = false } = {}) => {
    if (!hasCurrentOwnerContext() || !client || !selected) return null;

    const selection = { ...selected };
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const sequence = sequenceRef.current + 1;
    sequenceRef.current = sequence;
    const isCurrent = () => sequenceRef.current === sequence && !controller.signal.aborted && hasCurrentOwnerContext();
    selectionRef.current = selection;
    setIsLoading(true);
    setLoadedState(null);
    setAssessment(null);
    setStateError(null);
    setAssessmentError(null);

    const currentRuntime = runtimeRef.current;
    if (currentRuntime) {
      const ownerKey = await resolveTrustedOwnerKey(currentRuntime);
      const selectionHash = await selectionDigest(selection);
      if (!isCurrent()) return null;

      if (!ownerKey || !selectionHash) {
        if (!currentRuntime.sessionBootstrapPending) {
          clearPersistedSignedReview();
          discardInMemorySignedReview();
        }
      } else {
        const inMemory = retryableMutationRef.current;
        if (inMemory?.checkOnly
            && (inMemory.ownerKey !== ownerKey || inMemory.selectionHash !== selectionHash)) {
          forgetSignedReview(inMemory.payload.operationId, inMemory.ownerKey);
          discardInMemorySignedReview();
        }
        if (!retryableMutationRef.current?.checkOnly) {
          const restored = restoredSignedReview(ownerKey, selectionHash, selection);
          if (restored) {
            retryableMutationRef.current = restored;
            setHasRetryableMutation(true);
            const uncertain = new ModelPromotionWorkflowError(
              `Outcome uncertain for operation ${restored.payload.operationId}. Check its durable receipt.`, "UNCERTAIN_OUTCOME");
            setMutationError(uncertain);
          }
        }
      }
    } else if (!retryableMutationRef.current?.checkOnly) {
      // No runtime identity means this caller cannot safely recover browser-persisted work.
      clearPersistedSignedReview();
    }

    if (!preserveMutationError && !retryableMutationRef.current?.checkOnly) {
      retryableMutationRef.current = null;
      setMutationError(null);
      setHasRetryableMutation(false);
    }

    const hasSupportedEvidenceWindow = isOrderedCanonicalUtcTimestamp(selection.fromInclusive, selection.toInclusive);
    const [stateResult, assessmentResult] = await Promise.all([
      Promise.allSettled([client.getModelPromotionState(selection, { signal: controller.signal })]),
      hasSupportedEvidenceWindow
        ? Promise.allSettled([client.getModelPromotionAssessment(selection, { signal: controller.signal })])
        : Promise.resolve(null)
    ]).then(([stateResults, assessmentResults]) => [stateResults[0], assessmentResults?.[0] ?? null] as const);
    if (!isCurrent()) return null;
    if (stateResult.status === "fulfilled") setLoadedState({ value: stateResult.value, selection });
    else if (!isAbortError(stateResult.reason)) setStateError(stateResult.reason);
    if (assessmentResult?.status === "fulfilled") setAssessment(assessmentResult.value);
    else if (assessmentResult?.status === "rejected" && !isAbortError(assessmentResult.reason)) {
      setAssessmentError(assessmentResult.reason);
    }
    setIsLoading(false);
    if (controllerRef.current === controller) controllerRef.current = null;
    return null;
  }, [client, hasCurrentOwnerContext]);
  const loadRef = useRef(load);
  loadRef.current = load;

  const mutate = useCallback(async (command: MutationCommand, mutationSelection: Selection): Promise<MutationResult> => {
    if (!client || !hasCurrentOwnerContext() || mutationInFlightRef.current
        || retryableMutationRef.current?.checkOnly) return { ok: false };
    const signed = command.signed;
    const mutationSequence = mutationSequenceRef.current;
    mutationInFlightRef.current = true;
    setIsMutating(true);
    setMutationError(null);
    retryableMutationRef.current = null;
    setHasRetryableMutation(false);

    let signedContext: SignedReviewContext | null = null;
    try {
      if (signed) {
        const currentRuntime = runtimeRef.current;
        const ownerKey = await resolveTrustedOwnerKey(currentRuntime);
        const selectionHash = await selectionDigest(mutationSelection);
        const boundaryKey = currentRuntime?.sessionOwnerBoundaryKey || "";
        const context = ownerKey && selectionHash ? { ownerKey, selectionHash, boundaryKey } : null;
        if (!context || !(await isCurrentSignedReviewContext(context, mutationSelection))) {
          const error = new ModelPromotionWorkflowError("Signed review requires the current authenticated institutional session.",
            "SIGNED_REVIEW_OWNER_UNAVAILABLE");
          if (mutationSequence === mutationSequenceRef.current) setMutationError(error);
          return { ok: false, error };
        }
        signedContext = context;
      }

      if (mutationSequence !== mutationSequenceRef.current || !hasCurrentOwnerContext()) return { ok: false };
      const submittedContext = signedContext;
      await command.send(client, submittedContext
        ? () => isCurrentSignedReviewContext(submittedContext, mutationSelection)
        : null);
      if (signedContext
          && !(await isCurrentSignedReviewContext(signedContext, mutationSelection))) return { ok: false };
      if (mutationSequence === mutationSequenceRef.current) {
        if (sameSelection(mutationSelection, selectionRef.current)) await loadRef.current(selectionRef.current);
        retryableMutationRef.current = null;
        setHasRetryableMutation(false);
      }
      return { ok: true };
    } catch (error) {
      if (signed && isRetryableMutationError(error)
          && mutationSequence === mutationSequenceRef.current
          && signedContext
          && await isCurrentSignedReviewContext(signedContext, mutationSelection)) {
        try {
          const receiptClient = clientRef.current;
          if (!receiptClient) return { ok: false };
          await verifySignedReviewReceipt(receiptClient, signed.payload, signed.proposalId);
          if (!(await isCurrentSignedReviewContext(signedContext, mutationSelection))) return { ok: false };
          forgetSignedReview(signed.payload.operationId, signedContext.ownerKey);
          if (mutationSequence === mutationSequenceRef.current) {
            if (sameSelection(mutationSelection, selectionRef.current)) await loadRef.current(selectionRef.current);
            setMutationError(null);
          }
          return { ok: true, recovered: true };
        } catch (lookupFailure) {
          if (!(await isCurrentSignedReviewContext(signedContext, mutationSelection))) return { ok: false };
          const uncertain = new ModelPromotionWorkflowError(
            `Outcome uncertain for operation ${signed.payload.operationId}. Check its durable receipt; the passkey assertion was discarded.`,
            "UNCERTAIN_OUTCOME");
          if (mutationSequence === mutationSequenceRef.current) {
            retryableMutationRef.current = {
              ...signed,
              mutationSelection,
              checkOnly: true,
              ownerKey: signedContext.ownerKey,
              selectionHash: signedContext.selectionHash
            };
            rememberSignedReview(signed.payload, signed.proposalId, signedContext);
            setHasRetryableMutation(true);
            setMutationError(isReceiptConflict(lookupFailure) ? lookupFailure : uncertain);
          }
          return { ok: false, error: isReceiptConflict(lookupFailure) ? lookupFailure : uncertain };
        }
      }
      if (mutationSequence === mutationSequenceRef.current) {
        setMutationError(error);
        if (!signed && isRetryableMutationError(error)) {
          retryableMutationRef.current = { checkOnly: false, command, mutationSelection };
          setHasRetryableMutation(true);
        }
        if (httpStatus(error) === 409 && sameSelection(mutationSelection, selectionRef.current)) {
          await loadRef.current(selectionRef.current, { preserveMutationError: true });
        }
      }
      return { ok: false, error };
    } finally {
      mutationInFlightRef.current = false;
      setIsMutating(false);
    }
  }, [client, hasCurrentOwnerContext]);

  const retryLastMutation = useCallback(async (): Promise<MutationResult> => {
    if (!client || !hasCurrentOwnerContext()) return { ok: false };
    const retry = retryableMutationRef.current;
    if (!retry) return { ok: false };
    if (retry.checkOnly) {
      if (mutationInFlightRef.current || !sameSelection(retry.mutationSelection, selectionRef.current))
        return { ok: false };
      mutationInFlightRef.current = true;
      setIsMutating(true);
      const retrySequence = mutationSequenceRef.current;
      let retryContext: SignedReviewContext | null = null;
      try {
        const currentRuntime = runtimeRef.current;
        const boundaryKey = currentRuntime?.sessionOwnerBoundaryKey || "";
        const ownerKey = await resolveTrustedOwnerKey(currentRuntime);
        const selectionHash = await selectionDigest(retry.mutationSelection);
        const currentContext = ownerKey && selectionHash ? { ownerKey, selectionHash, boundaryKey } : null;
        retryContext = currentContext;
        if (!currentContext || currentContext.ownerKey !== retry.ownerKey
            || currentContext.selectionHash !== retry.selectionHash
            || !(await isCurrentSignedReviewContext(currentContext, retry.mutationSelection))) {
          forgetSignedReview(retry.payload.operationId, retry.ownerKey);
          if (retryableMutationRef.current === retry) discardInMemorySignedReview();
          return { ok: false };
        }
        await verifySignedReviewReceipt(client, retry.payload, retry.proposalId);
        if (retrySequence !== mutationSequenceRef.current
            || retryableMutationRef.current !== retry
            || !(await isCurrentSignedReviewContext(currentContext, retry.mutationSelection))) return { ok: false };
        forgetSignedReview(retry.payload.operationId, retry.ownerKey);
        retryableMutationRef.current = null;
        setHasRetryableMutation(false);
        setMutationError(null);
        await load(retry.mutationSelection);
        return { ok: true, recovered: true };
      } catch (error) {
        if (retrySequence !== mutationSequenceRef.current
            || retryableMutationRef.current !== retry
            || !(await isCurrentSignedReviewContext(retryContext, retry.mutationSelection))) return { ok: false };
        const uncertain = new ModelPromotionWorkflowError(
          `Outcome remains uncertain for operation ${retry.payload.operationId}.`, "UNCERTAIN_OUTCOME");
        setMutationError(isReceiptConflict(error) ? error : uncertain);
        return { ok: false, error };
      } finally {
        mutationInFlightRef.current = false;
        setIsMutating(false);
      }
    }
    return mutate(retry.command, retry.mutationSelection);
  }, [client, hasCurrentOwnerContext, mutate, load]);

  const register = useCallback(async (): Promise<MutationResult> => {
    const selection = selectionRef.current;
    if (!client || !selection || !hasCurrentOwnerContext()) return { ok: false };
    const payload = { selection: commandSelection(selection), operationId: createIdempotencyKey("model-promotion-register") };
    return mutate({ send: (client) => client.registerModelPromotionCandidate(payload) }, selection);
  }, [client, hasCurrentOwnerContext, mutate]);
  const review = useCallback(async (proposalId: string, outcome: ReviewOutcome, rationale: string): Promise<MutationResult> => {
    const selection = selectionRef.current;
    if (!client || !selection || !hasCurrentOwnerContext()) return { ok: false };
    const payload = await reviewPayload(outcome, rationale);
    if (!hasCurrentOwnerContext() || selection !== selectionRef.current) return { ok: false };
    if (selection.environment !== "PRODUCTION") {
      return mutate({ send: (client) => client.reviewModelPromotionProposal(proposalId, payload) }, selection);
    }

    const metadata = signedPayloadMetadata(payload);
    return mutate({
      signed: { payload: metadata, proposalId },
      send: async (client, isCurrent) => {
        const challenge = await client.startSignedModelPromotionReview(proposalId, payload);
        if (!await isCurrent?.()) {
          throw new ModelPromotionWorkflowError("Authenticated owner changed before signed review assertion.",
            "SIGNED_REVIEW_OWNER_CHANGED");
        }
        if (!isPlainObject(challenge) || typeof challenge.optionsJson !== "string" || typeof challenge.challengeId !== "string"
            || !challenge.optionsJson.trim() || !challenge.challengeId.trim()) {
          throw new ModelPromotionWorkflowError("The signed review challenge response is malformed.", "INVALID_SIGNED_REVIEW_CHALLENGE");
        }
        const responseJson: string = await confirmPolicyAssertion(challenge.optionsJson);
        if (!await isCurrent?.()) {
          throw new ModelPromotionWorkflowError("Authenticated owner changed before signed review completion.",
            "SIGNED_REVIEW_OWNER_CHANGED");
        }
        return client.finishSignedModelPromotionReview(proposalId,
          { intent: payload, challengeId: challenge.challengeId, responseJson });
      }
    }, selection);
  }, [client, hasCurrentOwnerContext, mutate]);

  const mutationCommand = useCallback(async (
    kind: "propose" | "retire", requestedTargetState: LifecycleState, rationale: string
  ): Promise<MutationResult> => {
    const selection = selectionRef.current;
    if (!client || !selection || loadedState?.selection !== selection || !hasCurrentOwnerContext()) return { ok: false };
    if (!isOrderedCanonicalUtcTimestamp(selection.fromInclusive, selection.toInclusive)) return { ok: false };
    if (!String(rationale || "").trim()) return { ok: false, reason: "rationale-required" };
    const prefix = kind === "retire" ? "model-promotion-retire" : "model-promotion-propose";
    const rationaleSha256 = await rationaleHash(rationale);
    if (!hasCurrentOwnerContext() || selectionRef.current !== selection) return { ok: false };
    const payload = {
      selection: commandSelection(selection), sourceState: loadedState.value.lifecycleState,
      expectedRevision: loadedState.value.currentRevision, fromInclusive: selection.fromInclusive,
      toInclusive: selection.toInclusive, operationId: createIdempotencyKey(prefix),
      proposalId: createIdempotencyKey("model-promotion-proposal"), rationale, rationaleSha256
    };
    if (kind === "propose") {
      return mutate({ send: (client) => client.proposeModelPromotionTransition({ ...payload, requestedTargetState }) }, selection);
    }
    return mutate({ send: (client) => client.proposeModelRetirement(payload) }, selection);
  }, [client, hasCurrentOwnerContext, loadedState, mutate]);
  const propose = useCallback((target: LifecycleState, rationale: string) => mutationCommand("propose", target, rationale), [mutationCommand]);
  const retire = useCallback((rationale: string) => mutationCommand("retire", "RETIRED", rationale), [mutationCommand]);

  useLayoutEffect(() => {
    if (owner.sessionBootstrapPending) return;
    if (!owner.enabled || !owner.client || (runtimeRef.current && owner.sessionStatus !== "authenticated")) {
      ownerRef.current = null;
      clear(true);
      return;
    }
    const previous = ownerRef.current;
    if (previous && previous.boundaryKey !== owner.boundaryKey) clear(true);
    else if (previous && previous !== owner) cancelRead();
    ownerRef.current = owner;
  }, [cancelRead, clear, owner]);
  useLayoutEffect(() => () => controllerRef.current?.abort(), []);

  const ownerContextCurrent = Boolean(enabled && client && ownerRef.current === owner
    && workflowOwnerContextIsCurrent(runtime, owner.boundaryKey));

  async function isCurrentSignedReviewContext(context: SignedReviewContext | null, mutationSelection: Selection) {
    if (!context || !enabledRef.current || !clientRef.current) return false;
    const currentRuntime = runtimeRef.current;
    if (!matchesSignedReviewBoundary(currentRuntime, context.boundaryKey)) return false;
    const ownerKey = await resolveTrustedOwnerKey(currentRuntime);
    if (ownerKey !== context.ownerKey) return false;
    const selectedAtCheck = selectionRef.current;
    const currentSelectionHash = await selectionDigest(selectedAtCheck);
    const expectedSelectionHash = await selectionDigest(mutationSelection);
    return enabledRef.current && Boolean(clientRef.current) && matchesSignedReviewBoundary(runtimeRef.current, context.boundaryKey)
      && sameSelection(selectedAtCheck, selectionRef.current)
      && currentSelectionHash !== null && currentSelectionHash === expectedSelectionHash
      && currentSelectionHash === context.selectionHash;
  }

  function discardInMemorySignedReview() {
    retryableMutationRef.current = null;
    setHasRetryableMutation(false);
    setMutationError(null);
  }

  return {
    state: ownerContextCurrent ? loadedState?.value ?? null : null,
    assessment: ownerContextCurrent ? assessment : null,
    stateError: ownerContextCurrent ? stateError : null,
    assessmentError: ownerContextCurrent ? assessmentError : null,
    mutationError: ownerContextCurrent ? mutationError : null,
    hasRetryableMutation: ownerContextCurrent && hasRetryableMutation,
    isLoading: ownerContextCurrent && isLoading,
    isMutating: ownerContextCurrent && isMutating,
    load, clear, register, propose, retire, review, retryLastMutation
  };
}

function matchesSignedReviewBoundary(runtime: WorkspaceRuntime | null, boundaryKey: string) {
  return Boolean(runtime && !runtime.sessionBootstrapPending
    && runtime.sessionState?.status === "authenticated"
    && (runtime.sessionOwnerBoundaryKey || "") === boundaryKey);
}

function workflowOwnerContextIsCurrent(runtime: WorkspaceRuntime | null, ownerBoundaryKey: string) {
  if (!runtime) return true;
  return Boolean(ownerBoundaryKey) && matchesSignedReviewBoundary(runtime, ownerBoundaryKey);
}

function commandSelection(selection: Selection) {
  const { modelName, modelVersion, featureContractVersion, modelArtifactSha256, environment, intendedUse } = selection;
  return { modelName, modelVersion, featureContractVersion, modelArtifactSha256, environment, intendedUse };
}

async function reviewPayload(outcome: ReviewOutcome, rationale: string): Promise<ReceiptMetadata & { rationale: string }> {
  if (!String(rationale || "").trim()) throw new Error("A review rationale is required.");
  return { approvalId: createIdempotencyKey("model-promotion-review"), outcome, operationId: createIdempotencyKey("model-promotion-review-operation"), rationale, rationaleSha256: await rationaleHash(rationale) };
}

async function rationaleHash(value: string) {
  const digest = await sha256(value);
  if (!digest) throw new Error("Cryptographic rationale hashing is unavailable.");
  return digest;
}

function sameSelection(left: Selection | null, right: Selection | null) {
  return left === right || (left !== null && right !== null && SELECTION_FIELDS.every((field) => left[field] === right[field]));
}

function isRetryableMutationError(error: unknown) {
  if (isAbortError(error)
      || (error instanceof ModelPromotionWorkflowError && error.code === "INVALID_SIGNED_REVIEW_CHALLENGE")) return false;
  const status = httpStatus(error);
  return status === null || status >= 500;
}

function httpStatus(error: unknown): number | null {
  return isPlainObject(error) && typeof error.status === "number" ? error.status : null;
}

function isReceiptConflict(error: unknown): boolean {
  return isPlainObject(error) && error.code === "RECEIPT_CONFLICT";
}

async function resolveTrustedOwnerKey(runtime: WorkspaceRuntime | null) {
  if (!runtime || runtime.sessionBootstrapPending
      || runtime.sessionState?.status !== "authenticated"
      || !runtime.session?.userId) return null;
  const kind = runtime.authProvider?.kind;
  if (kind === "bff" && ACTOR_ID_PATTERN.test(runtime.session.actorId || "")) {
    return `bff:${runtime.session.actorId}`;
  }
  if (kind !== "oidc") return null;
  const issuer = runtime.session.issuer;
  const subject = runtime.session.subject;
  if (typeof issuer !== "string" || !issuer.trim() || issuer.includes("#")
      || typeof subject !== "string" || !subject.trim() || subject.includes("#")) return null;
  const identityHash = await sha256(`${issuer}#${subject}`);
  return identityHash ? `oidc:oidc:${identityHash}` : null;
}

async function selectionDigest(selection: Selection | null) {
  if (!selection || typeof selection !== "object") return null;
  const descriptor: Partial<Record<(typeof SELECTION_FIELDS)[number], string>> = {};
  for (const field of SELECTION_FIELDS) {
    const value = selection[field];
    if (typeof value !== "string" || !value.trim()) return null;
    descriptor[field] = value;
  }
  return sha256(JSON.stringify(descriptor));
}

async function sha256(value: string) {
  if (!globalThis.crypto?.subtle) return null;
  try {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

function signedPayloadMetadata(payload: ReceiptMetadata): ReceiptMetadata {
  return {
    operationId: payload.operationId,
    approvalId: payload.approvalId,
    outcome: payload.outcome,
    rationaleSha256: payload.rationaleSha256
  };
}

function rememberSignedReview(payload: ReceiptMetadata, proposalId: string, context: SignedReviewContext) {
  try {
    sessionStorage.setItem(SIGNED_PENDING_KEY, JSON.stringify({
      version: SIGNED_PENDING_VERSION,
      ownerKey: context.ownerKey,
      selectionHash: context.selectionHash,
      payload: signedPayloadMetadata(payload),
      proposalId
    }));
  } catch { /* In-memory receipt checks remain available when browser storage is disabled. */ }
}

function restoredSignedReview(ownerKey: string, selectionHash: string,
  mutationSelection: Selection): PendingSignedReview | null {
  let value: unknown;
  try {
    const raw = sessionStorage.getItem(SIGNED_PENDING_KEY);
    if (!raw) return null;
    value = JSON.parse(raw);
  } catch {
    clearPersistedSignedReview();
    return null;
  }
  if (!isValidPendingReview(value)) {
    clearPersistedSignedReview();
    return null;
  }
  if (value.ownerKey !== ownerKey || value.selectionHash !== selectionHash) {
    clearPersistedSignedReview();
    return null;
  }
  return {
    payload: value.payload,
    proposalId: value.proposalId,
    mutationSelection,
    checkOnly: true,
    ownerKey: value.ownerKey,
    selectionHash: value.selectionHash
  };
}

function isValidPendingReview(value: unknown): value is StoredSignedReview {
  return hasExactKeys(value, ["version", "ownerKey", "selectionHash", "payload", "proposalId"])
    && value.version === SIGNED_PENDING_VERSION
    && typeof value.ownerKey === "string" && /^(?:bff|oidc):oidc:[a-f0-9]{64}$/.test(value.ownerKey)
    && isSha256(value.selectionHash)
    && typeof value.proposalId === "string" && Boolean(value.proposalId.trim())
    && hasExactKeys(value.payload, ["operationId", "approvalId", "outcome", "rationaleSha256"])
    && typeof value.payload.operationId === "string" && Boolean(value.payload.operationId.trim())
    && typeof value.payload.approvalId === "string" && Boolean(value.payload.approvalId.trim())
    && (value.payload.outcome === "APPROVED" || value.payload.outcome === "REJECTED")
    && isSha256(value.payload.rationaleSha256);
}

function clearPersistedSignedReview() {
  try { sessionStorage.removeItem(SIGNED_PENDING_KEY); } catch { /* Browser storage is optional. */ }
}

function forgetSignedReview(operationId: string, ownerKey: string) {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(SIGNED_PENDING_KEY) || "null");
    if (isValidPendingReview(value) && value.payload.operationId === operationId && value.ownerKey === ownerKey) {
      sessionStorage.removeItem(SIGNED_PENDING_KEY);
    }
  } catch { /* Browser storage is optional. */ }
}

async function verifySignedReviewReceipt(client: PromotionClient, payload: ReceiptMetadata, proposalId: string) {
  const receipt = await client.getSignedModelPromotionReviewOperation(proposalId, payload.operationId);
  if (!isPlainObject(receipt) || receipt.proposalId !== proposalId || receipt.operationId !== payload.operationId
      || receipt.approvalId !== payload.approvalId || receipt.outcome !== payload.outcome
      || receipt.rationaleSha256 !== payload.rationaleSha256) {
    throw new ModelPromotionWorkflowError("Durable review receipt conflicts with the signed intent.", "RECEIPT_CONFLICT");
  }
  return receipt;
}
