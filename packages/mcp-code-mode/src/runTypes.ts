/**
 * @module
 * What a Code Mode run is held to and what it answers (ADR-0413): the limits, the bindings a
 * script reaches Notorious through, the result, and the messages between the loader and the
 * isolate. Everything the isolate sends is untrusted, so the loader reads it through the schemas
 * here, after checking its size, and never trusts a field it did not read.
 */
import { MAX_BINDING_NAME } from "./isolate/bindingName.ts";
import { OUTPUT_BATCH_LINES } from "./isolate/outputLimit.ts";
import {
  boolean,
  fieldsOf,
  type Infer,
  list,
  literal,
  number,
  object,
  optional,
  text,
  variant,
} from "@notorious/validation";

/**
 * The limits one run is held to.
 */
export interface RunLimits {
  /**
   * CPU time the script may spend in QuickJS, in milliseconds; waits for bindings are left out.
   */
  readonly cpuMs: number;
  /**
   * Wall time from start to end, waits included; the isolate is terminated past it.
   */
  readonly wallMs: number;
  /**
   * console.log output kept, in characters; the rest is left out and the result says how much.
   */
  readonly outputCharacters: number;
  /**
   * The largest return value, in characters of JSON.
   */
  readonly returnCharacters: number;
  /**
   * Binding calls one run may make.
   */
  readonly calls: number;
  /**
   * The largest binding input, in characters of JSON: the gateway's request limit.
   */
  readonly inputCharacters: number;
  /**
   * How deep a binding input may nest.
   */
  readonly inputDepth: number;
}

/**
 * The longest a run may last, whatever it is given or does: five minutes, the limit of a cloud
 * function. The loader kills the run's child process at this time (ADR-0490), so a script wedged
 * in a native call that the engine's interrupt cannot reach still ends.
 */
export const HARD_WALL_MS = 5 * 60 * 1_000;

/**
 * The limits a run gets unless it is given others (ADR-0413 decision 18, ADR-0490).
 */
export const DEFAULT_LIMITS: RunLimits = Object.freeze({
  cpuMs: 2_000,
  wallMs: HARD_WALL_MS,
  outputCharacters: 64 * 1024,
  returnCharacters: 64 * 1024,
  calls: 2_000,
  inputCharacters: 4 * 1024 * 1024,
  inputDepth: 64,
});

/**
 * The largest script a run takes, in characters.
 */
export const MAX_SCRIPT_CHARACTERS = 64 * 1024;

/**
 * How every Code Mode worker starts: a module worker with every permission denied. It is a value
 * of its own type, not an object literal written against `WorkerOptions`: a check that reads the
 * DOM's library has no `deno` field there and refuses the literal, while the value is assigned
 * under either library.
 */
export const FENCED_WORKER: {
  readonly type: "module";
  readonly deno: { readonly permissions: "none" };
} = Object.freeze({ type: "module", deno: Object.freeze({ permissions: "none" }) });

/**
 * The isolate's WebAssembly memory ceiling: the hard fence no script grows the process past.
 */
export const MEMORY_CEILING_BYTES = 64 * 1024 * 1024;

/**
 * QuickJS's own heap limit, set under the ceiling. Measured, it changes nothing: the engine
 * allocates the same amount under a 16, a 48 and a 200 MB limit, and the WebAssembly ceiling above
 * is what refuses a hog "out of memory" (#2916). It stays as the figure the ceiling is sized for.
 */
export const QUICKJS_HEAP_BYTES = 48 * 1024 * 1024;

/**
 * QuickJS's stack limit: small enough that a deep recursion is refused by QuickJS before V8's
 * own stack for the WebAssembly frames runs out (measured in the design spike: 512 KB was not).
 */
export const QUICKJS_STACK_BYTES = 160 * 1024;

/**
 * What a script session's QuickJS heap may hold: 16 MB (ADR-0413 decision 16), a third of a
 * one-run isolate's, since the session is kept and the variables in it stay. QuickJS's own memory
 * limit does not count a WebAssembly build's allocations, so the limit that holds is the memory's
 * ceiling below; this is the nominal figure the ceiling is sized for.
 */
export const SESSION_HEAP_BYTES = 16 * 1024 * 1024;

/**
 * A session's WebAssembly memory ceiling, the fence that holds: measured, a script's arrays
 * stopped at about 16 MB of data under it (a one-run isolate's 64 MB stops at about 47 MB), the
 * rest being the engine's static memory and the prelude. A script past it is refused "out of
 * memory".
 */
export const SESSION_CEILING_BYTES = 26 * 1024 * 1024;

/**
 * How long a script session may sit with no run before it ends: five minutes.
 */
export const SESSION_IDLE_MS = 5 * 60 * 1_000;

/**
 * How long a script session may live in all, runs and waits together: thirty minutes.
 */
export const SESSION_TOTAL_MS = 30 * 60 * 1_000;

/**
 * How many script sessions the app keeps at once. Each holds a child process of its own, about
 * 100 MB, over the two that serve every other run, so the number is small: a conversation past it
 * runs as one-run scripts and is told no session was kept.
 */
export const MAX_SESSIONS = 2;

/**
 * Why a script session ended, as a run is told: it sat idle, it lived its thirty minutes, its
 * key's scope changed, its key was revoked or its conversation ended, a run in it failed (so what
 * the variables hold no longer matches the board), its process died, it was the oldest idle one
 * when the app was full, or the app closed.
 */
export type SessionEndReason =
  | "idle"
  | "age"
  | "scope"
  | "revoked"
  | "ended"
  | "failed"
  | "lost"
  | "evicted"
  | "closed";

/**
 * What a run says of its session, when it asked for one: whether it ran on a kept context (the
 * variables of the runs before it are there), whether the session goes on after it, and the
 * reason a session that existed ended on this call, if one did.
 */
export interface SessionReport {
  readonly continued: boolean;
  readonly kept: boolean;
  readonly ended?: SessionEndReason;
}

/**
 * The codes a run can end with besides success, each registered once (ADR-0321).
 */
export type RunErrorCode =
  | "codemode.cpu-time"
  | "codemode.wall-time"
  | "codemode.memory"
  | "codemode.script"
  | "codemode.parse"
  | "codemode.types"
  | "codemode.canceled"
  | "codemode.isolate"
  | "codemode.busy"
  | "codemode.paused"
  | "codemode.rate-limited";

/**
 * Why a run applied nothing: its code, a plain message for the agent, the script's own line
 * when one is known, and how long to wait for `codemode.busy` and `codemode.rate-limited`.
 */
export interface RunError {
  readonly code: RunErrorCode;
  readonly message: string;
  readonly line?: number;
  readonly retryAfterMs?: number;
  /**
   * Each type error, with its line, for `codemode.types`.
   */
  readonly errors?: readonly {
    readonly line: number;
    readonly message: string;
    readonly code: number;
  }[];
}

/**
 * A binding call's answer: the command's value, or a refusal with the code a tool result would
 * carry (`not_allowed`, `locked`, `missing`, `invalid`, `rate_limited` and the rest).
 */
export type BindingAnswer =
  | { readonly ok: true; readonly value: unknown }
  | {
    readonly ok: false;
    readonly error: {
      readonly code: string;
      readonly message: string;
      readonly details?: Readonly<Record<string, unknown>>;
    };
  };

/**
 * Runs one binding call as the agent's scoped command: `name` is the command (or `board.list`)
 * and `input` the parsed JSON the script passed. The gateway builds it; the key, the session
 * and the scope stay inside it and never reach the isolate.
 */
export type Bindings = (name: string, input: unknown) => Promise<BindingAnswer>;

/**
 * What a run answers.
 */
export interface RunResult {
  readonly ok: boolean;
  readonly error?: RunError;
  /**
   * The script's console.log output, one line a call, at most the limit's characters.
   */
  readonly output: string;
  /**
   * How many characters of output were left out; 0 when none were.
   */
  readonly omitted: number;
  /**
   * The script's return value read back from its JSON, when it returned one that fit.
   */
  readonly returned?: unknown;
  /**
   * Why the return value is not given, when the script returned one that is not JSON or is too
   * large.
   */
  readonly returnNote?: string;
  /**
   * How many binding calls the script made.
   */
  readonly calls: number;
  /**
   * From asking for an isolate to the script starting: a spare's wait, or a fresh one's start.
   */
  readonly startMs: number;
  /**
   * CPU time the script spent in QuickJS, as the isolate counted it: 0 for one its type check
   * refused, which never ran, and -1 when it did not say.
   */
  readonly cpuMs: number;
  readonly wallMs: number;
  /**
   * What became of the run's script session; left out for a run that asked for none.
   */
  readonly session?: SessionReport;
}

/**
 * The most characters one message from the isolate may hold beyond a binding input.
 */
export const MESSAGE_OVERHEAD = 4_096;

/**
 * The most characters of lines the core reads from one run's child in all: eight calls of the
 * largest input, written with every character escaped. A call's input is cheap for a script to
 * make again and costs the core's thread to read, decode and parse twice, so a run that sends more
 * than this in all is ended (K1 of the security review) and its key counts a failure.
 */
export const MAX_RUN_LINE_CHARACTERS = 64 * 1024 * 1024;

/**
 * The most output messages one run may send beyond one for each call it made. The isolate posts
 * the output it holds before each binding call, so that the loader reads the output in the order it
 * was written: a script that logs and then awaits a call, over and over, sends one small output
 * message for each call, and those are paid for by the calls (which the run's call limit bounds
 * and its pace limits). Output with no call after it comes in batches of about 4 KB, so the 64 KB
 * limit takes a few dozen; past this many extra the isolate is not behaving and is ended (H2).
 */
export const MAX_OUTPUT_MESSAGES = 1_000;

/**
 * How many messages beyond twice its calls one run may send: its end and room to spare. A run's
 * messages are its calls, at most one output message before each, a bounded number of other output
 * batches, and its end (H2 of the Code Mode security review).
 */
export const MESSAGES_BEYOND_CALLS = 1_100;

/**
 * The most characters of a script's error message kept.
 */
export const MAX_ERROR_MESSAGE = 2_000;

/**
 * The permission states the isolate reports before it deletes `Deno`, for the fence check.
 */
const PERMISSIONS = fieldsOf({
  read: text({ max: 16 }),
  write: text({ max: 16 }),
  net: text({ max: 16 }),
  env: text({ max: 16 }),
  run: text({ max: 16 }),
  ffi: text({ max: 16 }),
  sys: text({ max: 16 }),
  import: text({ max: 16 }),
});

/**
 * A message from the isolate: ready with its fence, a binding call, a line of output, or the
 * end of the run.
 */
export const ISOLATE_MESSAGE = variant("type", [
  object({
    type: literal("ready"),
    permissions: PERMISSIONS,
    startMs: number({ min: 0, max: 1e9 }),
  }),
  object({
    type: literal("call"),
    id: number({ min: 0, max: 1e9, whole: true }),
    name: text({ max: MAX_BINDING_NAME }),
    input: text({ max: DEFAULT_LIMITS.inputCharacters }),
  }),
  object({
    type: literal("output"),
    lines: list(text({ max: DEFAULT_LIMITS.outputCharacters }), {
      min: 1,
      max: OUTPUT_BATCH_LINES,
    }),
    omitted: number({ min: 0, max: 1e12, whole: true }),
  }),
  object({
    type: literal("done"),
    ok: boolean(),
    name: optional(text({ max: 200 })),
    fault: optional(boolean()),
    message: optional(text({ max: MAX_ERROR_MESSAGE })),
    line: optional(number({ min: 0, max: 1e9, whole: true })),
    interrupted: optional(boolean()),
    parse: optional(boolean()),
    json: optional(text({ max: 16 * 1024 * 1024 })),
    returnNote: optional(text({ max: 500 })),
    /**
     * True when the host still holds the run's session after it.
     */
    session: optional(boolean()),
    cpuMs: number({ min: 0, max: 1e12 }),
    omitted: optional(number({ min: 0, max: 1e12, whole: true })),
  }),
]);

/**
 * The most characters a binding's answer may hold when the loader hands it to the child process:
 * the same 16 MB a script's whole memory is a quarter of, so a larger answer is refused to the
 * script as `invalid` instead of being sent.
 */
export const MAX_ANSWER_CHARACTERS = 16 * 1024 * 1024;

/**
 * The largest script the child process takes in a run message, in characters: what a run takes
 * (MAX_SCRIPT_CHARACTERS) after its types are stripped, with room for a stripper that pads.
 */
export const MAX_CHILD_SCRIPT_CHARACTERS = 2 * MAX_SCRIPT_CHARACTERS;

/**
 * The V8 heap a child process may use, in megabytes (`--max-old-space-size`): the QuickJS heap
 * and its WebAssembly memory sit outside it, so this holds only what the host's own JavaScript
 * keeps, and a child past it ends instead of growing (ADR-0490).
 */
export const CHILD_HEAP_MEGABYTES = 192;

/**
 * A message the loader sends the child process: the engine's limits once, a request for the next
 * isolate, a run, or a binding's answer. The child reads every one through this schema, so a
 * damaged line or a field out of range is refused, not trusted.
 */
export const HOST_MESSAGE = variant("type", [
  object({
    type: literal("setup"),
    ceilingBytes: number({ min: 1, max: 4 * 1024 * 1024 * 1024, whole: true }),
    heapBytes: number({ min: 1, max: 4 * 1024 * 1024 * 1024, whole: true }),
    stackBytes: number({ min: 1, max: 64 * 1024 * 1024, whole: true }),
  }),
  object({ type: literal("prepare") }),
  object({
    type: literal("run"),
    code: text({ max: MAX_CHILD_SCRIPT_CHARACTERS }),
    cpuMs: number({ min: 0, max: 1e9 }),
    outputCharacters: number({ min: 0, max: 1e9, whole: true }),
    returnCharacters: number({ min: 0, max: 1e9, whole: true }),
    calls: number({ min: 0, max: 1e9, whole: true }),
    inputCharacters: number({ min: 0, max: 1e9, whole: true }),
    seed: number({ min: -1e15, max: 1e15 }),
    now: number({ min: 0, max: 1e15 }),
    /**
     * `open` makes the run's isolate a session and keeps it when the run ends well; `continue`
     * runs on the session the host holds.
     */
    session: optional(text({ max: 8 })),
  }),
  object({
    type: literal("answer"),
    id: number({ min: 0, max: 1e9, whole: true }),
    result: text({ max: MAX_ANSWER_CHARACTERS }),
  }),
]);

/**
 * A message to the child process, read.
 */
export type HostMessage = Infer<typeof HOST_MESSAGE>;
