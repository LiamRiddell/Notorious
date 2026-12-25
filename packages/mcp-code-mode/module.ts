/**
 * @module
 * @notorious/mcp-code-mode: Code Mode for agents over MCP (ADR-0413). An agent works on boards
 * by writing one TypeScript script against a typed, searchable API of the commands its key may
 * call. This entry holds the API's declarations, generated from the command registry, and the
 * catalog a session browses them through: the preamble, search, describe and the namespace
 * index. See README.md for its job and what it may depend on.
 */
import type { Command } from "@notorious/commands";
import { onBoard } from "./src/apiPaths.ts";

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/mcp-code-mode";

/**
 * The commands an agent whose key reaches everything may be offered: every command but the
 * person's own (app commands), those that drive the person's screen (view commands) and those only
 * a person may run (`peopleOnly`, accepting a thread's work, #4026). A
 * session's catalog is built from fewer, the ones its scope and the plugins that are on allow;
 * this is the widest, for the reference and the tests that keep the API in step with the
 * registry.
 */
export function agentCommands(commands: readonly Command[]): Command[] {
  return commands.filter((command) =>
    command.kind !== "app" && command.kind !== "view" && !collides(command) &&
    !(command.kind === "vault" && command.peopleOnly !== undefined)
  );
}

/**
 * Whether a command's name would sit where the API's own names do (security review L4): a root
 * namespace `boards` is the function `notorious.boards()`, and a `board` root that is not a
 * board's command (see `onBoard`) is the function `notorious.board(id)`. Such a command, which a
 * plugin could declare, is left out of the API; it stays a tool in tools mode.
 */
function collides(command: Command): boolean {
  const [root] = command.name.split(".");
  return root === "boards" || (root === "board" && !onBoard(command));
}

export {
  type ApiPath,
  bindingName,
  BOARD_KINDS,
  callOf,
  onBoard,
  pathOf,
  scriptSchema,
} from "./src/apiPaths.ts";
export {
  ApiCatalog,
  type ApiHit,
  MAX_QUERY,
  MAX_QUERY_WORDS,
  MAX_RESULTS,
  parametersOf,
} from "./src/catalog.ts";
export {
  BASE_TYPES,
  byName,
  declarationsFor,
  describeCommands,
  type DescribeWriters,
  describeWriters,
  safeName,
} from "./src/declarations.ts";
export { exampleInput, exampleOf, sampleValue, scriptLiteral } from "./src/examples.ts";
export { preambleOf } from "./src/preamble.ts";
export {
  ABBREVIATE_OVER,
  commentSafe,
  describeNode,
  documentLine,
  isSchemaNode,
  pascalCase,
  type SchemaNode,
  TypeWriter,
} from "./src/schemaTypes.ts";
export { nestsDeeper, readBindingInput } from "./src/bindingInput.ts";
export {
  CHECKER_MODE_ARGUMENT,
  checkerCommand,
  CHILD_MODE_ARGUMENT,
  CHILD_MODULE_URL,
  type ChildCommand,
  childCommand,
  isDenoExecutable,
} from "./src/childCommand.ts";
export {
  ChildSemanticChecker,
  SEMANTIC_DEADLINE_MS,
  type SemanticAnswer,
  type SemanticChecker,
} from "./src/checker/semanticChecker.ts";
export { CHECK_GUARD_MS } from "./src/checker/checkWork.ts";
export { type ChildEnd, ChildProcess, MAX_QUEUED_BYTES } from "./src/childProcess.ts";
export {
  busyError,
  CHILD_WAIT_MS,
  ChildSupervisor,
  FAILURE_WINDOW_MS,
  KeyChildren,
  MAX_CHILDREN,
  MAX_FAILURES,
  PAUSE_MS,
  type SupervisorOptions,
} from "./src/childSupervisor.ts";
export {
  endWords,
  type IsolateMessage,
  JSON_ESCAPE_FACTOR,
  MAX_LINE_BYTES,
  PREPARE_DEADLINE_MS,
  readIsolateMessage,
  READY_DEADLINE_MS,
  RUNS_PER_HOST,
  StartedIsolate,
  type StartOptions,
} from "./src/isolateHandle.ts";
export { DEFAULT_SPARES, type HostOutcome, IsolatePool } from "./src/isolatePool.ts";
export {
  IsolateLoader,
  type LoaderOptions,
  type RunOptions,
  type RunStopped,
  tooManyMessages,
  WEDGE_GRACE_MS,
} from "./src/loader.ts";
export { lineOf, LineReader } from "./src/processLines.ts";
export { cutText } from "./src/isolate/cutText.ts";
export {
  BUSY_RETRY_MS,
  KEY_CPU_MS,
  KEY_CPU_WINDOW_MS,
  MAX_RUNS,
  MAX_RUNS_PER_KEY,
  RunSlots,
  type Slot,
  SLOT_WAIT_MS,
  type SlotAnswer,
  type SlotOptions,
} from "./src/runSlots.ts";
export { compileChecked, compiledQuickjs } from "./src/quickjsModule.ts";
export {
  NO_DIFFERENCE,
  type RunChange,
  type RunDifference,
  runInTransaction,
  type RunTransaction,
  type TransactedOptions,
  type TransactedRun,
  type TransactionAnswer,
  type TransactionRefusal,
} from "./src/runTransaction.ts";
export {
  type BindingAnswer,
  type Bindings,
  CHILD_HEAP_MEGABYTES,
  DEFAULT_LIMITS,
  HARD_WALL_MS,
  HOST_MESSAGE,
  ISOLATE_MESSAGE,
  MAX_ANSWER_CHARACTERS,
  MAX_ERROR_MESSAGE,
  MAX_RUN_LINE_CHARACTERS,
  MAX_SCRIPT_CHARACTERS,
  MAX_SESSIONS,
  MEMORY_CEILING_BYTES,
  MESSAGE_OVERHEAD,
  QUICKJS_HEAP_BYTES,
  QUICKJS_STACK_BYTES,
  type RunError,
  type RunErrorCode,
  type RunLimits,
  type RunResult,
  SESSION_CEILING_BYTES,
  SESSION_HEAP_BYTES,
  SESSION_IDLE_MS,
  SESSION_TOTAL_MS,
  type SessionEndReason,
  type SessionReport,
} from "./src/runTypes.ts";
export {
  MAX_SESSION_NAME,
  REMEMBERED_ENDS,
  ScriptSessions,
  type SessionLimits,
} from "./src/scriptSessions.ts";
export {
  CHECKER_DEADLINE_MS,
  CHECKER_WORKER_URL,
  type CheckError,
  CheckerStripper,
  type StripAnswer,
  type TypeStripper,
} from "./src/typeStripper.ts";
