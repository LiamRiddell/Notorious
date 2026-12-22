/**
 * @module
 *
 * The limits, options, requests and records the core host works with.
 */
import { fromWire } from "@notorious/validation/errorReports";
import { lifeMessage, newWorkerLife } from "@notorious/protocol";
import { CORE_WORKER_URL } from "./coreWorkerUrl.ts";
import { corePermissions } from "./corePermissions.ts";
import {
  type CoreStart,
  type CrashLog,
  type EmbedPreviewSource,
  type ExchangeRatesSource,
  type FolderDialogPort,
  type HostMessage,
  type ModelSource,
  type ReleaseSource,
  type RenderOpenOutcome,
  type SecretPort,
  type StorageProber,
  type SupervisorClock,
  type WindowOutcome,
} from "@notorious/core";
import { UnexpectedError } from "@notorious/validation/errors";
import { VaultSyncs } from "./vaultSyncs.ts";

/**
 * How long the core may take to start before the host gives up on it.
 */
export const CORE_START_MS = 60_000;

/**
 * How long the host waits for the core to answer a request of its own.
 */
export const CORE_REPLY_MS = 30_000;

/**
 * How long the host waits for the page's next events: longer than the bridge's own wait for
 * something to happen (EVENT_WAIT_MS in pageBridge.ts, 25 seconds), which always answers first.
 */
export const PAGE_WAIT_MS = 60_000;

/**
 * How long the host waits for the core to save everything and stop.
 */
export const CORE_CLOSE_MS = 60_000;

/**
 * The part of a Worker the host uses; the tests pass one of their own.
 */
export interface CoreWorkerLike {
  onmessage: ((event: MessageEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: HostMessage): void;
  terminate(): void;
  /**
   * The life the core shares with its host (ADR-0451); a test's stand-in has none.
   */
  readonly life?: Int32Array;
}

/**
 * Starts the real core worker, handing it its life first.
 */
export function startCoreWorker(): CoreWorkerLike {
  const worker = new Worker(CORE_WORKER_URL, {
    type: "module",
    name: "core",
    deno: { permissions: corePermissions() },
  });
  const life = newWorkerLife();
  worker.postMessage(lifeMessage(life));
  return Object.assign(worker, { life });
}

/**
 * What the host needs to start the core.
 */
export interface CoreHostOptions extends
  Omit<
    CoreStart,
    | "type"
    | "folderDialog"
    | "links"
    | "exchangeRates"
    | "models"
    | "embedPreviews"
    | "releases"
    | "windows"
    | "renders"
    | "credentials"
    | "storageProbes"
    | "storageSyncs"
  > {
  /**
   * The folder dialog the host shows for the core; Windows' own unless given.
   */
  readonly dialog?: FolderDialogPort;
  /**
   * Where the host fetches exchange rates for the core; a fenced rates worker unless given.
   */
  readonly rates?: ExchangeRatesSource;
  /**
   * Where the host asks models for the core (#107, ADR-0213); a fenced model worker unless given.
   */
  readonly models?: ModelSource;
  /**
   * Where the host fetches the title and thumbnail of video links for the core (#182,
   * ADR-0268); a fenced preview worker unless given.
   */
  readonly embedPreviews?: EmbedPreviewSource;
  /**
   * Where the host learns the latest release for the core's update check (#1203, ADR-0313); a
   * fenced update worker unless given.
   */
  readonly releases?: ReleaseSource;
  /**
   * Where the host keeps the core's secrets (#1439, ADR-0207 addendum); a fenced credential worker
   * for each request unless given.
   */
  readonly credentials?: SecretPort;
  /**
   * Where the host tests a storage backend for the core (#1424, ADR-0333); a probe worker fenced
   * to the backend's one host for each test unless given.
   */
  readonly storageProbes?: StorageProber;
  /**
   * Where the host runs each open vault's sync to its backends (#1423, #1424); a sync worker per
   * vault and backend, fenced to the vault's folder and the backend's one host, unless given.
   */
  readonly storageSyncs?: VaultSyncs;
  /**
   * Where the host opens a vault in a window of its own for the core (#246, ADR-0269); none unless
   * given, and the page then offers no Open in new window.
   */
  readonly windows?: WindowRequests;
  /**
   * Where the host opens a hidden render window for the core (#564, ADR-0273); none unless given,
   * and a picture of a board no window shows is then refused.
   */
  readonly renders?: RenderRequests;
  /**
   * Starts the worker; the real one unless given.
   */
  readonly worker?: () => CoreWorkerLike;
  /**
   * The crash log the host writes when the core itself stops, and reads for the crash screen
   * while the core cannot (#1272, ADR-0322); none unless given.
   */
  readonly crashLog?: CrashLog;
  /**
   * The watchdog that starts the core again when it fails or stays silent (#1273, ADR-0323), on
   * the real clock unless given one; `false` for none, when a failed core stays failed. A host
   * given its own worker has none unless it is given one, since a stand-in answers no ping.
   */
  readonly watchdog?: { readonly clock?: SupervisorClock } | false;
  /**
   * Starts the app again when it holds work it cannot stop (ADR-0451); false when it cannot.
   */
  readonly restartApp?: () => boolean;
}

/**
 * The windows as the core host reaches them: whether a vault can open in a window of its own, and
 * one request to open a vault in one (apps/desktop/windowHost.ts).
 */
export interface WindowRequests {
  readonly available: boolean;
  open(request: { readonly vault: string; readonly path: string }): Promise<WindowOutcome>;
}

/**
 * The hidden render windows as the core host reaches them (apps/desktop/renderWindows.ts): one
 * request to open the window `window`, bound to the core's session of that name, and one to close
 * it.
 */
export interface RenderRequests {
  readonly available: boolean;
  open(window: string): Promise<RenderOpenOutcome>;
  close(window: string): Promise<void>;
}

/**
 * The render windows of a host that has none.
 */
export const NO_RENDER_REQUESTS: RenderRequests = {
  available: false,
  open: () => Promise.resolve({ kind: "refused", reason: "unavailable" }),
  close: () => Promise.resolve(),
};

/**
 * The windows of a host that has only its first: none can open.
 */
export const NO_WINDOW_REQUESTS: WindowRequests = {
  available: false,
  open: () => Promise.resolve({ kind: "refused", reason: "sessions_unavailable" }),
};

/**
 * Why the core is not answering.
 */
export class CoreFailed extends UnexpectedError {
  constructor(message: string, options: { cause?: unknown } = {}) {
    super({ code: "core.failed", message, ...options });
    this.name = "CoreFailed";
  }
}

/**
 * A request the host made of the core, waiting for its answer.
 */
export interface Waiting {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  /**
   * The page's cursor, for a wait for events: one the core cannot answer is answered by the
   * host with the watchdog's word instead of refused.
   */
  readonly cursor?: unknown;
}

/**
 * A vault a window beyond the first holds, which a restarted core attaches again.
 */
export interface AttachedVault {
  readonly vault: string;
  readonly path: string;
}

/**
 * The error a core's failure message carries, read back from its wire form, or null for none.
 */
export function wireError(
  error: Parameters<typeof fromWire>[0] | undefined,
): ReturnType<typeof fromWire> | null {
  return error === undefined ? null : fromWire(error, "core");
}
