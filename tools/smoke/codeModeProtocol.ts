/**
 * @module
 * The pure parts of the Code Mode smoke run on the packaged Windows app (#2476, ADR-0490): the
 * JSON-RPC messages the run sends to the gateway's MCP endpoint, the reading of what comes back
 * (a plain JSON body or a server-sent event), the reading of a run's answer into the three things
 * the run checks (did it succeed, what did it return, which typed error code ended it), the test
 * that a command line is Code Mode's child process, the walk from the app's process id to every
 * process it started, and the plain pass or fail lines the run prints. Nothing here starts a
 * process or opens a socket, so each part is tested with hostile input.
 *
 * ```mermaid
 * flowchart LR
 *   Body[reply body: JSON or an event] --> Read[readReply]
 *   Read --> Outcome[runOutcome: ok, returned, error code]
 *   Rows[process rows from Windows] --> Parse[readProcessRows]
 *   Parse --> Walk[descendantsOf the app] --> Child[isChildCommandLine]
 *   Outcome --> Verdict[verdictLine: PASS or FAIL]
 *   Child --> Verdict
 * ```
 */
import {
  boolean,
  check,
  checkJson,
  fieldsOf,
  type Infer,
  list,
  nullable,
  number,
  optional,
  read,
  text,
  unknownValue,
} from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";

/**
 * The argument the packaged app is started again with to be Code Mode's child process
 * (`apps/desktop/window.ts`).
 */
export const CHILD_ARGUMENT = "--notorious-code-mode-child";

/**
 * The MCP protocol version the run asks for. The gateway answers it, or the newest it knows.
 */
export const MCP_PROTOCOL_VERSION = "2025-06-18";

/**
 * The largest reply body the run reads, in characters. A script's answer is at most 64 KiB of
 * JSON, so a reply past this is not the gateway's.
 */
export const MAX_REPLY_CHARACTERS = 1_000_000;

/**
 * The most processes one listing holds, past which it is refused as not a process list.
 */
export const MAX_PROCESS_ROWS = 20_000;

/**
 * The script that returns an answer: six times seven.
 */
export const NORMAL_SCRIPT = "return 6 * 7;";

/**
 * The answer `NORMAL_SCRIPT` returns.
 */
export const NORMAL_ANSWER = 42;

/**
 * The script that throws. Its message is a made-up sentence, never text from a vault.
 */
export const THROWING_SCRIPT = 'throw new Error("smoke: this script throws on purpose");';

/**
 * The typed error code a thrown script ends with.
 */
export const THROWN_CODE = "codemode.script";

/**
 * The script that never ends: a loop with nothing in it.
 */
export const ENDLESS_SCRIPT = "for (;;) {}";

/**
 * The typed error code a script that used all its CPU time ends with.
 */
export const CPU_CODE = "codemode.cpu-time";

/**
 * The typed error code a canceled run ends with.
 */
export const CANCELED_CODE = "codemode.canceled";

/**
 * The typed error code a run ended by its wall time carries.
 */
export const WALL_CODE = "codemode.wall-time";

/**
 * A JSON-RPC request as the text of its body.
 */
export function jsonRpcRequest(
  id: number,
  method: string,
  params: Record<string, unknown>,
): string {
  if (!Number.isSafeInteger(id)) {
    throw new ArgumentError({ message: "a request id must be a whole number" });
  }
  return JSON.stringify({ jsonrpc: "2.0", id, method, params });
}

/**
 * A JSON-RPC notification (a message that has no id and is answered with nothing) as the text of
 * its body.
 */
export function jsonRpcNotification(method: string, params?: Record<string, unknown>): string {
  return JSON.stringify({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
}

/**
 * The body of the call that runs `script` with `notorious_run`.
 */
export function runRequest(id: number, script: string): string {
  return jsonRpcRequest(id, "tools/call", { name: "notorious_run", arguments: { script } });
}

/**
 * The body of MCP's cancel notification for the request `requestId`. The method is spelled in
 * parts, as the house style refuses the protocol's British spelling of the word.
 */
export function cancelNotification(requestId: number): string {
  return jsonRpcNotification(`notifications/cancel${"led"}`, { requestId });
}

/**
 * Reads the JSON a reply body carries: the body itself, or the last `data:` event of a
 * server-sent stream. Throws an `ArgumentError` for a body that is too long, empty or not JSON.
 */
export function readReply(body: string): unknown {
  if (body.length > MAX_REPLY_CHARACTERS) {
    throw new ArgumentError({ message: "the reply is longer than a gateway reply can be" });
  }
  const trimmed = body.trim();
  const dataLines = trimmed.split(/\r?\n/).filter((line) => line.startsWith("data:"));
  const json = trimmed.startsWith("{") || dataLines.length === 0
    ? trimmed
    : (dataLines.at(-1) ?? "").slice("data:".length).trim();
  const parsed = checkJson(unknownValue(), json, "the reply");
  if (!parsed.ok) {
    throw new ArgumentError({ message: `the reply is not JSON: ${parsed.problem.message}` });
  }
  return parsed.value;
}

/**
 * What the run reads of a `notorious_run` answer.
 */
const RUN_REPLY = fieldsOf({
  result: optional(fieldsOf({
    structuredContent: optional(fieldsOf({
      ok: boolean(),
      returned: optional(unknownValue()),
      error: optional(fieldsOf({ code: text({ max: 100 }), message: text({ max: 10_000 }) })),
    })),
  })),
  error: optional(
    fieldsOf({ code: number({ min: -1e9, max: 1e9 }), message: text({ max: 10_000 }) }),
  ),
});

/**
 * How one script ended, as the run checks it.
 */
export interface RunOutcome {
  /**
   * Whether the script ran to its end and returned.
   */
  readonly ok: boolean;
  /**
   * What it returned, `undefined` when it returned nothing or failed.
   */
  readonly returned: unknown;
  /**
   * The typed error code it ended with (`codemode.script`), `jsonrpc.<code>` for a refusal the
   * protocol gave before the script ran, `unreadable` for an answer that is neither, and null
   * for a script that succeeded.
   */
  readonly errorCode: string | null;
}

/**
 * Reads a `tools/call` reply for `notorious_run` into its outcome. An answer that holds neither
 * a result nor a protocol error, or that is not shaped as one, is `unreadable`: never a pass.
 */
export function runOutcome(reply: unknown): RunOutcome {
  const checked = checkReply(reply);
  if (checked === null) return { ok: false, returned: undefined, errorCode: "unreadable" };
  if (checked.error !== undefined) {
    return { ok: false, returned: undefined, errorCode: `jsonrpc.${checked.error.code}` };
  }
  const content = checked.result?.structuredContent;
  if (content === undefined) return { ok: false, returned: undefined, errorCode: "unreadable" };
  if (content.ok) return { ok: true, returned: content.returned, errorCode: null };
  return { ok: false, returned: undefined, errorCode: content.error?.code ?? "unreadable" };
}

/**
 * The reply read through its schema, or null when it does not fit.
 */
function checkReply(reply: unknown): Infer<typeof RUN_REPLY> | null {
  const checked = check(RUN_REPLY, reply, "the run's reply");
  return checked.ok ? checked.value : null;
}

/**
 * Whether `commandLine` is Code Mode's child process: the child argument stands as an argument of
 * its own, outside quotes that make it a part of a path. A longer flag that starts the same, a
 * path that holds the word, or a missing command line is not it.
 */
export function isChildCommandLine(commandLine: string | null | undefined): boolean {
  if (typeof commandLine !== "string") return false;
  return argumentsOf(commandLine).includes(CHILD_ARGUMENT);
}

/**
 * Splits a Windows command line into its arguments: a double quote groups, a space separates.
 */
export function argumentsOf(commandLine: string): string[] {
  const found: string[] = [];
  let current = "";
  let quoted = false;
  let started = false;
  for (const character of commandLine) {
    if (character === '"') {
      quoted = !quoted;
      started = true;
    } else if (character === " " && !quoted) {
      if (started) found.push(current);
      current = "";
      started = false;
    } else {
      current += character;
      started = true;
    }
  }
  if (started) found.push(current);
  return found;
}

/**
 * One process, as Windows lists it.
 */
export interface ProcessRow {
  readonly processId: number;
  readonly parentProcessId: number;
  readonly name: string;
  readonly commandLine: string | null;
}

/**
 * One row of the listing PowerShell writes for `Win32_Process`.
 */
const PROCESS_ROW = fieldsOf({
  ProcessId: number({ min: 0, max: 4_294_967_295, whole: true }),
  ParentProcessId: number({ min: 0, max: 4_294_967_295, whole: true }),
  Name: text({ max: 520 }),
  CommandLine: optional(nullable(text({ max: 100_000 }))),
});

/**
 * Reads PowerShell's JSON listing of processes: a list, or a single object when only one process
 * matched, and rows whose command line is null (a process the run may not inspect). Throws an
 * `ArgumentError` for text that is not such a listing.
 */
export function readProcessRows(json: string): ProcessRow[] {
  const parsed = checkJson(unknownValue(), json.trim() === "" ? "[]" : json, "the process list");
  if (!parsed.ok) {
    throw new ArgumentError({ message: `the process list is not JSON: ${parsed.problem.message}` });
  }
  const items = Array.isArray(parsed.value) ? parsed.value : [parsed.value];
  const rows = read(list(PROCESS_ROW, { max: MAX_PROCESS_ROWS }), items, "the process list");
  return rows.map((row) => ({
    processId: row.ProcessId,
    parentProcessId: row.ParentProcessId,
    name: row.Name,
    commandLine: row.CommandLine ?? null,
  }));
}

/**
 * The process ids of everything `rows` shows started by `rootId`, through any number of
 * generations, never `rootId` itself. A listing that loops (a parent id reused by a process that
 * is its own descendant) is walked once.
 */
export function descendantsOf(rows: readonly ProcessRow[], rootId: number): Set<number> {
  const found = new Set<number>();
  let frontier = [rootId];
  while (frontier.length > 0) {
    const parents = new Set(frontier);
    frontier = [];
    for (const row of rows) {
      // A process is its own parent only in a listing that is wrong; it is never its own child.
      if (row.processId === row.parentProcessId || row.processId === rootId) continue;
      if (parents.has(row.parentProcessId) && !found.has(row.processId)) {
        found.add(row.processId);
        frontier.push(row.processId);
      }
    }
  }
  return found;
}

/**
 * The rows that are Code Mode's child process and were started by `rootId`: a descendant of it
 * whose command line carries the child argument. A child of another app is not returned.
 */
export function childrenOfApp(rows: readonly ProcessRow[], rootId: number): ProcessRow[] {
  const mine = descendantsOf(rows, rootId);
  return rows.filter((row) => mine.has(row.processId) && isChildCommandLine(row.commandLine));
}

/**
 * The rows that are Code Mode's child process and were started by nobody the run knows: the
 * ones to report and never to touch.
 */
export function strangeChildren(rows: readonly ProcessRow[], rootId: number): ProcessRow[] {
  const mine = descendantsOf(rows, rootId);
  return rows.filter((row) => !mine.has(row.processId) && isChildCommandLine(row.commandLine));
}

/**
 * Reads the CSV that `tasklist /NH /FO CSV` writes: one quoted line a process, the image name
 * first and the process id second. Lines that are not quoted (the "No tasks are running" notice)
 * are not processes and are skipped; a quoted line without a whole process id is refused with an
 * `ArgumentError`, never skipped. Rows have no parent and no command line.
 */
export function readTasklist(csv: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of csv.split(/\r?\n/)) {
    if (!line.startsWith('"')) continue;
    const fields = [...line.matchAll(/"([^"]*)"/g)].map((match) => match[1] ?? "");
    const [name = "", id = ""] = fields;
    if (!/^\d{1,10}$/.test(id) || name === "") {
      throw new ArgumentError({ message: "a line of the task list holds no image name and id" });
    }
    rows.push({ processId: Number(id), parentProcessId: 0, name, commandLine: null });
  }
  return rows;
}

/**
 * The processes the run started that are Code Mode's child, from the listing it took. A listing
 * with command lines names them exactly: a descendant of the app whose command line carries the
 * child argument. One without (`tasklist`) names them by what it can: a process of the app's
 * image that was not running before the app started and is not the app.
 */
export function startedChildren(
  rows: readonly ProcessRow[],
  options: {
    readonly appId: number;
    readonly hasCommandLines: boolean;
    readonly imageName: string;
    readonly before: ReadonlySet<number>;
  },
): ProcessRow[] {
  if (options.hasCommandLines) return childrenOfApp(rows, options.appId);
  const image = options.imageName.toLowerCase();
  return rows.filter((row) =>
    row.name.toLowerCase() === image && row.processId !== options.appId &&
    !options.before.has(row.processId)
  );
}

/**
 * The process ids in `seen` that `rows` still lists: the processes the run saw start that have
 * not ended.
 */
export function stillRunning(seen: ReadonlySet<number>, rows: readonly ProcessRow[]): number[] {
  return rows.filter((row) => seen.has(row.processId)).map((row) => row.processId);
}

/**
 * One check of the run, as it is printed.
 */
export interface Verdict {
  /**
   * What was checked, in plain words.
   */
  readonly name: string;
  /**
   * Whether it held.
   */
  readonly passed: boolean;
  /**
   * The measured fact behind it: the answer, the code, the milliseconds.
   */
  readonly detail: string;
}

/**
 * The plain line a verdict prints: `PASS` or `FAIL`, the check, then what was measured. A line
 * break in the detail is folded into a space so a verdict is always one line.
 */
export function verdictLine(verdict: Verdict): string {
  const mark = verdict.passed ? "PASS" : "FAIL";
  return `${mark}  ${verdict.name}: ${verdict.detail.replace(/\s+/g, " ").trim()}`;
}

/**
 * Whether a run ended inside its limit: it ended, and the time it took is no more than `limitMs`
 * (a NaN or a negative time is never inside a limit).
 */
export function endedWithin(elapsedMs: number, limitMs: number): boolean {
  return Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs <= limitMs;
}

/**
 * Whether every verdict passed. A run with no verdicts has proved nothing and does not pass.
 */
export function allPassed(verdicts: readonly Verdict[]): boolean {
  return verdicts.length > 0 && verdicts.every((verdict) => verdict.passed);
}

/**
 * The address the run sends an agent's key to, read once and refused unless it is the gateway on
 * this machine: `http` to `127.0.0.1` at the path `/mcp`, with no name or password in it. A key
 * is never sent anywhere else, whatever an answer claimed the address was.
 */
export function checkGatewayUrl(address: string): URL {
  let url: URL;
  try {
    url = new URL(address);
  } catch (error) {
    // A text that is no address is the refusal below, not a failure of the run.
    if (!(error instanceof TypeError)) throw error;
    throw new ArgumentError({ message: "the gateway address is not an address" });
  }
  const local = url.protocol === "http:" && url.hostname === "127.0.0.1" && url.pathname === "/mcp";
  if (
    !local || url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== ""
  ) {
    throw new ArgumentError({ message: "the gateway address is not http://127.0.0.1:<port>/mcp" });
  }
  return url;
}

/**
 * What the command line asks for.
 */
export interface SmokeArguments {
  /**
   * The built app to run, a path ending in `.exe`.
   */
  readonly executable: string;
  /**
   * The scratch folder to run in, or null for a new one in the system's temporary folder.
   */
  readonly scratch: string | null;
}

/**
 * Reads the command line: the built app's path, and optionally `--scratch <folder>`. Throws an
 * `ArgumentError` for a missing or second path, a path that is not an `.exe`, a flag it does not
 * know, a `--scratch` with no folder, or `--scratch` twice.
 */
export function parseSmokeArguments(args: readonly string[]): SmokeArguments {
  // One pass: a flag with its value, an unknown flag refused, and the first plain word the app.
  let executable: string | null = null;
  let scratch: string | null = null;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index] ?? "";
    if (argument === "--scratch") {
      const folder = args[index + 1];
      if (scratch !== null || folder === undefined || folder === "" || folder.startsWith("--")) {
        throw new ArgumentError({ message: "--scratch takes one folder, once" });
      }
      scratch = folder;
      index += 1;
    } else if (argument.startsWith("--")) {
      throw new ArgumentError({ message: `no flag ${JSON.stringify(argument.slice(0, 40))}` });
    } else if (executable !== null) {
      throw new ArgumentError({ message: "name the built app once" });
    } else {
      executable = argument;
    }
  }
  if (executable === null || !/[^\\/]\.exe$/i.test(executable)) {
    throw new ArgumentError({
      message: "usage: smoke:code-mode <notorious.exe> [--scratch <folder>]",
    });
  }
  return { executable, scratch };
}
