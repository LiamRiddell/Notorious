/**
 * @module
 * The crash log's format and what `app.crash.read` answers (#1272, ADR-0322). The log is the
 * `crashes` folder in the app data folder: one JSON file per entry, written once and never
 * changed, named by when it was written, which side wrote it and a random part, so the core and
 * the shell host can each add entries without a lock. At most `MAX_CRASH_ENTRIES` are kept, the
 * oldest dropped, each at most `MAX_CRASH_ENTRY_BYTES`. An entry holds when, the version and
 * platform, what the recovery did, and the error as `toLogEntry` gives it, the
 * home folder written `~`. Nothing from a vault is in it, and nothing is sent anywhere.
 *
 * ```mermaid
 * flowchart LR
 *   ERROR["NotoriousError"] -->|"toLogEntry"| ENTRY["CrashEntry: at, version, did, error"]
 *   ENTRY --> FILE[("crashes/20261030T101500123Z-core-k3j9x0qa.json")]
 *   FILE --> READ["app.crash.read: since last seen, as Details shows each"]
 *   SEEN[("crashes/seen.json")] --> READ
 * ```
 */
import {
  boolean,
  dictionary,
  type InferReadonly,
  list,
  literal,
  number,
  object,
  oneOf,
  optional,
  text,
  union,
} from "@notorious/validation";

/**
 * The version of the entry format; an entry of any other version is skipped when read.
 */
export const CRASH_LOG_FORMAT = 1;

/**
 * The most entries the log keeps; the oldest are dropped past it.
 */
export const MAX_CRASH_ENTRIES = 50;

/**
 * The most bytes one entry's file may hold. An entry that would be larger loses its far causes'
 * stacks, then its far causes, then the end of its stack, until it fits.
 */
export const MAX_CRASH_ENTRY_BYTES = 32 * 1024;

/**
 * The most entries `app.crash.read` answers, the newest first.
 */
export const MAX_CRASHES_ANSWERED = 10;

/**
 * The sides that write the log: the core worker, and the shell host when the core itself stops.
 */
export const CRASH_WRITERS = ["core", "host"] as const;

/**
 * One side that writes the log.
 */
export type CrashWriter = (typeof CRASH_WRITERS)[number];

/**
 * What a recovery did about a crash: one of the error recoveries (`ERROR_RECOVERIES` of
 * `@notorious/validation/errors`, written out here so the page's first script, which reads the
 * log, does not carry the error registry), or `stopped` when the part failed so often it was
 * stopped for good.
 */
export const CRASH_ACTIONS = [
  "none",
  "retry",
  "restart-worker",
  "restart-core",
  "reload-page",
  "restart-app",
  "stopped",
] as const;

/**
 * One thing a recovery did.
 */
export type CrashAction = (typeof CRASH_ACTIONS)[number];

/**
 * An entry's id, which is its file name without `.json`: the time it was written (UTC, to the
 * millisecond), the writer and eight random letters or digits. Ids sort in the order written.
 */
export const CRASH_ID = /^\d{8}T\d{9}Z-(?:core|host)-[a-z0-9]{8}$/;

/**
 * A time as `Date.toISOString()` writes it.
 */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * The most a count of crashes is said as.
 */
const MAX_COUNT = 9_999;

/**
 * A registered error code or part as the log writes it: a namespaced lowercase name. The log is
 * shown, never acted on, so the name is read for its shape rather than against the registry.
 */
const ERROR_WORD = /^[a-z][a-z0-9.-]{0,63}$/;

/**
 * An error's class name.
 */
const ERROR_CLASS = /^[A-Z][A-Za-z0-9]{0,63}$/;

/**
 * The longest message of an error, as `NotoriousError` keeps it.
 */
const MAX_MESSAGE = 2_000;

/**
 * The longest stack of an error, as `NotoriousError` keeps it.
 */
const MAX_STACK = 8_000;

/**
 * Builds the schema of an error's context: at most 16 safe facts by camelCase name.
 */
function contextSchema() {
  const value = union([
    number({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
    boolean(),
    text({ max: 128, pattern: /^[\w .:~/-]*$/ }),
  ]);
  return dictionary(value, { max: 16, names: /^[a-z][A-Za-z0-9]{0,31}$/ });
}

/**
 * Builds the schema of an error as the log keeps it (`toLogEntry`).
 */
function errorSchema() {
  const word = () => text({ max: 64, pattern: ERROR_WORD });
  const cause = object({
    name: text({ min: 1, max: 64, pattern: ERROR_CLASS }),
    message: text({ max: MAX_MESSAGE }),
    code: optional(word()),
    part: optional(word()),
    context: optional(contextSchema()),
    stack: optional(text({ max: MAX_STACK })),
  });
  return object({
    code: word(),
    part: word(),
    severity: oneOf(["refusal", "recoverable", "fatal"]),
    recovery: oneOf(CRASH_ACTIONS.filter((action) => action !== "stopped")),
    name: text({ min: 1, max: 64, pattern: ERROR_CLASS }),
    message: text({ max: MAX_MESSAGE }),
    context: contextSchema(),
    stack: optional(text({ max: MAX_STACK })),
    causes: list(cause, { max: 16 }),
    causesLeftOut: number({ min: 0, max: 10_000, whole: true }),
  });
}

/**
 * Builds the schema of one entry as its file holds it.
 */
function entryFields() {
  return {
    format: literal(CRASH_LOG_FORMAT),
    id: text({ max: 40, pattern: CRASH_ID }),
    at: text({ max: 24, pattern: ISO_TIME }),
    version: text({ max: 40, pattern: /^[0-9][0-9A-Za-z.+-]{0,39}$/ }),
    platform: optional(text({ max: 200, pattern: /^[\w .()+-]*$/ })),
    writer: oneOf(CRASH_WRITERS),
    did: oneOf(CRASH_ACTIONS),
    /**
     * How many entries this writer left out before this one, past its rate limit.
     */
    dropped: optional(number({ min: 1, max: MAX_COUNT, whole: true })),
    error: errorSchema(),
  };
}

/**
 * Builds the schema of how many crashes the log holds up to one: that day, in the 7 days and in
 * the 30 days before it, the crash itself counted.
 */
function oftenSchema() {
  const count = number({ min: 0, max: MAX_COUNT, whole: true });
  return object({ today: count, week: count, month: count });
}

/**
 * The longest technical details of one answered entry, in characters.
 */
export const MAX_CRASH_TECHNICAL = 20_000;

/**
 * Builds the schema of what `app.crash.read` answers. Each entry is answered as Details shows
 * it, worked out by the core: what stopped, how often, what was done and the technical details
 * as text. So the page reads a small shape, and its first script carries little of it.
 */
function buildReadSchema() {
  const count = number({ min: 0, max: MAX_COUNT, whole: true });
  const answered = object({
    id: text({ max: 40, pattern: CRASH_ID }),
    at: text({ max: 24, pattern: ISO_TIME }),
    version: text({ max: 40 }),
    platform: optional(text({ max: 200 })),
    part: text({ max: 64 }),
    code: text({ max: 64 }),
    did: oneOf(CRASH_ACTIONS),
    often: oftenSchema(),
    technical: text({ max: MAX_CRASH_TECHNICAL }),
  });
  return object({
    entries: list(answered, { max: MAX_CRASHES_ANSWERED }),
    unseen: count,
    total: count,
  });
}

/**
 * The entry schema, built the first time a file is read.
 */
let entry: ReturnType<typeof buildEntrySchema> | null = null;

/**
 * Builds the schema of one entry as its file holds it.
 */
function buildEntrySchema() {
  return object(entryFields());
}

/**
 * The schema each entry's file is read through (the core and the host).
 */
export function crashEntrySchema(): ReturnType<typeof buildEntrySchema> {
  entry ??= buildEntrySchema();
  return entry;
}

/**
 * The answer schema, built the first time an answer is read.
 */
let answer: ReturnType<typeof buildReadSchema> | null = null;

/**
 * The schema `app.crash.read`'s answer is read through (the page).
 */
export function crashLogReadSchema(): ReturnType<typeof buildReadSchema> {
  answer ??= buildReadSchema();
  return answer;
}

/**
 * One entry of the crash log.
 */
export type CrashEntry = InferReadonly<ReturnType<typeof buildEntrySchema>>;

/**
 * How many crashes the log holds up to one: that day, in 7 days and in 30 days.
 */
export type CrashCounts = InferReadonly<ReturnType<typeof oftenSchema>>;

/**
 * What `app.crash.read` answers: the newest entries since the last seen as Details shows them,
 * how many there are since the last seen, and how many the log holds.
 */
export type CrashLogRead = InferReadonly<ReturnType<typeof buildReadSchema>>;

/**
 * One answered entry.
 */
export type CrashLogEntry = CrashLogRead["entries"][number];
