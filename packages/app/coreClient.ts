/**
 * @module
 * @notorious/app/coreClient: the page's side of the Core API without the screens. It needs no
 * DOM, so the desktop app's tests can drive the real core through the same bridge and build
 * watch the page runs (ADR-0047).
 */
export {
  Bridge,
  BridgeError,
  type BridgeOptions,
  firstRequestId,
  type PageBindings,
  type PageEvent,
  readEventData,
  type TopicListener,
} from "./src/bridge.ts";
export {
  MAX_PENDING_REQUESTS,
  PENDING_KEY,
  type PendingRequest,
  PendingRequests,
  type RequestStore,
  sessionRequestStore,
} from "./src/pendingRequests.ts";
export {
  type BuildDocument,
  type BuildHost,
  BuildWatch,
  documentBuild,
  RELOAD_DELAY_MS,
} from "./src/pageBuild.ts";
