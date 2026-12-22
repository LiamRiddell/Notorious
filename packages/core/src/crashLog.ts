/**
 * @module
 * The local crash log (#1272, ADR-0322): the one place every recovery writes what went wrong,
 * and Details reads. It is the `crashes` folder in the app data folder, one file per entry in
 * the format of `@notorious/protocol/crashLog`, written whole and atomically (a part file, then
 * a rename) and never changed. The core worker writes it when the supervisor restarts or stops
 * a worker and when the last session ended without a clean exit; the shell host writes it when
 * the core itself stops. The page's recoveries (#1275), the core's restart (#1273) and the
 * Windows restart (#1276) record through the same `record`.
 *
 * The watchdog's whole API is here: `record` an error and what the recovery did, `readSinceSeen`
 * for Details, `markSeen` once the person has seen them, `counts` for how often, and `clear` for
 * Settings. Each never throws: a log that cannot be written says why on standard error and the
 * app carries on, since a crash log must never be the next crash.
 *
 * ```mermaid
 * flowchart TD
 *   SUP["Supervisor: restart or stop a worker"] --> REC["record(error, did)"]
 *   HOST["Shell host: the core stopped"] --> REC
 *   START["Next start: the last session ended"] --> ENDED["recordEnded(startedAt, restarted)"] --> REC
 *   REC -->|"a refusal, or past 20 a minute"| SKIP["not a crash: left out, counted"]
 *   REC --> FIT["fitted to 32 KB"] --> FILE[("crashes/<id>.json")]
 *   FILE --> PRUNE["the oldest past 50 dropped"]
 *   FILE --> READ["readSinceSeen: newest first, as Details shows each"]
 *   SEEN[("crashes/seen.json")] --> READ
 *   MARK["markSeen"] --> SEEN
 * ```
 */
import { randomLettersAndDigits } from "@notorious/common";
import { join } from "@std/path";
import { check, literal, object, text } from "@notorious/validation";
import {
  ignoreExpected,
  NotoriousError,
  toNotoriousError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { toLogEntry, writeToStandardError } from "@notorious/validation/errorReports";
import {
  CRASH_ID,
  CRASH_LOG_FORMAT,
  type CrashAction,
  type CrashCounts,
  type CrashEntry,
  crashEntrySchema,
  type CrashLogEntry,
  type CrashLogRead,
  type CrashWriter,
  MAX_CRASH_ENTRIES,
  MAX_CRASH_ENTRY_BYTES,
  MAX_CRASH_TECHNICAL,
  MAX_CRASHES_ANSWERED,
} from "@notorious/protocol/crashLog";

/**
 * What a session that ended without a clean exit says in the log, and whether Windows started
 * Notorious again after it.
 */
function endedMessage(restarted: boolean): string {
  return restarted
    ? "the last session crashed or stopped responding, and Windows started Notorious again"
    : "the last session ended without a clean exit";
}

/**
 * The crash log's folder inside the app data folder.
 */
export const CRASH_FOLDER = "crashes";

/**
 * The file that names the newest entry the person has seen.
 */
export const SEEN_FILE = "seen.json";

/**
 * The most entries one writer adds in a minute; past it, entries are left out and counted on
 * the next one, so a part failing in a tight loop cannot churn the disk.
 */
export const MAX_CRASHES_PER_MINUTE = 20;

/**
 * A minute, in milliseconds.
 */
const MINUTE_MS = 60_000;

/**
 * A day, in milliseconds.
 */
const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * The files of the crash log: the one way the log reaches the disk, so a test can stand in a
 * folder in memory or one that fails.
 */
export interface CrashFiles {
  /**
   * Every file name in the folder; none when the folder does not exist yet.
   */
  names(): Promise<string[]>;
  /**
   * A file's text, or null when it is gone or larger than `maxBytes`.
   */
  read(name: string, maxBytes: number): Promise<string | null>;
  /**
   * Writes a file whole: to a part file first, then renamed over, so a reader never sees half.
   */
  write(name: string, text: string): Promise<void>;
  /**
   * Removes a file; one already gone is no failure.
   */
  remove(name: string): Promise<void>;
}

/**
 * True for the error Deno gives a file or folder that is not there.
 */
function isMissing(error: unknown): boolean {
  return error instanceof Deno.errors.NotFound;
}

/**
 * The crash log's files in `folder`, made when the first entry is written.
 */
export function folderCrashFiles(folder: string): CrashFiles {
  return {
    names: async () => {
      const names: string[] = [];
      try {
        for await (const entry of Deno.readDir(folder)) if (entry.isFile) names.push(entry.name);
      } catch (error) {
        // No folder yet is an empty log; anything else is a log that cannot be read.
        if (!isMissing(error)) throw toNotoriousError(error, "core");
      }
      return names;
    },
    read: async (name, maxBytes) => {
      try {
        const path = join(folder, name);
        if ((await Deno.stat(path)).size > maxBytes) return null;
        return await Deno.readTextFile(path);
      } catch (error) {
        if (isMissing(error)) return null;
        throw toNotoriousError(error, "core");
      }
    },
    write: async (name, body) => {
      await Deno.mkdir(folder, { recursive: true });
      const part = join(folder, `${name}.part`);
      await Deno.writeTextFile(part, body);
      await Deno.rename(part, join(folder, name));
    },
    remove: async (name) => {
      try {
        await Deno.remove(join(folder, name));
      } catch (error) {
        if (!isMissing(error)) throw toNotoriousError(error, "core");
      }
    },
  };
}

/**
 * How a crash log is made.
 */
export interface CrashLogOptions {
  readonly files: CrashFiles;
  /**
   * Which side writes through this log.
   */
  readonly writer: CrashWriter;
  /**
   * The app's version, written in every entry.
   */
  readonly version: string;
  /**
   * The system, as Details says it ("Windows 11 (26200)").
   */
  readonly platform?: string | undefined;
  /**
   * The person's home folder, written `~` in every entry.
   */
  readonly home?: string | undefined;
  /**
   * The time now, in milliseconds; the clock by default.
   */
  readonly now?: () => number;
  /**
   * Eight random lowercase letters or digits, for an entry's id.
   */
  readonly random?: () => string;
  /**
   * Where a log that cannot be written says why; standard error by default.
   */
  readonly report?: (line: string) => void;
}

/**
 * The seen file's schema: the id of the newest entry seen.
 */
const SEEN = object({
  format: literal(CRASH_LOG_FORMAT),
  seen: text({ max: 40, pattern: CRASH_ID }),
});

/**
 * An entry's file name.
 */
function fileOf(id: string): string {
  return `${id}.json`;
}

/**
 * The id an entry file's name holds, or null for any other file.
 */
function idOf(name: string): string | null {
  const id = name.endsWith(".json") ? name.slice(0, -5) : "";
  return CRASH_ID.test(id) ? id : null;
}

/**
 * The stamp an id starts with: `at` in UTC, without its separators.
 */
function stampOf(at: number): string {
  return new Date(at).toISOString().replace(/[-:.]/g, "");
}

/**
 * Bytes of an entry as its file holds it.
 */
function sizeOf(entry: CrashEntry): number {
  return new TextEncoder().encode(JSON.stringify(entry)).length;
}

/**
 * `entry` with its error changed by `change`.
 */
function withError(
  entry: CrashEntry,
  change: (error: CrashEntry["error"]) => CrashEntry["error"],
): CrashEntry {
  return { ...entry, error: change(entry.error) };
}

/**
 * The entry cut until its file fits `MAX_CRASH_ENTRY_BYTES`: first the stacks of the far causes,
 * then the far causes themselves (counted as left out), then the end of its stack, then the end
 * of its message. The code, part, what was done and when are always kept.
 */
export function fittedEntry(entry: CrashEntry): CrashEntry {
  let fitted = entry;
  const tooLarge = () => sizeOf(fitted) > MAX_CRASH_ENTRY_BYTES;
  // The far causes' stacks go first, one at a time from the far end.
  while (tooLarge() && fitted.error.causes.some((cause) => cause.stack !== undefined)) {
    fitted = withError(fitted, (error) => {
      const at = error.causes.findLastIndex((cause) => cause.stack !== undefined);
      const causes = error.causes.map((cause, index) => {
        if (index !== at) return cause;
        const { stack: _stack, ...rest } = cause;
        return rest;
      });
      return { ...error, causes };
    });
  }
  // Then the far causes themselves, each counted as left out.
  while (tooLarge() && fitted.error.causes.length > 0) {
    fitted = withError(fitted, (error) => ({
      ...error,
      causes: error.causes.slice(0, -1),
      causesLeftOut: error.causesLeftOut + 1,
    }));
  }
  // Then the end of the error's own stack, and last the end of its message, halved each time.
  while (tooLarge() && (fitted.error.stack ?? "") !== "") {
    fitted = withError(fitted, (error) => ({
      ...error,
      stack: (error.stack ?? "").slice(0, Math.floor((error.stack ?? "").length / 2)),
    }));
  }
  while (tooLarge() && fitted.error.message !== "") {
    fitted = withError(fitted, (error) => ({
      ...error,
      message: error.message.slice(0, Math.floor(error.message.length / 2)),
    }));
  }
  return fitted;
}

/**
 * The local calendar day of a time, as the person's clock says it.
 */
function dayOf(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/**
 * How many of `times` fall on the day of `at`, and in the 7 and 30 days up to it, `at` counted.
 */
export function countsAt(times: readonly number[], at: number): CrashCounts {
  const upTo = times.filter((time) => time <= at);
  const within = (days: number) => upTo.filter((time) => at - time < days * DAY_MS).length;
  const day = dayOf(at);
  return {
    today: Math.min(9_999, upTo.filter((time) => dayOf(time) === day).length),
    week: Math.min(9_999, within(7)),
    month: Math.min(9_999, within(30)),
  };
}

/**
 * The crash log of one writer. Its operations run one at a time, in the order asked.
 */
export class CrashLog {
  readonly #options: CrashLogOptions;
  readonly #now: () => number;
  #queue: Promise<unknown> = Promise.resolve();
  /**
   * When this writer wrote its entries in the last minute.
   */
  #recent: number[] = [];
  /**
   * The entries left out since the last one written, past the rate limit.
   */
  #dropped = 0;

  constructor(options: CrashLogOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /**
   * Records a crash: `error` as its log entry and what the recovery `did`. A refusal is an
   * honest no, never a crash, and is not recorded. Answers the entry written, or null when it was
   * not (a refusal, past the rate limit, or a disk that refused it).
   */
  record(error: NotoriousError, did: CrashAction): Promise<CrashEntry | null> {
    if (error.severity === "refusal") return Promise.resolve(null);
    const at = this.#now();
    this.#recent = this.#recent.filter((time) => at - time < MINUTE_MS);
    if (this.#recent.length >= MAX_CRASHES_PER_MINUTE) {
      this.#dropped += 1;
      return Promise.resolve(null);
    }
    this.#recent.push(at);
    const entry = fittedEntry(this.#entryOf(error, did, at));
    this.#dropped = 0;
    return this.#run(async () => {
      await this.#options.files.write(fileOf(entry.id), JSON.stringify(entry));
      await this.#prune();
      return entry;
    }, null);
  }

  /**
   * Records that the last session, which began at `startedAt`, ended without a clean exit,
   * unless the log already holds a crash from that session (the core stopping, which the host
   * wrote), so one crash is never counted twice. The end of the session before, which this
   * session's own start recorded, is no crash of this session: sessions that crash one after
   * another are each counted. With `restarted`, Windows started Notorious
   * again after it (#1276, ADR-0325): the entry says so and what was done is `restart-app`.
   */
  recordEnded(startedAt: string, restarted = false): Promise<CrashEntry | null> {
    const began = Date.parse(startedAt);
    return this.#run(async () => {
      const entries = await this.#entries();
      // A session's own crash, not an earlier session's end that its start recorded.
      const logged = entries.some((entry) =>
        entry.error.code !== "process.ended" && Date.parse(entry.at) >= began
      );
      return logged || Number.isNaN(began) ? null : true;
    }, null).then((record) =>
      record === null ? null : this.record(
        new UnexpectedError({
          code: "process.ended",
          message: endedMessage(restarted),
          context: {
            startedAt: new Date(began).toISOString(),
            ...(restarted ? { restartedByWindows: true } : {}),
          },
        }),
        restarted ? "restart-app" : "none",
      )
    );
  }

  /**
   * The entries since the last one seen, the newest first and at most `MAX_CRASHES_ANSWERED`,
   * each with how often; how many there are since the last seen; and how many the log holds.
   */
  readSinceSeen(): Promise<CrashLogRead> {
    return this.#run(async () => {
      const entries = await this.#entries();
      const seen = await this.#seen();
      const unseen = entries.filter((entry) => seen === null || entry.id > seen);
      const times = entries.map((entry) => Date.parse(entry.at));
      const answered = unseen.slice(-MAX_CRASHES_ANSWERED).reverse().map((entry) =>
        answeredEntry(entry, countsAt(times, Date.parse(entry.at)))
      );
      return { entries: answered, unseen: unseen.length, total: entries.length };
    }, { entries: [], unseen: 0, total: 0 });
  }

  /**
   * Marks every entry so far as seen, so Details shows only the ones after.
   */
  markSeen(): Promise<void> {
    return this.#run(async () => {
      const newest = (await this.#entries()).at(-1);
      if (newest === undefined) return;
      await this.#options.files.write(
        SEEN_FILE,
        JSON.stringify({ format: CRASH_LOG_FORMAT, seen: newest.id }),
      );
    }, undefined);
  }

  /**
   * How many crashes the log holds today, in the last 7 days and in the last 30.
   */
  counts(): Promise<CrashCounts> {
    return this.#run(async () => {
      const times = (await this.#entries()).map((entry) => Date.parse(entry.at));
      return countsAt(times, this.#now());
    }, { today: 0, week: 0, month: 0 });
  }

  /**
   * Removes every entry and the seen mark (Settings, About, Crash reports, Clear).
   */
  clear(): Promise<void> {
    return this.#run(async () => {
      for (const name of await this.#options.files.names()) {
        if (idOf(name) !== null || name === SEEN_FILE) await this.#options.files.remove(name);
      }
    }, undefined);
  }

  /**
   * Resolves once every operation asked so far has finished.
   */
  async settled(): Promise<void> {
    await this.#queue;
  }

  /**
   * The entry for `error`, written by this writer at `at`.
   */
  #entryOf(error: NotoriousError, did: CrashAction, at: number): CrashEntry {
    const random = this.#options.random?.() ?? randomLettersAndDigits(8);
    const platform = this.#options.platform;
    return {
      format: CRASH_LOG_FORMAT,
      id: `${stampOf(at)}-${this.#options.writer}-${
        /^[a-z0-9]{8}$/.test(random) ? random : randomLettersAndDigits(8)
      }`,
      at: new Date(at).toISOString(),
      version: /^[0-9][0-9A-Za-z.+-]{0,39}$/.test(this.#options.version)
        ? this.#options.version
        : "0.0.0",
      ...(platform === undefined || !/^[\w .()+-]{1,200}$/.test(platform) ? {} : { platform }),
      writer: this.#options.writer,
      did,
      ...(this.#dropped > 0 ? { dropped: Math.min(9_999, this.#dropped) } : {}),
      error: toLogEntry(error, this.#options.home),
    };
  }

  /**
   * Runs `work` after every operation before it. A failure is said on standard error as a typed
   * error and answers `fallback`, so the log never throws into the recovery that called it.
   */
  #run<Value>(work: () => Promise<Value>, fallback: Value): Promise<Value> {
    const next = this.#queue.then(work).catch((failure: unknown) => {
      const why = new UnexpectedError({
        code: "unexpected",
        message: "the crash log could not be written or read",
        part: "core",
        cause: failure,
      });
      (this.#options.report ?? writeToStandardError)(
        JSON.stringify({ error: toLogEntry(why, this.#options.home) }),
      );
      return fallback;
    });
    this.#queue = next;
    return next;
  }

  /**
   * Every entry that reads, oldest first. A file that does not read (cut short, another format,
   * too large) is passed over and dropped in time by the pruning.
   */
  async #entries(): Promise<CrashEntry[]> {
    const ids = (await this.#options.files.names()).flatMap((name) => idOf(name) ?? []).sort();
    const entries: CrashEntry[] = [];
    for (const id of ids) {
      const body = await this.#options.files.read(fileOf(id), MAX_CRASH_ENTRY_BYTES);
      const read = body === null ? null : readEntry(body);
      if (read !== null && read.id === id) entries.push(read);
    }
    return entries;
  }

  /**
   * The id of the newest entry seen, or null when none was.
   */
  async #seen(): Promise<string | null> {
    const body = await this.#options.files.read(SEEN_FILE, 1_024);
    if (body === null) return null;
    const read = check(SEEN, parsed(body));
    return read.ok ? read.value.seen : null;
  }

  /**
   * Drops the oldest entries past `MAX_CRASH_ENTRIES`, and this writer's part files left by a
   * write that never finished (another writer's may be in the middle of its own).
   */
  async #prune(): Promise<void> {
    const names = await this.#options.files.names();
    const ids = names.flatMap((name) => idOf(name) ?? []).sort();
    for (const id of ids.slice(0, Math.max(0, ids.length - MAX_CRASH_ENTRIES))) {
      await this.#options.files.remove(fileOf(id));
    }
    const ownPart = new RegExp(`-${this.#options.writer}-[a-z0-9]{8}\\.json\\.part$`);
    for (const name of names) if (ownPart.test(name)) await this.#options.files.remove(name);
  }
}

/**
 * The JSON in `body`, or undefined when it is not JSON.
 */
function parsed(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch (error) {
    // A file cut short reads as nothing, and is passed over.
    ignoreExpected(error, SyntaxError);
    return undefined;
  }
}

/**
 * An entry read from its file's text, or null when it does not read.
 */
export function readEntry(body: string): CrashEntry | null {
  const read = check(crashEntrySchema(), parsed(body));
  return read.ok ? read.value : null;
}

/**
 * The parts a worker runs as, which say what stopped better than the core that saw it stop.
 */
const WORKER_PARTS: ReadonlySet<string> = new Set([
  "board-worker",
  "content-worker",
  "vault-worker",
  "solve-worker",
  "search-worker",
  "history-worker",
]);

/**
 * What stopped: the worker a cause names when one does (a board worker's own error is the cause
 * of the `worker.failed` the core logged), otherwise the part the error came from.
 */
export function stoppedPart(entry: CrashEntry): string {
  if (WORKER_PARTS.has(entry.error.part)) return entry.error.part;
  const worker = entry.error.causes.find((cause) => WORKER_PARTS.has(cause.part ?? ""));
  return worker?.part ?? entry.error.part;
}

/**
 * One error's line and stack: the stack as it is when it already starts with the error's name,
 * otherwise the name and message over it.
 */
function errorBlock(name: string, message: string, stack: string | undefined): string {
  const head = message === "" ? name : `${name}: ${message}`;
  if (stack === undefined || stack === "") return head;
  return stack.startsWith(name) ? stack : `${head}\n${stack}`;
}

/**
 * The technical details of an entry as Details shows and Copy report copies them: its code,
 * part and what was done, then the error and each cause with its stack, the home folder already
 * written `~`, cut to `MAX_CRASH_TECHNICAL`.
 */
export function entryTechnical(entry: CrashEntry): string {
  const { error } = entry;
  const lines = [
    `${error.code} (${error.part}, ${error.severity}); did: ${entry.did}`,
    errorBlock(error.name, error.message, error.stack),
    ...error.causes.map((cause) =>
      `Caused by ${errorBlock(cause.name, cause.message, cause.stack)}`
    ),
  ];
  if (error.causesLeftOut > 0) lines.push(`(${error.causesLeftOut} more causes left out)`);
  if (entry.dropped !== undefined) {
    lines.push(`(${entry.dropped} crashes before this one were not logged)`);
  }
  return lines.join("\n").slice(0, MAX_CRASH_TECHNICAL);
}

/**
 * An entry as `app.crash.read` answers it: what Details shows, worked out here so the page reads
 * a small shape.
 */
export function answeredEntry(entry: CrashEntry, often: CrashCounts): CrashLogEntry {
  return {
    id: entry.id,
    at: entry.at,
    version: entry.version,
    ...(entry.platform === undefined ? {} : { platform: entry.platform }),
    part: stoppedPart(entry),
    code: entry.error.code,
    did: entry.did,
    often,
    technical: entryTechnical(entry),
  };
}
