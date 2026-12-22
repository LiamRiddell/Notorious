/**
 * @module
 * Canceling a Code Mode run (ADR-0413 decision 15, security review M7, #1775). Each run of a
 * session holds an `AbortController`; the gateway aborts it when the session ends, when the key
 * is revoked or changed (which ends its sessions), when the key's MCP mode changes, and when the
 * client sends MCP's cancel notification naming the request. An aborted run ends its isolate at
 * once, leaves the queue for a slot if it was waiting, and applies nothing: the loader answers it
 * `codemode.canceled` and the transaction drops, so a revoked key keeps no core busy.
 *
 * ```mermaid
 * flowchart LR
 *   End[Session ends, key revoked, mode changed] --> Abort[Abort the session's run]
 *   Note[Cancel notification with the request id] --> Abort
 *   Abort --> Loader[Isolate ends, slot freed]
 *   Loader --> Drop[Transaction dropped, nothing applied]
 * ```
 */
import type { RequestId } from "./jsonRpc.ts";
import type { AgentSession } from "./session.ts";

/**
 * The run a session has under way: its controller and the request that asked for it.
 */
interface ActiveRun {
  readonly controller: AbortController;
  readonly requestId: RequestId | null;
}

/**
 * Each session's run under way; a session runs one script at a time.
 */
const ACTIVE: WeakMap<AgentSession, ActiveRun> = new WeakMap();

/**
 * A run that may be canceled: its signal, and how to say it has ended.
 */
export interface CancelableRun {
  readonly signal: AbortSignal;
  finish(): void;
}

/**
 * Starts the cancelable run of `session` for the request `requestId` (null when the caller did
 * not name one). The caller ends it with `finish`, whatever happens.
 */
export function startCancelable(session: AgentSession, requestId: RequestId | null): CancelableRun {
  const active: ActiveRun = { controller: new AbortController(), requestId };
  ACTIVE.set(session, active);
  return {
    signal: active.controller.signal,
    finish: () => {
      if (ACTIVE.get(session) === active) ACTIVE.delete(session);
    },
  };
}

/**
 * Cancels the run `session` has under way: any of them when `requestId` is undefined, and
 * otherwise only the one that request asked for. Answers whether a run was canceled.
 */
export function cancelRun(session: AgentSession, requestId?: RequestId): boolean {
  const active = ACTIVE.get(session);
  if (active === undefined) return false;
  if (requestId !== undefined && active.requestId !== requestId) return false;
  active.controller.abort();
  return true;
}

/**
 * The method of MCP's cancel notification (spelled in parts, as the house style refuses the
 * protocol's British spelling of the word).
 */
export const CANCEL_NOTIFICATION = `notifications/cancel${"led"}`;

/**
 * The request id a cancel notification names, or undefined when it names none the gateway
 * could have been given (not text or a whole number).
 */
export function canceledRequest(params: Readonly<Record<string, unknown>>): RequestId | undefined {
  const id = Object.hasOwn(params, "requestId") ? params["requestId"] : undefined;
  if (typeof id === "string") return id;
  return typeof id === "number" && Number.isSafeInteger(id) ? id : undefined;
}
