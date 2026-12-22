/**
 * @module
 *
 * The core host's fields and its constructor, with no behavior of its own.
 */
import {
  type CoreStart,
  type CrashLog,
  type EmbedPreviewSource,
  type ExchangeRatesSource,
  type FolderDialogPort,
  type HostMessage,
  type ModelSource,
  type ReleaseSource,
  type SecretPort,
  type StorageProber,
  type Supervised,
  Supervisor,
} from "@notorious/core";
import { NotoriousError } from "@notorious/validation/errors";
import type { CoreRecoveryState } from "@notorious/protocol";
import { type Held, WindowRecoveries } from "./coreWatchdog.ts";
import { ModelRelay } from "./modelRelay.ts";
import { VaultSyncs } from "./vaultSyncs.ts";
import { previewsAvailable } from "./embedPreviewThread.ts";
import { LinkPreviewFetcher } from "./linkPreviewThread.ts";
import type {
  AttachedVault,
  CoreWorkerLike,
  RenderRequests,
  Waiting,
  WindowRequests,
} from "./coreHostTypes.ts";

/**
 * The core host's fields and its constructor, with no behavior of its own.
 */
export abstract class CoreHostState {
  protected abstract send(message: HostMessage, inside?: boolean): void;
  protected abstract wire(worker: CoreWorkerLike): void;

  protected worker: CoreWorkerLike;

  protected readonly startWorker: () => CoreWorkerLike;

  protected readonly dialog: FolderDialogPort;

  protected readonly rates: ExchangeRatesSource;

  protected readonly relay: ModelRelay;

  protected readonly embeds: EmbedPreviewSource;

  /**
   * Any web page's preview, each fetch in a worker fenced to its one host (ADR-0433).
   */
  protected readonly links = new LinkPreviewFetcher(previewsAvailable());

  protected readonly releases: ReleaseSource;

  protected readonly credentials: SecretPort;

  protected readonly storageProbes: StorageProber;

  protected readonly storageSyncs: VaultSyncs;

  protected appFolder = "";

  protected readonly windows: WindowRequests;

  protected readonly renders: RenderRequests;

  protected crashLog: CrashLog | null = null;

  protected readonly waiting = new Map<number, Waiting>();

  protected readonly listeners = new Set<
    (event: { readonly type: string; readonly id?: string }) => void
  >();

  protected readonly failureListeners = new Set<(why: string) => void>();

  protected internalFailed: string | null = null;

  /**
   * The typed error the core said it failed with, when it said one (ADR-0321).
   */
  protected failedWith: NotoriousError | null = null;

  protected nextId = 1;

  /**
   * When the host last heard anything from the running core: a reply, an event, or the working
   * notice a long task's pulses send (#1436).
   */
  protected lastHeard = Number.NEGATIVE_INFINITY;

  protected ready: (agentEndpoint: string | null) => void = () => {};

  protected internalAgentEndpoint: string | null = null;

  /**
   * The start the core was given, which a restart gives again with the page's latest build.
   */
  protected startMessage: CoreStart | null = null;

  /**
   * The watchdog and the function that tells it the core failed, once the core first started.
   */
  protected supervisor: Supervisor | null = null;

  protected unit: Supervised | null = null;

  protected reportFailure: ((cause: unknown) => void) | null = null;

  /**
   * Held while the core restarts: every request from outside waits on it.
   */
  protected back: Held | null = null;

  /**
   * Ends the restart attempt running now, with why the new core failed.
   */
  protected attempt: ((why: string, error: NotoriousError | null) => void) | null = null;

  /**
   * The person's Reload restarts a core the watchdog left stopped, once at a time.
   */
  protected stoppedByWatchdog = false;

  protected closed = false;

  protected personRestart: Promise<void> | null = null;

  /**
   * What a restarted core is told again: the windows beyond the first, and the host's last word
   * on power and windows.
   */
  protected readonly attached = new Map<string, AttachedVault>();

  protected power: boolean | null = null;

  protected windowState: { readonly canOpen: boolean; readonly elsewhere: string[] } | null = null;

  protected readonly recoveries = new WindowRecoveries();

  protected readonly recoveryListeners = new Set<(state: CoreRecoveryState) => void>();

  protected restartApp: () => boolean = () => false;

  protected escalated = false;

  protected forgetRunaways: () => void = () => {};

  protected constructor(
    startWorker: () => CoreWorkerLike,
    dialog: FolderDialogPort,
    rates: ExchangeRatesSource,
    models: ModelSource,
    embeds: EmbedPreviewSource,
    releases: ReleaseSource,
    credentials: SecretPort,
    storageProbes: StorageProber,
    storageSyncs: VaultSyncs,
    windows: WindowRequests,
    renders: RenderRequests,
  ) {
    this.startWorker = startWorker;
    this.worker = startWorker();
    this.dialog = dialog;
    this.rates = rates;
    this.relay = new ModelRelay(models, (message) => this.send(message));
    this.embeds = embeds;
    this.releases = releases;
    this.credentials = credentials;
    this.storageProbes = storageProbes;
    this.storageSyncs = storageSyncs;
    this.windows = windows;
    this.renders = renders;
    this.wire(this.worker);
  }
}
