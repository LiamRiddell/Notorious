/**
 * @module
 * The core as the core worker runs it (#260, docs/architecture/core.md, stage 1): the app's
 * core, the page bridge and the agent endpoint, answering the shell host's messages
 * (coreMessages.ts). It holds no native libraries and reaches no network beyond this computer:
 * when the core needs the folder dialog, File Explorer, the day's exchange rates, the latest
 * release or a secret in Windows Credential Manager, it asks the host, which runs each in a worker
 * fenced to what it needs.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Waiting: the worker loads
 *   Waiting --> Running: start (ready is sent)
 *   Waiting --> [*]: start fails (failed is sent)
 *   Running --> Closed: core.close
 *   Closed --> [*]
 * ```
 */
import {
  type EmbedProvider,
  encodePageEvents,
  type PageEventsAnswer,
  type StorageProbe,
  type StorageProbeOutcome,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { type CoreComposition, NO_COMPOSITION } from "./corePluginOptions.ts";
import {
  InvalidOperationError,
  IOError,
  TimeoutError,
  toNotoriousError,
  toWire,
} from "@notorious/validation/errors";
import { logError, loggedFallback } from "@notorious/validation/errorReports";
import type { AppEvent } from "./appCoreTypes.ts";
import type { McpEndpoint } from "@notorious/mcp-gateway";
import { agentThreads } from "./agents.ts";
import { defaultCoreStarter } from "./coreParts.ts";
import {
  type CoreStart,
  type HostMessage,
  readHostMessage,
  replyFailed,
  replyWith,
  reportFence,
  type WorkerMessage,
} from "./coreMessages.ts";
import {
  DIALOG_TIMEOUT_MS,
  type FolderChoice,
  type FolderDialogPort,
  type SaveChoice,
  SHOW_TIMEOUT_MS,
  SPACE_TIMEOUT_MS,
} from "./folderDialogPort.ts";
import { MAIN_WINDOW, SessionRefusal } from "./windowSession.ts";
import {
  RENDER_OPEN_OUTCOME,
  RENDER_OPEN_TIMEOUT_MS,
  type RenderOpenOutcome,
  type RenderPort,
} from "./renderPort.ts";
import {
  NO_WINDOWS,
  WINDOW_ASK_TIMEOUT_MS,
  WINDOW_OUTCOME,
  type WindowOutcome,
  type WindowPort,
} from "./windowPort.ts";
import type { ModelCall, ModelOutcome } from "./modelProvider.ts";
import type { Discovery } from "@notorious/ai-providers/discovery";
import {
  DISCOVER_TIMEOUT_MS,
  type DiscoverCall,
  discoveryFault,
  readDiscovery,
  UNREACHABLE_DISCOVERY,
} from "./modelDiscover.ts";
import { HostTurns } from "./hostTurns.ts";
import {
  MODEL_TIMEOUT_MS,
  type ModelSource,
  NO_MODEL_SOURCE,
  readOutcome,
} from "./modelSourcePort.ts";
import {
  EMBED_PREVIEW_ASK_TIMEOUT_MS,
  type EmbedPreviewSource,
  NO_EMBED_PREVIEW_SOURCE,
} from "./embedPreviewPort.ts";
import { HostSecrets } from "./hostSecrets.ts";
import type { SecretPort } from "./secretPort.ts";
import { type HeardStatus, NO_SYNC, type SyncPort, type SyncStartRequest } from "./storageSync.ts";
import {
  NO_STORAGE_PROBER,
  PROBE_TIMEOUT_MS,
  readProbeOutcome,
  type StorageProber,
} from "./storageProbePort.ts";
import { NO_RELEASE_SOURCE, RELEASE_ASK_TIMEOUT_MS, type ReleaseSource } from "./releasePort.ts";
import {
  type ExchangeRatesSource,
  NO_EXCHANGE_RATES_SOURCE,
  RATES_TIMEOUT_MS,
} from "./exchangeRatesPort.ts";

/**
 * The thread tools' runner, kept where it was read from before it moved to agents.ts.
 */
export { agentThreads };

/**
 * The events the shell host hears without asking: the tray reads how agents are getting on.
 */
export const HOST_EVENTS: ReadonlySet<string> = new Set([
  "boards.working",
  "agent.approvals",
  "vault.shown",
]);

/**
 * How long closing waits for the page's requests still running (a write sent just before
 * Quit) before it closes anyway.
 */
export const CLOSE_WAIT_MS = 10_000;

/**
 * How much longer than the dialog itself the core waits for the host's answer.
 */
const DIALOG_MARGIN_MS = 5_000;

/**
 * What the service asks of the core (AppCore, or a test's stand-in).
 */
export interface ServiceCore {
  listen(listener: (event: AppEvent) => void): () => void;
  reopenLast(): Promise<boolean>;
  snapshot(): Promise<unknown>;
  closeCheck(): Promise<unknown>;
  askToClose(): void;
  /**
   * The host's word on which vaults other windows hold (#246, ADR-0269).
   */
  windowsChanged(state: { readonly canOpen: boolean; readonly elsewhere: readonly string[] }): void;
  /**
   * Refuses every agent waiting to be let in or to reach more, before the agent endpoint
   * closes, so its close never waits on the person (#844).
   */
  refuseAgents(): void;
  /**
   * Gives a window beyond the first its session on a vault (#246, ADR-0271); absent from a
   * stand-in with one window.
   */
  openWindow?(window: string, vault: string, folder: string): Promise<void>;
  /**
   * Ends a window's session after its saves settle.
   */
  closeWindow?(window: string): Promise<void>;
  /**
   * The shell closed a render window on its own (#564, ADR-0273).
   */
  renderWindowClosed?(window: string): void;
  /**
   * The host says whether the system is saving power (#160, ADR-0280).
   */
  setPowerSaving?(saving: boolean): void;
  /**
   * A status a vault's sync worker told about its backend, as the host passes it on (#1424).
   */
  storageSyncHeard?(backend: string, status: HeardStatus): void;
  close(): Promise<void>;
}

/**
 * What the service asks of the page bridge (PageBridge, or a test's stand-in).
 */
export interface ServiceBridge {
  receive(message: unknown): Promise<unknown>;
  next(cursor: unknown): Promise<PageEventsAnswer>;
  announceBuild(build: string): void;
  close(): void;
}

/**
 * The running parts of the core.
 */
export interface CoreParts {
  readonly core: ServiceCore;
  readonly bridge: ServiceBridge;
  /**
   * The page bridge of a window beyond the first, answering to that window's session alone;
   * absent from a stand-in with one window.
   */
  readonly bridgeFor?: (window: string) => ServiceBridge;
  readonly agents: Pick<McpEndpoint, "url" | "close"> | null;
  /**
   * The app state the parts opened, closed last so its file in the app data folder is let go
   * (Windows keeps an open file from being removed); absent when the starter opened none.
   */
  readonly appState?: { close(): void };
}

/**
 * Starts the core's parts; the tests pass their own.
 */
export type CoreStarter = (
  start: CoreStart,
  dialog: FolderDialogPort,
  rates?: ExchangeRatesSource,
  models?: ModelSource,
  embeds?: EmbedPreviewSource,
  windows?: WindowPort,
  renders?: RenderPort,
  releases?: ReleaseSource,
  secrets?: SecretPort,
  storageProber?: StorageProber,
  syncs?: SyncPort,
) => Promise<CoreParts>;

/**
 * A request the core made of the host, waiting for its answer.
 */
interface Asked {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The folder dialog as the core worker sees it: each request goes to the host.
 */
class HostDialog implements FolderDialogPort {
  readonly available: boolean;
  readonly #ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>;
  readonly #nextId: () => number;

  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
  ) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
  }

  async show(path: string, timeoutMs: number = SHOW_TIMEOUT_MS): Promise<boolean> {
    const id = this.#nextId();
    const shown = await this.#ask({ type: "dialog.show", id, path }, id, timeoutMs);
    return shown === true;
  }

  async choose(
    request: FolderChoice,
    timeoutMs: number = DIALOG_TIMEOUT_MS,
  ): Promise<string | null> {
    const id = this.#nextId();
    const message: WorkerMessage = {
      type: "dialog.choose",
      id,
      title: request.title.slice(0, 200),
      startIn: request.startIn,
    };
    const folder = await this.#ask(message, id, timeoutMs);
    return typeof folder === "string" && folder !== "" ? folder : null;
  }

  /**
   * Asks the host for the free space of the drive that holds `folder` (#1381); null where the
   * host has no dialog to ask it with.
   */
  async freeSpace(folder: string, timeoutMs: number = SPACE_TIMEOUT_MS): Promise<number | null> {
    if (!this.available) return null;
    const id = this.#nextId();
    const free = await this.#ask({ type: "dialog.space", id, folder }, id, timeoutMs);
    // Anything but a count of bytes reads as not known, so the export goes on without it.
    return typeof free === "number" && Number.isSafeInteger(free) && free >= 0 ? free : null;
  }

  async save(request: SaveChoice, timeoutMs: number = DIALOG_TIMEOUT_MS): Promise<string | null> {
    const id = this.#nextId();
    const message: WorkerMessage = {
      type: "dialog.save",
      id,
      title: request.title.slice(0, 200),
      startIn: request.startIn,
      fileName: request.fileName,
      extension: request.extension,
      typeName: request.typeName,
    };
    const file = await this.#ask(message, id, timeoutMs);
    return typeof file === "string" && file !== "" ? file : null;
  }
}

/**
 * The exchange rates as the core worker fetches them: each fetch goes to the host.
 */
class HostRates implements ExchangeRatesSource {
  readonly available: boolean;
  readonly #ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>;
  readonly #nextId: () => number;

  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
  ) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
  }

  latest(timeoutMs: number = RATES_TIMEOUT_MS): Promise<unknown> {
    if (!this.available) return NO_EXCHANGE_RATES_SOURCE.latest();
    const id = this.#nextId();
    return this.#ask({ type: "rates.fetch", id }, id, timeoutMs);
  }
}

/**
 * The latest release as the core worker learns it: each check goes to the host, which starts a
 * worker fenced to `api.github.com` (#1203, ADR-0313).
 */
class HostReleases implements ReleaseSource {
  readonly available: boolean;
  readonly #ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>;
  readonly #nextId: () => number;

  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
  ) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
  }

  latest(timeoutMs: number = RELEASE_ASK_TIMEOUT_MS): Promise<unknown> {
    if (!this.available) return NO_RELEASE_SOURCE.latest();
    const id = this.#nextId();
    return this.#ask({ type: "release.fetch", id }, id, timeoutMs);
  }
}

/**
 * The video previews as the core worker fetches them: each fetch goes to the host, which starts a
 * worker fenced to that provider's hosts (#182, ADR-0268).
 */
class HostEmbedPreviews implements EmbedPreviewSource {
  readonly available: boolean;
  readonly #ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>;
  readonly #nextId: () => number;

  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
  ) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
  }

  fetch(
    provider: EmbedProvider,
    video: string,
    timeoutMs: number = EMBED_PREVIEW_ASK_TIMEOUT_MS,
  ): Promise<unknown> {
    if (!this.available) return NO_EMBED_PREVIEW_SOURCE.fetch(provider, video);
    const id = this.#nextId();
    return this.#ask({ type: "embed.preview", id, provider, video }, id, timeoutMs);
  }

  /**
   * A web page's preview, asked of the host, which fences a worker to the page's host (ADR-0433).
   */
  fetchPage(href: string, timeoutMs: number = EMBED_PREVIEW_ASK_TIMEOUT_MS): Promise<unknown> {
    if (!this.available) return Promise.resolve(null);
    const id = this.#nextId();
    return this.#ask({ type: "link.preview", id, href }, id, timeoutMs);
  }
}

/**
 * The windows as the core worker asks them: each request goes to the host, which opens the
 * window or brings one forward (#246, ADR-0269). A reply the host got wrong, or none in time, is
 * a refusal by name and never a throw.
 */
class HostWindows implements WindowPort {
  readonly available: boolean;
  readonly #ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>;
  readonly #nextId: () => number;

  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
  ) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
  }

  async openVault(
    vault: string,
    path: string,
    timeoutMs: number = WINDOW_ASK_TIMEOUT_MS,
  ): Promise<WindowOutcome> {
    if (!this.available) return await NO_WINDOWS.openVault(vault, path);
    const id = this.#nextId();
    const answer = await this.#ask({ type: "window.open_vault", id, vault, path }, id, timeoutMs)
      .catch((error) => loggedFallback(error, null, "core"));
    const read = check(WINDOW_OUTCOME, answer);
    return read.ok ? read.value : { kind: "refused", reason: "window_closed" };
  }
}

/**
 * What the render windows need of the service: the bridges by window, a way to make one, and
 * whether the core is closing.
 */
interface RenderBridges {
  readonly bridges: Map<string, ServiceBridge>;
  make(window: string): ServiceBridge | null;
  closing(): boolean;
}

/**
 * The render windows as the core worker asks them (#564, ADR-0273): opening one makes its page
 * bridge first, so the page's first call finds it, and then asks the host for the hidden window;
 * closing one asks the host to close it and ends the bridge. A reply the host got wrong, or none
 * in time, is a refusal by name and never a throw.
 */
class HostRenders implements RenderPort {
  readonly available: boolean;
  readonly #ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>;
  readonly #nextId: () => number;
  readonly #service: RenderBridges;

  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
    service: RenderBridges,
  ) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
    this.#service = service;
  }

  async open(
    window: string,
    timeoutMs: number = RENDER_OPEN_TIMEOUT_MS,
  ): Promise<RenderOpenOutcome> {
    if (!this.available || this.#service.closing() || this.#service.bridges.has(window)) {
      return { kind: "refused", reason: "unavailable" };
    }
    const bridge = this.#service.make(window);
    if (bridge === null) return { kind: "refused", reason: "unavailable" };
    this.#service.bridges.set(window, bridge);
    const id = this.#nextId();
    const answer = await this.#ask({ type: "render.open", id, window }, id, timeoutMs)
      .catch((error) => loggedFallback(error, null, "core"));
    const read = check(RENDER_OPEN_OUTCOME, answer);
    if (read.ok && read.value.kind === "opened") return read.value;
    this.#service.bridges.delete(window);
    bridge.close();
    return read.ok ? read.value : { kind: "refused", reason: "open_failed" };
  }

  async close(window: string): Promise<void> {
    const bridge = this.#service.bridges.get(window);
    this.#service.bridges.delete(window);
    // The bridge ends first, so the hidden page's waiting calls are answered before it closes.
    bridge?.close();
    if (!this.available || bridge === undefined) return;
    const id = this.#nextId();
    await this.#ask({ type: "render.close", id, window }, id, RENDER_CLOSE_TIMEOUT_MS)
      .catch((error) => loggedFallback(error, null, "core"));
  }
}

/**
 * How long the core waits for the host to close a render window.
 */
const RENDER_CLOSE_TIMEOUT_MS = 5_000;

/**
 * The storage backend tests as the core worker asks them (#1424): each goes to the host, which
 * starts a worker fenced to the backend's one host and port. A test never rejects: whatever goes
 * wrong on the way reads as the backend being unreachable, in one sentence.
 */
class HostStorageProber implements StorageProber {
  readonly available: boolean;
  readonly #ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>;
  readonly #nextId: () => number;

  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
  ) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
  }

  async probe(
    backend: StorageProbe,
    timeoutMs: number = PROBE_TIMEOUT_MS,
  ): Promise<StorageProbeOutcome> {
    if (!this.available) return await NO_STORAGE_PROBER.probe(backend);
    const id = this.#nextId();
    try {
      return readProbeOutcome(
        await this.#ask({ type: "storage.probe", id, backend }, id, timeoutMs),
      );
    } catch (error) {
      // The host's own failure can hold the request, credentials among it, so only its kind is
      // logged and the fixed sentence is answered.
      logError(
        new IOError({
          message: "the host could not test a storage backend",
          part: "core",
          context: { kind: (error instanceof Error ? error.name : typeof error).slice(0, 40) },
        }),
      );
      return await NO_STORAGE_PROBER.probe(backend);
    }
  }
}

/**
 * The syncs as the core worker starts them (#1424): each goes to the host, which starts a sync
 * worker per vault and backend, fenced to the vault's folder and the backend's one host. A start
 * the host refuses rejects with its reason, which the backend shows as its status.
 */
class HostSyncs implements SyncPort {
  readonly available: boolean;
  readonly #ask: HostAsk;
  readonly #nextId: () => number;

  constructor(available: boolean, ask: HostAsk, nextId: () => number) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
  }

  async start(request: SyncStartRequest, warden: MessagePort | null = null): Promise<void> {
    if (!this.available) return await NO_SYNC.start(request);
    const id = this.#nextId();
    // The warden port rides as the message's one transferred port, never in its fields.
    const message: WorkerMessage = { type: "storage.sync.start", id, ...request };
    await this.#ask(message, id, SYNC_REQUEST_TIMEOUT_MS, warden === null ? [] : [warden]);
  }

  async stop(backend: string): Promise<void> {
    if (!this.available) return;
    const id = this.#nextId();
    await this.#ask({ type: "storage.sync.stop", id, backend }, id, SYNC_REQUEST_TIMEOUT_MS);
  }
}

/**
 * How the core asks the host: a message, its id, how long to wait, and the ports it carries.
 */
type HostAsk = (
  message: WorkerMessage,
  id: number,
  timeoutMs: number,
  transfer?: readonly Transferable[],
) => Promise<unknown>;

/**
 * How long the core waits for the host to start or stop a sync worker: the worker's start and
 * its first answer, or a pass's end, with room for a slow start on a busy computer.
 */
const SYNC_REQUEST_TIMEOUT_MS = 60_000;

/**
 * The models as the core worker asks them: each call goes to the host, which starts a worker
 * fenced to that model's host (#107, ADR-0213). A call never rejects: whatever goes wrong on
 * the way reads as the provider being unreachable.
 */
class HostModels implements ModelSource {
  readonly available: boolean;
  readonly turns: HostTurns;
  readonly #ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>;
  readonly #nextId: () => number;

  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
    turns: HostTurns,
  ) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
    this.turns = turns;
  }

  async discover(call: DiscoverCall, timeoutMs: number = DISCOVER_TIMEOUT_MS): Promise<Discovery> {
    if (!this.available) return UNREACHABLE_DISCOVERY;
    const id = this.#nextId();
    try {
      return readDiscovery(await this.#ask({ type: "model.discover", id, ...call }, id, timeoutMs));
    } catch (error) {
      // The host's own failure can hold the call, and the key with it: it is not kept, and what is
      // logged is a fixed sentence and the kind of what was thrown.
      logError(discoveryFault(error, "core"));
      return UNREACHABLE_DISCOVERY;
    }
  }

  async complete(call: ModelCall, timeoutMs: number = MODEL_TIMEOUT_MS): Promise<ModelOutcome> {
    if (!this.available) return NO_MODEL_SOURCE.complete(call);
    const id = this.#nextId();
    try {
      return readOutcome(await this.#ask({ type: "model.complete", id, ...call }, id, timeoutMs));
    } catch (error) {
      // The host's own failure can hold anything, so only the fixed reason is passed on; the
      // failure itself is logged, where its home folder is shortened.
      logError(toNotoriousError(error, "core"));
      return readOutcome(null);
    }
  }
}

/**
 * The core worker's side of the conversation with the shell host.
 */
export class CoreService {
  readonly #post: (message: WorkerMessage, transfer?: readonly Transferable[]) => void;
  readonly #starter: CoreStarter;
  readonly #asked = new Map<number, Asked>();
  #parts: CoreParts | null = null;
  /**
   * The page bridge of each window beyond the first, by window name (#246, ADR-0271).
   */
  readonly #bridges = new Map<string, ServiceBridge>();
  /**
   * The windows being attached, so one name asked for twice at once is attached once.
   */
  readonly #attaching = new Set<string>();
  #starting = false;
  /**
   * The chat's turns, which the host's reports go to; null before the core starts.
   */
  #turns: HostTurns | null = null;
  #reopening: Promise<unknown> = Promise.resolve();
  #closing: Promise<void> | null = null;
  /**
   * The page's requests still running, which closing lets finish first.
   */
  readonly #running = new Set<Promise<unknown>>();
  #build = "";
  #nextId = 1;

  /**
   * A service that posts to the host with `post`; `starter` starts the core's parts, the
   * app's own unless a test gives one, with `composition`, the plugin packages' commands and the
   * board worker the app composes the core with (ADR-0364).
   */
  constructor(
    post: (message: WorkerMessage, transfer?: readonly Transferable[]) => void,
    starter?: CoreStarter,
    composition: CoreComposition = NO_COMPOSITION,
  ) {
    this.#post = post;
    this.#starter = starter ?? defaultCoreStarter(() => this.#build, composition);
  }

  /**
   * Reads one message from the host and acts on it. An unreadable message is dropped: the host
   * waits for nothing from it, and its own deadline answers any request it was meant to be.
   */
  receive(data: unknown): void {
    const read = readHostMessage(data);
    if (!read.ok) return;
    const message = read.value;
    if (message.type === "start") {
      void this.#start(message);
      return;
    }
    if (message.type === "reply") {
      this.#answered(message.id, message.ok, message.value, message.message);
      return;
    }
    if (message.type === "turn.report") {
      this.#turns?.heard(message.turn, message.report);
      return;
    }
    void this.#handle(message);
  }

  /**
   * Starts the core once, and tells the host it is ready or why it failed.
   */
  async #start(start: CoreStart): Promise<void> {
    if (this.#starting) return;
    this.#starting = true;
    this.#build = start.build;
    // Every request of the core's to the host goes through one asker and one id counter.
    const ask = (
      message: WorkerMessage,
      id: number,
      timeoutMs: number,
      transfer: readonly Transferable[] = [],
    ) => this.#ask(message, id, timeoutMs, transfer);
    const nextId = () => this.#nextId++;
    const dialog = new HostDialog(start.folderDialog, ask, nextId);
    const rates = new HostRates(start.exchangeRates === true, ask, nextId);
    const turns = new HostTurns(start.models === true, (message) => this.#post(message), nextId);
    this.#turns = turns;
    const models = new HostModels(start.models === true, ask, nextId, turns);
    const embeds = new HostEmbedPreviews(start.embedPreviews === true, ask, nextId);
    const releases = new HostReleases(start.releases === true, ask, nextId);
    const secrets = new HostSecrets(start.credentials === true, ask, nextId);
    const storageProber = new HostStorageProber(start.storageProbes === true, ask, nextId);
    const syncs = new HostSyncs(start.storageSyncs === true, ask, nextId);
    const windows = new HostWindows(start.windows === true, ask, nextId);
    const renders = new HostRenders(start.renders === true, ask, nextId, {
      bridges: this.#bridges,
      make: (window) => this.#parts?.bridgeFor?.(window) ?? null,
      closing: () => this.#closing !== null,
    });
    try {
      const parts = await this.#starter(
        start,
        dialog,
        rates,
        models,
        embeds,
        windows,
        renders,
        releases,
        secrets,
        storageProber,
        syncs,
      );
      this.#parts = parts;
      parts.core.listen((event) => this.#forward(event));
      this.#post({ type: "ready", agentEndpoint: parts.agents?.url ?? null });
      // The window shows the launch screen while the last vault reopens behind it (S-LAUNCH).
      this.#reopening = parts.core.reopenLast()
        .catch((error) => loggedFallback(error, false, "core"));
    } catch (error) {
      // The host is told why in words and as the typed error, which its watchdog reads.
      const typed = toNotoriousError(error, "core");
      logError(typed);
      const why = typed.message === "" ? "the core could not start" : typed.message;
      this.#post({ type: "failed", message: why.slice(0, 2_000), error: toWire(typed) });
    }
  }

  /**
   * Answers one request from the host. Every request gets a reply, a failed one included.
   */
  async #handle(
    message: Exclude<HostMessage, { type: "start" | "reply" | "turn.report" }>,
  ): Promise<void> {
    if (message.type === "page.build") {
      this.#build = message.build;
      this.#parts?.bridge.announceBuild(message.build);
      for (const bridge of this.#bridges.values()) bridge.announceBuild(message.build);
      return;
    }
    if (message.type === "core.askToClose") {
      this.#parts?.core.askToClose();
      return;
    }
    if (message.type === "render.closed") {
      // The shell closed a render window on its own: its run ends and its pictures are refused.
      this.#parts?.core.renderWindowClosed?.(message.window);
      return;
    }
    if (message.type === "power.saving") {
      this.#parts?.core.setPowerSaving?.(message.saving);
      return;
    }
    if (message.type === "storage.sync.status") {
      this.#parts?.core.storageSyncHeard?.(message.backend, message.status);
      return;
    }
    if (message.type === "windows.changed") {
      this.#parts?.core.windowsChanged({
        canOpen: message.canOpen,
        elsewhere: message.elsewhere,
      });
      return;
    }
    try {
      this.#post(replyWith(message.id, await this.#answer(message)));
    } catch (error) {
      this.#post(replyFailed(message.id, error));
    }
  }

  /**
   * What a request from the host answers.
   */
  async #answer(
    message: Exclude<
      HostMessage,
      {
        type:
          | "start"
          | "reply"
          | "turn.report"
          | "page.build"
          | "core.askToClose"
          | "windows.changed"
          | "power.saving"
          | "storage.sync.status"
          | "render.closed";
      }
    >,
  ): Promise<unknown> {
    if (message.type === "core.fence") return reportFence();
    // The watchdog's ping is answered as soon as the core reads it, started or not.
    if (message.type === "core.ping") return "pong";
    const parts = this.#parts;
    if (parts === null) {
      throw new InvalidOperationError({
        code: "core.starting",
        message: "the core has not started",
      });
    }
    switch (message.type) {
      case "page.request":
        return await this.#track(this.#bridgeOf(parts, message.window).receive(message.message));
      case "page.next":
        // As JSON text, which crosses to the host and the webview as one copy (#1443).
        return encodePageEvents(await this.#bridgeOf(parts, message.window).next(message.cursor));
      case "window.attach":
        return await this.#attachWindow(parts, message.window, message.vault, message.path);
      case "window.detach":
        return await this.#detachWindow(parts, message.window);
      case "core.snapshot":
        return await parts.core.snapshot();
      case "core.closeCheck":
        return await parts.core.closeCheck();
      case "core.close":
        await this.#close(parts);
        return null;
    }
  }

  /**
   * The page bridge a request is answered by: the first window's, or the one of the window that
   * sent it. A window that was never attached, or has detached, is refused by name.
   */
  #bridgeOf(parts: CoreParts, window: string | undefined): ServiceBridge {
    if (window === undefined || window === MAIN_WINDOW) return parts.bridge;
    const bridge = this.#bridges.get(window);
    if (bridge === undefined) throw new SessionRefusal("window_gone");
    return bridge;
  }

  /**
   * Gives a window beyond the first its session and its page bridge. Answers `{ ok: true }`, or
   * `{ ok: false, reason }` with one of the fixed reasons (SESSION_REFUSALS); nothing the core
   * threw is passed on.
   */
  async #attachWindow(
    parts: CoreParts,
    window: string,
    vault: string,
    path: string,
  ): Promise<{ readonly ok: boolean; readonly reason?: string }> {
    if (parts.core.openWindow === undefined || parts.bridgeFor === undefined) {
      return { ok: false, reason: "open_failed" };
    }
    if (this.#closing !== null) return { ok: false, reason: "open_failed" };
    // A name being attached, or attached, is taken: a second asking at once is refused.
    if (this.#bridges.has(window) || this.#attaching.has(window)) {
      return { ok: false, reason: "window_exists" };
    }
    this.#attaching.add(window);
    try {
      await parts.core.openWindow(window, vault, path);
    } catch (error) {
      const reason = error instanceof SessionRefusal && error.reason !== "window_gone"
        ? error.reason
        : "open_failed";
      return { ok: false, reason };
    } finally {
      this.#attaching.delete(window);
    }
    // The core closed meanwhile: its close ends the session, and no bridge is left behind.
    if (this.#closing !== null) return { ok: false, reason: "open_failed" };
    this.#bridges.set(window, parts.bridgeFor(window));
    return { ok: true };
  }

  /**
   * Ends a window's page bridge, so its waiting calls are answered, and then its session once its
   * saves settle. A window that is not attached is left as it is. A save that failed is thrown
   * after the session has ended.
   */
  async #detachWindow(parts: CoreParts, window: string): Promise<null> {
    const bridge = this.#bridges.get(window);
    this.#bridges.delete(window);
    bridge?.close();
    await parts.core.closeWindow?.(window);
    return null;
  }

  /**
   * Saves every board, ends each agent session and stops the core, once.
   */
  #close(parts: CoreParts): Promise<void> {
    this.#closing ??= (async () => {
      await this.#reopening;
      // A write sent just before Quit finishes and is saved; a dialog left open does not hold
      // the close up past CLOSE_WAIT_MS.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited = new Promise((resolve) => (timer = setTimeout(resolve, CLOSE_WAIT_MS)));
      await Promise.race([Promise.allSettled([...this.#running]), waited]);
      clearTimeout(timer);
      parts.bridge.close();
      for (const bridge of this.#bridges.values()) bridge.close();
      this.#bridges.clear();
      // Agents waiting for the person are refused first; the endpoint's close then ends the rest.
      parts.core.refuseAgents();
      // A turn still running when the window closes ends as failed, so no run is left waiting.
      this.#turns?.failAll();
      await parts.agents?.close();
      await parts.core.close();
      // Last, once the core has written its clean exit marker into it.
      parts.appState?.close();
      for (const [id] of this.#asked) this.#answered(id, false, null, "the core is closing");
    })();
    return this.#closing;
  }

  /**
   * Keeps `request` among the running ones until it settles.
   */
  #track<Answer>(request: Promise<Answer>): Promise<Answer> {
    this.#running.add(request);
    const settled = () => this.#running.delete(request);
    request.then(settled, settled);
    return request;
  }

  /**
   * Tells the host about an event it listens for.
   */
  #forward(event: AppEvent): void {
    if (HOST_EVENTS.has(event.type)) this.#post({ type: "event", event });
  }

  /**
   * Asks the host something and waits up to `timeoutMs` (and a margin) for its answer.
   */
  #ask(
    message: WorkerMessage,
    id: number,
    timeoutMs: number,
    transfer: readonly Transferable[] = [],
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#asked.delete(id);
        reject(
          new TimeoutError({ code: "window.silent", message: "the window did not answer in time" }),
        );
      }, timeoutMs + DIALOG_MARGIN_MS);
      this.#asked.set(id, { resolve, reject, timer });
      this.#post(message, transfer);
    });
  }

  /**
   * Settles the request `id` the core made of the host.
   */
  #answered(id: number, ok: boolean, value: unknown, why: string): void {
    const asked = this.#asked.get(id);
    if (asked === undefined) return;
    this.#asked.delete(id);
    clearTimeout(asked.timer);
    if (ok) asked.resolve(value);
    else {
      asked.reject(
        new InvalidOperationError({
          code: "window.refused",
          message: why === "" ? "the window could not do it" : why,
        }),
      );
    }
  }
}
