import { fromFileUrl, join } from "@std/path";
import { SOLVE_WORKER_URL } from "@notorious/solve-engine";
import { SEARCH_WORKER_URL } from "@notorious/search";
import { EXPORT_WORKER_URL, VAULT_IO_WORKER_URL } from "@notorious/vault";
import { BOARD_WORKER_URL } from "@notorious/collaboration-server";
import {
  ArgumentOutOfRangeError,
  fallbackWhenExpected,
  UnauthorizedError,
} from "@notorious/validation/errors";
import {
  assertMayStart,
  newWorkerLife,
  PART_OF_ROLE,
  PERMISSION_NAMES,
  type PongReply,
  PROTOCOL_VERSION,
  type ThreadRole,
  WorkerChannel,
} from "@notorious/protocol";
import { workerEntryOf } from "./workerEntries.ts";

/**
 * Where a thread may read and write. Everything else is denied.
 */
export interface ThreadAccess {
  readonly read: readonly string[];
  readonly write: readonly string[];
  /**
   * Environment variables the thread may read, by name; none unless listed.
   */
  readonly env?: readonly string[];
  /**
   * System libraries the thread may load through FFI, by full path; none unless listed.
   */
  readonly ffi?: readonly string[];
  /**
   * Programs the thread may run, by name; none unless listed. Only the credential worker on
   * Linux, for `secret-tool` (#1462, ADR-0352).
   */
  readonly run?: readonly string[];
  /**
   * Hosts the thread may reach over the network, by name; none unless listed. Only the rates
   * worker has one (ADR-0073).
   */
  readonly net?: readonly string[];
  /**
   * System readings the thread may make, by kind; none unless listed. Only the chat's stream
   * worker has one, `hostname`, which the `ai` package reads when it loads (ADR-0532).
   */
  readonly sys?: readonly string[];
}

/**
 * The environment variables Solve Engine's dependencies read when they load (a debug switch
 * and the build mode), the only ones a Solve worker may see (ADR-0017).
 */
export const SOLVE_ENVIRONMENT: readonly string[] = ["DEBUG_ABORTCTRL", "NODE_ENV"];

/**
 * The folders the core gives its threads.
 */
export interface CorePaths {
  /**
   * The vault this core has open, for its vault I/O worker.
   */
  readonly vault: string;
  /**
   * This device's search index folder in the app data folder.
   */
  readonly searchIndex: string;
  /**
   * The folder one export writes into, for that export's worker only.
   */
  readonly exportFolder?: string;
  /**
   * This vault's crash journal folder in the app data folder (`journal/<vault id>`), for its
   * vault worker only (ADR-0032).
   */
  readonly journal?: string;
}

/**
 * A kind of thread the core starts, the module it runs and the access it gets.
 */
export interface ThreadSpecification {
  readonly role: Exclude<ThreadRole, "core">;
  readonly module: URL;
  readonly access: (paths: CorePaths) => ThreadAccess;
}

/**
 * The package source folder a worker must read to load its own code.
 */
function codeFolders(module: URL): string[] {
  return module.protocol === "file:" ? [fromFileUrl(new URL("..", module))] : [];
}

const PROTOCOL_CODE = fromFileUrl(new URL("../../../packages/protocol/", import.meta.url));

/**
 * The source folders of a run from source, or none for the app as built.
 */
let sourceTreeFolders: readonly string[] = [];

/**
 * Lets every thread read the source tree a development run loads its code from. Under
 * `deno desktop --hmr` the modules are read from the checkout, not from the build's own files, so
 * Deno checks each module a worker loads against the worker's read fence at its real path, which
 * `import.meta.url` does not name (Deno 2.9.8,). The app as built never calls this: its
 * code is inside it and the fence names it. Given `null`, the grant is withdrawn.
 *
 * @param root The checkout's folder, which holds `apps`, `packages` and `node_modules`.
 */
export function allowSourceTreeReads(root: string | null): void {
  sourceTreeFolders = root === null
    ? []
    : ["apps", "packages", "node_modules"].map((name) => join(root, name));
}

/**
 * The thread layout from docs/architecture/engineering.md. Each worker reads only its own
 * code and the shared protocol, plus the folders named here; none may write anywhere
 * except the vault I/O worker in its vault and the search worker in its index.
 */
export const THREAD_SPECIFICATIONS: readonly ThreadSpecification[] = [
  { role: "board", module: BOARD_WORKER_URL, access: () => ({ read: [], write: [] }) },
  {
    role: "vault-io",
    module: VAULT_IO_WORKER_URL,
    access: (paths) => {
      const folders = paths.journal === undefined ? [paths.vault] : [paths.vault, paths.journal];
      return { read: folders, write: folders };
    },
  },
  {
    role: "solve",
    module: SOLVE_WORKER_URL,
    access: () => ({ read: [], write: [], env: SOLVE_ENVIRONMENT }),
  },
  {
    role: "search",
    module: SEARCH_WORKER_URL,
    access: (paths) => ({ read: [paths.searchIndex], write: [paths.searchIndex] }),
  },
];

/**
 * The export worker, started for one export and never with the others: it may read and write
 * the one folder the person chose for that export and nothing outside it (ADR-0020). A vault kept in
 * that folder is within its reach, and only its own code keeps it out (#4249).
 */
export const EXPORT_THREAD: ThreadSpecification = {
  role: "export",
  module: EXPORT_WORKER_URL,
  access: (paths) =>
    paths.exportFolder === undefined
      ? { read: [], write: [] }
      : { read: [paths.exportFolder], write: [paths.exportFolder] },
};

/**
 * A folder as the fence grants it: the path as given, and also its canonical path when that
 * differs (a Windows 8.3 short name such as `RUNNER~1`, a junction or a symlink). Deno checks a
 * worker's access against the resolved path, so a grant of the short or linked spelling alone
 * refuses the folder it names. Both spellings reach the same folder, so the fence is no wider.
 * A folder that does not exist yet keeps only the path as given.
 */
function grantFor(folder: string): readonly string[] {
  if (folder === "") return [folder];
  const canonical = (() => {
    try {
      return Deno.realPathSync(folder);
    } catch (error) {
      return fallbackWhenExpected(error, folder, Deno.errors.NotFound, Deno.errors.NotADirectory);
    }
  })();
  return canonical === folder ? [folder] : [folder, canonical];
}

/**
 * The Deno permissions that fence a thread to its access.
 */
export function threadPermissions(
  specification: ThreadSpecification,
  paths: CorePaths,
): Deno.PermissionOptionsObject {
  const access = specification.access(paths);
  return {
    read: [
      ...codeFolders(specification.module),
      PROTOCOL_CODE,
      ...sourceTreeFolders,
      ...access.read.flatMap(grantFor),
    ],
    write: access.write.length === 0 ? false : access.write.flatMap(grantFor),
    net: access.net === undefined || access.net.length === 0 ? false : [...access.net],
    env: access.env === undefined || access.env.length === 0 ? false : [...access.env],
    run: access.run === undefined || access.run.length === 0 ? false : [...access.run],
    ffi: access.ffi === undefined || access.ffi.length === 0 ? false : [...access.ffi],
    sys: access.sys === undefined || access.sys.length === 0 ? false : [...access.sys],
    import: false,
  };
}

/**
 * The Deno worker options for a thread: the fence of its specification, whichever module it
 * starts from (`workerEntryOf`).
 */
export function workerOptions(specification: ThreadSpecification, paths: CorePaths): WorkerOptions {
  // A value of its own type, not a literal written against WorkerOptions: a check that reads the
  // DOM's library has no `deno` field there and refuses the literal.
  const options: {
    readonly type: "module";
    readonly name: string;
    readonly deno: { readonly permissions: Deno.PermissionOptionsObject };
  } = {
    type: "module",
    name: specification.role,
    deno: { permissions: threadPermissions(specification, paths) },
  };
  return options;
}

/**
 * Why a thread's first answer was not accepted.
 */
export class FenceError extends UnauthorizedError {
  constructor(message: string, role: ThreadRole) {
    super({ code: "worker.fenced", message, part: PART_OF_ROLE[role], context: { role } });
    this.name = "FenceError";
  }
}

/**
 * Checks a thread's pong: the right role, this protocol version, and no permission held in
 * full. A worker with full access to anything is a broken fence, so it is refused.
 */
export function checkPong(specification: ThreadSpecification, reply: PongReply): void {
  if (reply.role !== specification.role) {
    throw new FenceError(
      `the ${specification.role} thread answered as ${reply.role}`,
      specification.role,
    );
  }
  if (reply.protocol !== PROTOCOL_VERSION) {
    throw new FenceError(
      `the ${specification.role} thread speaks protocol ${reply.protocol}, the core speaks ${PROTOCOL_VERSION}`,
      specification.role,
    );
  }
  const full = PERMISSION_NAMES.filter((name) => reply.permissions[name] === "full");
  if (full.length > 0) {
    throw new FenceError(
      `the ${specification.role} thread holds full ${full.join(", ")} permission`,
      specification.role,
    );
  }
}

/**
 * A running thread.
 */
export interface RunningThread {
  readonly specification: ThreadSpecification;
  readonly channel: WorkerChannel;
}

/**
 * How long a thread has to answer its first ping. The first answer includes loading and
 * compiling the thread's code, which on a cold, busy machine (a CI runner starting four
 * threads at once, or a first launch after an update) takes far longer than any later
 * request, so it gets its own budget rather than the 5 s request timeout.
 */
export const THREAD_START_TIMEOUT_MS = 30_000;

/**
 * How long a test lets a thread take to answer its first ping: 120 seconds. The first run in a
 * checkout compiles the composed worker entries (about 40 seconds when four board workers start at
 * once), which a built app does not pay, since its modules are compiled in.
 */
export const TEST_THREAD_START_TIMEOUT_MS = 120_000;

/**
 * The time a thread has to answer its first ping now: THREAD_START_TIMEOUT_MS unless a test raised
 * it with `allowSlowThreadStart`.
 */
let startTimeoutMs: number = THREAD_START_TIMEOUT_MS;

/**
 * Lets every thread this process starts take `ms` to answer its first ping, for the tests and
 * benchmarks that start composed workers in a checkout whose code is not compiled yet. Never
 * called by the app: its threads keep THREAD_START_TIMEOUT_MS. Refuses a time that is not a
 * positive whole number of milliseconds, or is shorter than the app's.
 */
export function allowSlowThreadStart(ms: number = TEST_THREAD_START_TIMEOUT_MS): void {
  if (!Number.isSafeInteger(ms) || ms < THREAD_START_TIMEOUT_MS) {
    throw new ArgumentOutOfRangeError({
      message: "a thread start time is a whole number of milliseconds, at least the app's",
      context: { ms: Number.isFinite(ms) ? ms : -1 },
    });
  }
  startTimeoutMs = ms;
}

/**
 * Starts one thread, waits for its first pong and checks its fence. A thread whose worker reads
 * a board starts from the entry the app composed for its role, when there is one (ADR-0368).
 */
export async function startThread(
  specification: ThreadSpecification,
  paths: CorePaths,
  timeoutMs: number = startTimeoutMs,
): Promise<RunningThread> {
  const part = PART_OF_ROLE[specification.role];
  // While this thread holds more workers than it tolerates that would not stop, it starts none
  // (ADR-0451): `worker.runaways`, whose recovery is to restart the app.
  assertMayStart(part);
  const entry = workerEntryOf(specification.module);
  const worker = new Worker(entry, workerOptions(specification, paths));
  const channel = new WorkerChannel(worker, part, newWorkerLife());
  try {
    checkPong(specification, await channel.ping(timeoutMs));
  } catch (error) {
    channel.close();
    throw error;
  }
  return { specification, channel };
}

/**
 * Every thread the core runs, started and checked.
 */
export interface CoreThreads {
  readonly threads: readonly RunningThread[];
  close(): void;
}

/**
 * Starts every thread in the layout; if any fails, stops the others and rethrows.
 */
export async function startThreads(paths: CorePaths, timeoutMs?: number): Promise<CoreThreads> {
  const results = await Promise.allSettled(
    THREAD_SPECIFICATIONS.map((specification) => startThread(specification, paths, timeoutMs)),
  );
  const threads = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  const failed = results.find((result) => result.status === "rejected");
  const close = () => threads.forEach((thread) => thread.channel.close());
  if (failed !== undefined && failed.status === "rejected") {
    close();
    throw failed.reason;
  }
  return { threads, close };
}
