/**
 * @module
 * Starts the core's parts in the core worker (#260): the app's core with its state in the app
 * data folder, the page bridge and the agent endpoint, given the ports to the host that the core
 * service makes (coreService.ts) and the commands of the plugin packages the app composed the core
 * with (ADR-0364).
 */
import { join } from "@std/path";
import { DEFAULT_MCP_PORT, type McpEndpoint } from "@notorious/mcp-gateway";
import {
  type CoreComposition,
  type CorePluginOptions,
  NO_COMPOSITION,
} from "./corePluginOptions.ts";
import { toNotoriousError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { type AppState, CachedAppState, KvAppState, newId } from "@notorious/vault";
import { APP_VERSION } from "./appCoreTypes.ts";
import { AppCore } from "./appCore.ts";
import { defaultVaultLocation } from "./vaultLocations.ts";
import { allowSourceTreeReads } from "./threads.ts";
import { CRASH_FOLDER, CrashLog, folderCrashFiles } from "./crashLog.ts";
import { agentRunners, startAgentEndpointOn } from "./agents.ts";
import {
  AGENT_PORT_FILE,
  portCandidates,
  readFallbackPort,
  rememberFallbackPort,
} from "./agentPort.ts";
import { AgentWriteLedger } from "./agentWriteLedger.ts";
import type { CoreStart } from "./coreMessages.ts";
import type { CoreParts, CoreStarter } from "./coreService.ts";
import type { FolderDialogPort } from "./folderDialogPort.ts";
import { PageBridge } from "./pageBridge.ts";
import { NO_RENDERS, type RenderPort } from "./renderPort.ts";
import { NO_WINDOWS, type WindowPort } from "./windowPort.ts";
import { type ModelSource, NO_MODEL_SOURCE } from "./modelSourcePort.ts";
import { RATES_FILE } from "./exchangeRates.ts";
import { type EmbedPreviewSource, NO_EMBED_PREVIEW_SOURCE } from "./embedPreviewPort.ts";
import { KEY_FILE } from "./fileKeyStore.ts";
import { keyStoreFor } from "./keyMove.ts";
import { composeWorkerEntries } from "./workerEntries.ts";
import { NO_SECRETS, type SecretPort } from "./secretPort.ts";
import { NO_SYNC, type SyncPort } from "./storageSync.ts";
import { NO_STORAGE_PROBER, type StorageProber } from "./storageProbePort.ts";
import { NO_RELEASE_SOURCE, type ReleaseSource } from "./releasePort.ts";
import { type ExchangeRatesSource, NO_EXCHANGE_RATES_SOURCE } from "./exchangeRatesPort.ts";
import { linkSourceOf } from "./linkPreviews.ts";
import type { LinkPreviewsPart } from "./linkPreviews.ts";

/**
 * A run from source loads its code from the checkout, so its threads need to read it; the app as
 * built is given nothing.
 */
function grantSourceTree(start: CoreStart): void {
  if (start.development === true) allowSourceTreeReads(Deno.cwd());
}

/**
 * Starts the app's core: its state in the app data folder, the page bridge, and the agent
 * endpoint, which opens on its usual port or, when another program holds that (another copy of
 * the app, or `deno task mcp:dev`, may be serving it), on a fallback port (ADR-0684). It is left
 * out only when no port can be opened at all.
 */
export async function startCoreParts(
  start: CoreStart,
  dialog: FolderDialogPort,
  build: () => string,
  rates: ExchangeRatesSource = NO_EXCHANGE_RATES_SOURCE,
  models: ModelSource = NO_MODEL_SOURCE,
  embeds: EmbedPreviewSource = NO_EMBED_PREVIEW_SOURCE,
  windows: WindowPort = NO_WINDOWS,
  renders: RenderPort = NO_RENDERS,
  releases: ReleaseSource = NO_RELEASE_SOURCE,
  secrets: SecretPort = NO_SECRETS,
  storageProber: StorageProber = NO_STORAGE_PROBER,
  syncs: SyncPort = NO_SYNC,
  composition: CoreComposition = NO_COMPOSITION,
): Promise<CoreParts> {
  await Deno.mkdir(start.appFolder, { recursive: true });
  // Settings are answered from memory once known, so a board switch never waits on the state
  // file's disk commit for a camera it saved a moment ago (#1469).
  const appState = new CachedAppState(await KvAppState.open(start.appFolder));
  const crashLog = coreCrashLog(start);
  grantSourceTree(start);
  const core = await AppCore.start(
    {
      appState,
      person: start.person,
      defaultLocation: defaultVaultLocation(start.home),
      folderDialog: dialog,
      // Each vault's crash journal, kept in the app data folder, never in the vault.
      journalFolder: join(start.appFolder, "journal"),
      // This device's search index, never synced and always rebuildable (ADR-0154).
      searchFolder: join(start.appFolder, "search"),
      // The small picture of each board shown as it opens: a cache, never synced (ADR-0264).
      previewFolder: join(start.appFolder, "previews"),
      relationshipFolder: join(start.appFolder, "relationships"),
      // The last good list of each provider's models, never synced (ADR-0539).
      modelListFolder: join(start.appFolder, "modelLists"),
      // The titles and thumbnails of video links, fetched only while Link previews is on and
      // kept here, a bounded cache that is never synced (#182, ADR-0268).
      embedPreviews: { source: embeds, folder: join(start.appFolder, "embedPreviews") },
      linkPreviews: linkPreviewsPart(embeds, start.appFolder),
      // The exchange rates Solve converts with, kept beside it (ADR-0073).
      exchangeRates: { source: rates, file: join(start.appFolder, RATES_FILE) },
      // The model keys: Windows Credential Manager where the host can reach it, else the interim file.
      keyStore: keyStoreFor(join(start.appFolder, KEY_FILE), secrets),
      // Where a question to one of those models goes (#107, ADR-0213).
      models,
      // Where storage credentials and vault sync keys are kept, and a backend is tested (#1424).
      secrets,
      storageProber,
      syncs,
      // Where a request to show a vault in a window of its own goes (#246, ADR-0269).
      windows,
      // Where a request for a hidden render window goes (#564, ADR-0273).
      renders,
      // Where the update check learns of the latest release (#1203, ADR-0313).
      releases,
      ...(start.development === true ? { development: true } : {}),
      ...pluginOptionsOf(start, composition),
      ...restartsOf(start),
      crashLog,
    },
    () => newId(),
  ).catch((error: unknown) => {
    // A core that cannot start lets its state file go, so the folder can be removed.
    appState.close();
    throw error;
  });
  const bridge = new PageBridge(core, { build });
  const agents = await serveAgents(core, start, appState);
  core.setAgentSessions(agents);
  const bridgeFor = (window: string) => new PageBridge(core, { build, window });
  return { core, bridge, bridgeFor, agents, appState };
}

/**
 * The app's own core starter (#1582): every port the core service hands it reaches the core,
 * the storage prober and the syncs among them, with the page's build as `build` answers it and
 * what the plugin packages the app composed bring (`composition`).
 */
export function defaultCoreStarter(
  build: () => string,
  composition: CoreComposition,
): CoreStarter {
  return (
    start,
    dialog,
    rates,
    models,
    embeds,
    windows,
    renders,
    releases,
    secrets,
    prober,
    syncs,
  ) =>
    // The ports go on in the order the service hands them, with the build read where it is
    // asked for and the plugin packages' composition last.
    startCoreParts(
      start,
      dialog,
      build,
      rates,
      models,
      embeds,
      windows,
      renders,
      releases,
      secrets,
      prober,
      syncs,
      composition,
    );
}

/**
 * The local crash log the core's recoveries write (#1272, ADR-0322), in the app data folder.
 */
function coreCrashLog(start: CoreStart): CrashLog {
  return new CrashLog({
    files: folderCrashFiles(join(start.appFolder, CRASH_FOLDER)),
    writer: "core",
    version: APP_VERSION,
    platform: start.platform,
    home: start.home,
  });
}

/**
 * What the core is told about its plugins (ADR-0357): the shipped app starts with only the core
 * plugins on, a developer's `NOTORIOUS_PLUGINS` value, which the host read, when there is one, and
 * the plugin packages' commands and board worker the app composed it with (ADR-0364). The other
 * board-reading workers' entries, when the app composed them, are handed to the core's thread
 * starts here, once (ADR-0368). The unreleased plugins stay held back unless the host set the
 * developer switch for a development run (ADR-0403); a start that sets the switch without
 * `development` is not a development run, and the switch is ignored.
 */
export function pluginOptionsOf(start: CoreStart, composition: CoreComposition): CorePluginOptions {
  if (composition.workers !== undefined) composeWorkerEntries(composition.workers);
  const open = start.unreleasedPlugins === true && start.development === true;
  const defaults = {
    pluginDefaults: "public",
    pluginCommands: composition.commands,
    ...(composition.boardWorker === undefined ? {} : { boardWorker: composition.boardWorker }),
    ...(open ? { unreleasedPlugins: true } : {}),
  } as const;
  return start.plugins === undefined ? defaults : { ...defaults, plugins: start.plugins };
}

/**
 * The ledger of what agents added to each vault, read from the app state, so it still counts after
 * a restart (#1755).
 */
async function agentLedger(state: AppState): Promise<AgentWriteLedger> {
  const ledger = new AgentWriteLedger(state);
  await ledger.load();
  return ledger;
}

/**
 * Opens the agent endpoint (`openAgentEndpoint`) and tells the core where it is, and whether that
 * is a port other than its usual one, so the page shows the address really in use. Answers the
 * endpoint, or null when none could open.
 */
async function serveAgents(
  core: AppCore,
  start: CoreStart,
  appState: AppState,
): Promise<McpEndpoint | null> {
  const opened = await openAgentEndpoint(
    core,
    start.agentPort,
    await agentLedger(appState),
    join(start.appFolder, AGENT_PORT_FILE),
  );
  core.setAgentEndpoint(opened?.endpoint.url ?? null, opened !== null && !opened.usual);
  return opened?.endpoint ?? null;
}

/**
 * Starts the agent endpoint over the core on its usual port, or on the one it fell back to when
 * another program holds that (ADR-0684): the port of last time if it is free, else the next free
 * one, kept in the app data folder in `portFile`. `usual` is the one the endpoint opens on when it
 * can: `port` when the caller names one (tests), else `DEFAULT_MCP_PORT`. Answers null, with why
 * logged, only when the endpoint cannot open at all.
 */
async function openAgentEndpoint(
  core: AppCore,
  port: number | null,
  writeLedger: AgentWriteLedger,
  portFile: string,
): Promise<{ readonly endpoint: McpEndpoint; readonly usual: boolean } | null> {
  const usual = port ?? DEFAULT_MCP_PORT;
  try {
    const remembered = await readFallbackPort(portFile, usual);
    const endpoint = startAgentEndpointOn({
      writeLedger,
      registry: core.commands,
      ...agentRunners(core),
      access: core.agentAccess,
    }, portCandidates(usual, remembered));
    if (endpoint === null) return null;
    // A fallback is kept so the next start tries it first; the usual port keeps what was kept.
    if (endpoint.port !== usual && usual !== 0) await rememberFallbackPort(portFile, endpoint.port);
    return { endpoint, usual: usual === 0 || endpoint.port === usual };
  } catch (error) {
    // The app runs without an agent endpoint rather than not at all; why is logged.
    logError(toNotoriousError(error, "core"));
    return null;
  }
}

/**
 * Any web page's preview for the core: fetched through the host's channel and kept in the app
 * data folder's `linkPreviews` folder for every later view (ADR-0433 §9).
 */
function linkPreviewsPart(
  embeds: EmbedPreviewSource,
  appFolder: string,
): LinkPreviewsPart {
  return { source: linkSourceOf(embeds), folder: join(appFolder, "linkPreviews") };
}

/**
 * How the core was started again, from its start message: after Windows closed it, after Windows
 * restarted it, or after the host did.
 */
function restartsOf(start: {
  readonly closedByWindows?: boolean | undefined;
  readonly restartedByWindows?: boolean | undefined;
  readonly restarted?: boolean | undefined;
}): {
  readonly lastClosedByWindows?: true;
  readonly restartedByWindows?: true;
  readonly restartedByHost?: true;
} {
  return {
    ...(start.closedByWindows === true ? { lastClosedByWindows: true } : {}),
    ...(start.restartedByWindows === true ? { restartedByWindows: true } : {}),
    ...(start.restarted === true ? { restartedByHost: true } : {}),
  };
}
