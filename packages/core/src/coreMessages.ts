/**
 * @module
 * The messages between the shell host on the main thread and the core worker (#260,
 * docs/architecture/core.md, stage 1). The host owns the window, the tray and the native
 * dialogs; the core worker owns everything else. The host forwards each page request and
 * each wait for events to the worker, and the worker asks the host for what only the main
 * thread may do: show the folder and save dialogs, open File Explorer, read the free space of an
 * export folder's drive (#1381), fetch exchange rates
 * through a worker fenced to the one rates host (ADR-0073), and learn the latest release
 * through a worker fenced to `api.github.com` (ADR-0313), and keep a secret in Windows Credential
 * Manager through a worker fenced to its library (#1439). Each side reads what
 * the other sends through the schemas here before acting on it.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Host as Shell host (main thread)
 *   participant Core as Core worker
 *   Host->>Core: start (folder, person, home)
 *   Core-->>Host: ready (agent endpoint)
 *   Page->>Host: notoriousRequest
 *   Host->>Core: page.request
 *   Core-->>Host: reply
 *   Host-->>Page: the reply
 *   Core->>Host: dialog.choose
 *   Host-->>Core: reply (the folder, or null)
 *   Core->>Host: dialog.space
 *   Host-->>Core: reply (the bytes free on the folder's drive, or null)
 *   Core->>Host: rates.fetch
 *   Host-->>Core: reply (the latest rates, or why not)
 *   Core->>Host: release.fetch
 *   Host-->>Core: reply (the latest release's version, or why not)
 *   Core->>Host: embed.preview
 *   Host-->>Core: reply (a video's title and thumbnail, or why not)
 *   Core->>Host: window.open_vault
 *   Host-->>Core: reply (opened, focused, or a refusal)
 *   Host->>Core: windows.changed
 *   Host->>Core: power.saving (the system is saving power, or no longer)
 *   Core->>Host: render.open
 *   Host-->>Core: reply (opened, or a refusal)
 *   Core->>Host: render.close
 *   Host->>Core: render.closed (a render window that closed on its own)
 *   Core->>Host: secret.put, secret.get, secret.remove
 *   Host-->>Core: reply (done, the secret or null, or one fixed sentence)
 *   Core->>Host: storage.probe (a backend to test)
 *   Host-->>Core: reply (reached, or offline or refused with one sentence)
 *   Core->>Host: storage.sync.start, storage.sync.stop
 *   Host->>Core: storage.sync.status (a backend's status, as its sync worker tells it)
 * ```
 */
import {
  boolean,
  check,
  type InferReadonly,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  refine,
  text,
  unknownValue,
  type ValidationResult,
  variant,
} from "@notorious/validation";
import {
  EMBED_PROVIDERS,
  MAX_HREF,
  MAX_STORAGE_REASON,
  readHref,
  SECRET_TARGET,
  SECRET_TEXT,
  STORAGE_BACKEND_ID,
  STORAGE_PROBE,
  SYNC_KEY_PATTERN,
} from "@notorious/protocol";
import { MODEL_CALL_FIELDS } from "./modelCall.ts";
import { DISCOVER_CALL_FIELDS } from "./modelDiscover.ts";
import { TURN_CALL_FIELDS } from "./turnSourcePort.ts";

/**
 * The longest path or name a start message carries.
 */
const MAX_PATH = 4_096;

/**
 * The longest error message a reply carries.
 */
export const MAX_REPLY_MESSAGE = 2_000;

/**
 * A request's id: a whole number the side that asked chose.
 */
const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A window's name, short and plain (windowSession.ts): anything else is dropped as unreadable.
 */
const WINDOW_NAME = text({ min: 1, max: 40, pattern: /^[a-z][a-z0-9-]{0,39}$/ });

/**
 * A render window's name, which only the core makes (windowSession.ts, #564).
 */
const RENDER_WINDOW_NAME = text({ min: 8, max: 40, pattern: /^render-[0-9]{1,9}$/ });

/**
 * Starts the core in the worker. The host reads the person's name and home folder from the
 * environment, so the worker needs no access to it.
 */
const START = object({
  type: literal("start"),
  appFolder: text({ min: 1, max: MAX_PATH }),
  person: text({ min: 1, max: 80 }),
  home: text({ min: 1, max: MAX_PATH }),
  /**
   * Whether the host can show Windows' folder dialog.
   */
  folderDialog: boolean(),
  /**
   * Whether the host can open a web page or an email address in the person's own program, with
   * the system's own library, which macOS and Linux have without a folder dialog (ADR-0676);
   * absent from an older host.
   */
  links: optional(boolean()),
  /**
   * Whether the host can fetch exchange rates (ADR-0073); absent from an older host.
   */
  exchangeRates: optional(boolean()),
  /**
   * Whether the host can ask a model a question through a worker fenced to the model's host
   * (#107, ADR-0213); absent from an older host.
   */
  models: optional(boolean()),
  /**
   * Whether the host can fetch the title and thumbnail of a video link through a worker fenced to
   * the provider's hosts (#182, ADR-0268); absent from an older host.
   */
  embedPreviews: optional(boolean()),
  /**
   * Whether the host can learn the latest release through a worker fenced to `api.github.com`
   * (#1203, ADR-0313); absent from an older host.
   */
  releases: optional(boolean()),
  /**
   * Whether the host can show a second vault in a window of its own (#246, ADR-0269); absent from
   * an older host.
   */
  windows: optional(boolean()),
  /**
   * Whether the host can open a hidden render window to paint a picture of a board no window shows
   * (#564, ADR-0273); absent from an older host.
   */
  renders: optional(boolean()),
  /**
   * Whether the host can keep secrets in Windows Credential Manager through a worker fenced to its
   * library (#1439, ADR-0207 addendum); absent from an older host.
   */
  credentials: optional(boolean()),
  /**
   * Whether the host can test a storage backend from a worker fenced to its one host (#1424,
   * ADR-0333); absent from an older host.
   */
  storageProbes: optional(boolean()),
  /**
   * Whether the host can sync a vault to a storage backend from a sync worker fenced to the
   * vault's folder and the backend's one host (#1423, #1424); absent from an older host.
   */
  storageSyncs: optional(boolean()),
  /**
   * The build of the page the host serves (ADR-0047).
   */
  build: text({ max: 256 }),
  /**
   * The port agents connect on; null for the usual one, 0 for any free port.
   */
  agentPort: nullable(number({ min: 0, max: 65_535, whole: true })),
  /**
   * A development run (`deno task dev`), which hot reloading and Ctrl+C end at any moment, so
   * it leaves no session marker to read as a crash; absent for the app as built.
   */
  development: optional(boolean()),
  /**
   * The developer's `NOTORIOUS_PLUGINS` value, which the host reads because the core worker has
   * no environment (ADR-0357); absent when the variable is not set. It is read through the
   * plugins schema in the core, so only its size is checked here.
   */
  plugins: optional(text({ max: 2_000 })),
  /**
   * The developer switch that opens the unreleased plugins (ADR-0403), which the host sets only for
   * a development run that is not the app as built (`apps/desktop/unreleasedSwitch.ts`); absent
   * otherwise. The core honors it only together with `development`.
   */
  unreleasedPlugins: optional(boolean()),
  /**
   * The last session ended because Windows closed its window (Alt+F4, the taskbar), which ends
   * the runtime before the core can clear its marker; that is no crash.
   */
  closedByWindows: optional(boolean()),
  /**
   * Windows started the app again after it crashed or stopped responding (`--restarted`, #1276,
   * ADR-0325): the next-start notice says so, and the crash log records that Windows restarted it.
   */
  restartedByWindows: optional(boolean()),
  /**
   * The host started this core again after the last one failed in the same run (#1273): the
   * marker the failed core left is that failure, which the host's crash log already holds, so it
   * is no crash of the last session; absent from a first start.
   */
  restarted: optional(boolean()),
  /**
   * The system as Details says it ("Windows 11 (26200)"), written in every crash log entry
   * (#1272); absent when the host could not tell.
   */
  platform: optional(text({ max: 200, pattern: /^[\w .()+-]{1,200}$/ })),
});

/**
 * How the host starts the core.
 */
export type CoreStart = InferReadonly<typeof START>;

/**
 * The answer to a request either side made: its value, or why it failed.
 */
const REPLY = object({
  type: literal("reply"),
  id: REQUEST_ID,
  ok: boolean(),
  value: unknownValue(),
  message: text({ max: MAX_REPLY_MESSAGE }),
});

/**
 * The answer to a request.
 */
export type Reply = InferReadonly<typeof REPLY>;

/**
 * Everything the host sends the core worker.
 */
const HOST_MESSAGE = variant("type", [
  START,
  REPLY,
  // What the model did in a turn the core started, read again by the core before it is used.
  object({ type: literal("turn.report"), turn: REQUEST_ID, report: unknownValue() }),
  object({
    type: literal("page.request"),
    id: REQUEST_ID,
    message: unknownValue(),
    /**
     * The window that sent it (#246, ADR-0271), answered by that window's session; absent from an
     * older host and for the first window.
     */
    window: optional(WINDOW_NAME),
  }),
  object({
    type: literal("page.next"),
    id: REQUEST_ID,
    cursor: unknownValue(),
    window: optional(WINDOW_NAME),
  }),
  object({
    type: literal("window.attach"),
    id: REQUEST_ID,
    window: WINDOW_NAME,
    vault: text({ min: 1, max: 26 }),
    path: text({ min: 1, max: MAX_PATH }),
  }),
  object({ type: literal("window.detach"), id: REQUEST_ID, window: WINDOW_NAME }),
  object({ type: literal("render.closed"), window: RENDER_WINDOW_NAME }),
  object({ type: literal("page.build"), build: text({ max: 256 }) }),
  object({ type: literal("core.snapshot"), id: REQUEST_ID }),
  object({ type: literal("core.closeCheck"), id: REQUEST_ID }),
  object({ type: literal("core.askToClose") }),
  object({
    type: literal("windows.changed"),
    canOpen: boolean(),
    elsewhere: list(text({ min: 1, max: 26 }), { max: 16 }),
  }),
  object({ type: literal("power.saving"), saving: boolean() }),
  // A status a vault's sync worker told about its backend (#1424): never a credential or the key.
  object({
    type: literal("storage.sync.status"),
    backend: STORAGE_BACKEND_ID,
    status: object({
      state: oneOf(["syncing", "synced", "offline", "refused"]),
      reason: nullable(text({ max: MAX_STORAGE_REASON })),
      syncedAt: nullable(number({ min: 0, max: 8_640_000_000_000_000, whole: true })),
    }),
  }),
  object({ type: literal("core.fence"), id: REQUEST_ID }),
  object({ type: literal("core.close"), id: REQUEST_ID }),
  // The host's watchdog asks each second whether the core still answers (#1273).
  object({ type: literal("core.ping"), id: REQUEST_ID }),
]);

/**
 * A message from the host to the core worker.
 */
export type HostMessage = InferReadonly<typeof HOST_MESSAGE>;

/**
 * Everything the core worker sends the host.
 */
const WORKER_MESSAGE = variant("type", [
  REPLY,
  object({ type: literal("ready"), agentEndpoint: nullable(text({ max: MAX_PATH })) }),
  // Why the core failed, in words, and as the typed error in its wire form (ADR-0321), which the
  // host reads through `fromWire`; an older core sends the words alone.
  object({
    type: literal("failed"),
    message: text({ max: MAX_REPLY_MESSAGE }),
    error: optional(unknownValue()),
  }),
  object({ type: literal("event"), event: unknownValue() }),
  object({
    type: literal("dialog.choose"),
    id: REQUEST_ID,
    title: text({ max: 200 }),
    startIn: nullable(text({ max: MAX_PATH })),
  }),
  object({ type: literal("dialog.show"), id: REQUEST_ID, path: text({ min: 1, max: MAX_PATH }) }),
  // A web page or an email address to open in the person's own program (#226, ADR-0676).
  object({
    type: literal("dialog.open"),
    id: REQUEST_ID,
    url: refine(
      text({ min: 1, max: MAX_HREF }),
      (url) => readHref(url) === url && !url.startsWith("notorious:"),
      "is not a web or email address",
    ),
  }),
  // The free space of an export folder's drive, asked before the export writes (#1381).
  object({
    type: literal("dialog.space"),
    id: REQUEST_ID,
    folder: text({ min: 1, max: MAX_PATH }),
  }),
  object({
    type: literal("dialog.save"),
    id: REQUEST_ID,
    title: text({ max: 200 }),
    startIn: nullable(text({ max: MAX_PATH })),
    fileName: text({ min: 1, max: 200 }),
    extension: text({ min: 1, max: 16 }),
    typeName: text({ min: 1, max: 60 }),
  }),
  object({
    type: literal("window.open_vault"),
    id: REQUEST_ID,
    vault: text({ min: 1, max: 26 }),
    path: text({ min: 1, max: MAX_PATH }),
  }),
  object({ type: literal("render.open"), id: REQUEST_ID, window: RENDER_WINDOW_NAME }),
  object({ type: literal("render.close"), id: REQUEST_ID, window: RENDER_WINDOW_NAME }),
  object({ type: literal("rates.fetch"), id: REQUEST_ID }),
  object({ type: literal("release.fetch"), id: REQUEST_ID }),
  object({
    type: literal("embed.preview"),
    id: REQUEST_ID,
    provider: oneOf(EMBED_PROVIDERS),
    video: text({ min: 1, max: 40 }),
  }),
  // A web page's preview, fetched by a worker fenced to its one host (ADR-0433).
  object({ type: literal("link.preview"), id: REQUEST_ID, href: text({ min: 1, max: 2_048 }) }),
  object({ type: literal("model.complete"), id: REQUEST_ID, ...MODEL_CALL_FIELDS }),
  // A provider's list of models, asked by a worker fenced to its one host (ADR-0539).
  object({ type: literal("model.discover"), id: REQUEST_ID, ...DISCOVER_CALL_FIELDS }),
  // A chat turn, run by a stream worker fenced to the model's host (ADR-0536): started with its
  // history and tools, answered call by call and stopped by the core; the host reports back with
  // `turn.report`.
  object({ type: literal("turn.start"), id: REQUEST_ID, ...TURN_CALL_FIELDS }),
  object({
    type: literal("turn.tool"),
    turn: REQUEST_ID,
    callId: text({ min: 1, max: 128 }),
    ok: boolean(),
    text: text({ max: 200_000 }),
  }),
  object({ type: literal("turn.stop"), turn: REQUEST_ID }),
  // A secret kept, read or deleted in Credential Manager under one of Notorious's names (#1439).
  object({
    type: literal("secret.put"),
    id: REQUEST_ID,
    target: SECRET_TARGET,
    secret: SECRET_TEXT,
  }),
  object({ type: literal("secret.get"), id: REQUEST_ID, target: SECRET_TARGET }),
  object({ type: literal("secret.remove"), id: REQUEST_ID, target: SECRET_TARGET }),
  // A storage backend tested from a worker fenced to its one host (#1424). Its credentials travel
  // no further than that worker.
  object({ type: literal("storage.probe"), id: REQUEST_ID, backend: STORAGE_PROBE }),
  // A vault's sync to a backend started or stopped (#1424). The credentials and the sync key
  // travel in the start alone, to the host and on to the sync worker, and no further.
  object({
    type: literal("storage.sync.start"),
    id: REQUEST_ID,
    vault: STORAGE_BACKEND_ID,
    folder: text({ min: 1, max: MAX_PATH }),
    backend: STORAGE_BACKEND_ID,
    settings: STORAGE_PROBE,
    key: text({ min: 43, max: 43, pattern: SYNC_KEY_PATTERN }),
  }),
  object({ type: literal("storage.sync.stop"), id: REQUEST_ID, backend: STORAGE_BACKEND_ID }),
]);

/**
 * A message from the core worker to the host.
 */
export type WorkerMessage = InferReadonly<typeof WORKER_MESSAGE>;

/**
 * Reads a message the host sent.
 */
export function readHostMessage(value: unknown): ValidationResult<HostMessage> {
  return check(HOST_MESSAGE, value);
}

/**
 * Reads a message the core worker sent.
 */
export function readWorkerMessage(value: unknown): ValidationResult<WorkerMessage> {
  return check(WORKER_MESSAGE, value);
}

/**
 * A reply carrying `value`.
 */
export function replyWith(id: number, value: unknown): Reply {
  return { type: "reply", id, ok: true, value, message: "" };
}

/**
 * A reply saying why the request failed, its message cut to MAX_REPLY_MESSAGE.
 */
export function replyFailed(id: number, error: unknown): Reply {
  const message = error instanceof Error ? error.message : "the request failed";
  return {
    type: "reply",
    id,
    ok: false,
    value: null,
    message: message.slice(0, MAX_REPLY_MESSAGE),
  };
}

/**
 * What the core worker holds, as it reports it for the fence test: no native libraries, no
 * programs, and the network only on this computer.
 */
export interface CoreFence {
  readonly ffi: Deno.PermissionState;
  readonly run: Deno.PermissionState;
  readonly sys: Deno.PermissionState;
  /**
   * The network beyond this computer.
   */
  readonly netElsewhere: Deno.PermissionState;
  /**
   * The agent endpoint's address on this computer.
   */
  readonly netLocal: Deno.PermissionState;
  /**
   * An environment variable outside the few Solve's workers need.
   */
  readonly envOther: Deno.PermissionState;
}

/**
 * What this thread holds, as the fence test reads it.
 */
export function reportFence(): CoreFence {
  const state = (descriptor: Deno.PermissionDescriptor) =>
    Deno.permissions.querySync(descriptor).state;
  return {
    ffi: state({ name: "ffi" }),
    run: state({ name: "run" }),
    sys: state({ name: "sys" }),
    netElsewhere: state({ name: "net", host: "example.com" }),
    netLocal: state({ name: "net", host: "127.0.0.1" }),
    envOther: state({ name: "env", variable: "PATH" }),
  };
}
