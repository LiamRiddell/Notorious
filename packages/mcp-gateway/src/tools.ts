/**
 * @module
 * The gateway's MCP tools: one for every command in the registry, generated from it, plus
 * two of the gateway's own: `board_list`, which lists the boards an agent may use, and
 * `board_batch`, which runs many edit commands as one change in one call.
 *
 * A board command's tool takes the command's own input plus `board`, the board to act on,
 * and an edit's tool also takes an optional `note` of intent for the activity log and an
 * optional `editSession`, which groups the text edits of one editing session into one undo. The input
 * is read against the command's schema here, so a mistake comes back to the agent at once,
 * naming the field; the board actor reads it again before it acts.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["tools/call: name and arguments"] --> FIND["Command for the tool name"]
 *   FIND --> SCOPE["Scope: board allowed, writes allowed"]
 *   SCOPE --> READ["Input read against the schema"]
 *   READ -->|"edit"| RUN["run message"]
 *   READ -->|"request"| REQUEST["read, lock or history message"]
 *   READ -->|"selection"| SELECT["select message: the agent's own selection"]
 *   READ -->|"window"| WINDOW["Desktop shell"]
 *   READ -->|"render"| PAINT["The window showing the board paints a picture"]
 *   RUN & REQUEST & SELECT --> ACTOR["Board actor"]
 *   ACTOR --> RESULT["Tool result, or a refusal with its reason"]
 * ```
 */
import {
  type Command,
  type CommandRegistry,
  type FoundHits,
  InputError,
  inputRefusalCode,
  type JsonSchema,
  list,
  NO_VAULT_BOARDS,
  object,
  offeredWithout,
  optional,
  type RequestAnswer,
  type RequestCommand,
  scopedVaultBoards,
  text,
  toolName,
  unavailableKinds,
  VAULT_SEARCH_INPUT,
  type VaultBoards,
  vaultBoardsOf,
  type VaultCommand,
} from "@notorious/commands";
import {
  anything,
  BOARD_ID_PATTERN,
  COMMAND_NAME_PATTERN,
  EDIT_GROUP_PATTERN,
  type LockDetails,
  MAX_COMMAND_NAME,
  MAX_NOTE,
  MAX_RUN_OPERATIONS,
  type RefusalCode,
  type ServerMessage,
} from "@notorious/protocol";
import { cutText, safeName } from "@notorious/mcp-code-mode";
import { check, dictionary, fieldsOf, ownField, unknownValue } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ConnectionError } from "./boardConnection.ts";
import {
  type DocumentContent,
  type ImageContent,
  renderContent,
  type RenderRunner,
  type TextFileContent,
} from "./renderTool.ts";
import { type AgentSession, type Scope, scopeRuns, scopeVault } from "./session.ts";
import { writeRefusal } from "./writeRefusal.ts";
import { type RunnerScope, withRunnerScope } from "./runnerScope.ts";
import { type BoardDirectory, LIST_DESCRIPTION, projectsFor } from "./boardDirectory.ts";
import { searchForAgent } from "./vaultSearchTool.ts";
import { type SolveRunner, workedNotes } from "./noteSolve.ts";
import { readContentForAgent } from "./contentReadTool.ts";
import { routeToContent } from "./contentRunTool.ts";
import { ACCESS, ACCESS_TOOL, accessTool, reachesEverything } from "./accessTool.ts";
import { batchRefusal } from "./batchRefusal.ts";
import { BATCH_DESCRIPTION } from "./batchDescription.ts";
import type { BoardMessage, CallRoute } from "./callRoute.ts";
import { doneSummary, replacedSummary, selectedSummary } from "./replySummaries.ts";
import {
  callThreadTool,
  isThreadToolName,
  THREAD_TOOLS,
  type ThreadRunner,
  ThreadToolRefusal,
  threadTools,
} from "./threadTools.ts";

/**
 * The boards of the vault an agent works in, as a board link reads them: the directory's own
 * answer, or the boards it lists, at the top of the vault and none deleted.
 */
async function vaultBoardsFor(
  directory: BoardDirectory,
  vault: string | null,
): Promise<VaultBoards> {
  if (directory.vaultBoards !== undefined) return await directory.vaultBoards(vault);
  const listed = await directory.list(vault);
  return vaultBoardsOf(
    listed.map((board) => ({ id: board.id, name: board.name, project: null, deleted: false })),
  );
}

/**
 * The refusal for an edit that names a board the agent may not link to, or null when every board
 * it names is one it may use and its vault holds (ADR-0072). A board outside the agent's scope is
 * refused `not_allowed` before the vault is asked, so a link is never a way to learn whether a
 * board it cannot see exists; a board its vault does not hold, a board in Recently deleted
 * included, is refused `no_board`. A command that names no board asks nothing of the vault.
 */
async function refusedBoardNamed(
  context: ToolContext,
  session: AgentSession,
  command: Command,
  input: unknown,
): Promise<ToolResult | null> {
  if (command.kind !== "edit" || command.boardsNamed === undefined) return null;
  const named = command.boardsNamed(input);
  if (named.length === 0) return null;
  const outside = named.find((board) => !session.mayUse(board));
  if (outside !== undefined) return refused("not_allowed", `you may not use board ${outside}`);
  const vault = await vaultBoardsFor(context.boards, scopeVault(session.scope));
  const absent = named.find((board) => vault.board(board)?.deleted !== false);
  return absent === undefined
    ? null
    : refused("no_board", `the vault you work in holds no board ${absent}`);
}

/**
 * Runs a window command in the desktop shell and answers what it reports.
 */
export type WindowRunner = (command: string, input: unknown) => Promise<unknown>;

/**
 * Runs a vault command (making, renaming or removing a project or a board) in the core, in the
 * vault the agent's scope names (null when it names none), for the agent whose key started the
 * session (`agent`, null for none: the agent commands then refuse it), and answers what it made.
 */
export type VaultRunner = (
  command: string,
  input: unknown,
  vault: string | null,
  agent: string | null,
  scope?: RunnerScope | null,
) => Promise<unknown>;

/**
 * Asks the search index for the blocks of one board matching `query`, narrowed to `kinds` when
 * given, best first; null when the host holds no index for the board. The host answers for a
 * board of the vault the agent works in (`vault`, null for the one on screen) and for none
 * other.
 */
export type FindRunner = (
  board: string,
  query: string,
  kinds: readonly string[] | null,
  vault: string | null,
) => Promise<FoundHits | null>;

/**
 * A tool as `tools/list` describes it.
 */
export interface Tool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
  /**
   * The schema of the tool's structured content, for a command that has one (#1771).
   */
  readonly outputSchema?: JsonSchema;
  readonly annotations: { readonly readOnlyHint: boolean };
}

/**
 * What a tool call answers.
 */
export interface ToolResult {
  readonly content: readonly { readonly type: "text"; readonly text: string }[];
  /**
   * The pictures a render command answers (#660), sent ahead of the text in the result's MCP
   * `content`.
   */
  readonly images?: readonly ImageContent[];
  /**
   * The PDFs (#236) and the files of text (a diagram's SVG or source, #1263) a render command
   * answers, sent ahead of the text as embedded resources.
   */
  readonly documents?: readonly (DocumentContent | TextFileContent)[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly isError?: boolean;
  /**
   * What the gateway adds beside the answer, such as the notice that the session's thread
   * changed (threadMove.ts).
   */
  readonly _meta?: Readonly<Record<string, unknown>>;
}

/**
 * Asks the person whether an agent may reach more than it does: answers the scope they
 * allowed, or null when they did not (S-AGENT-ADD's wider-scope dialog).
 */
export type AccessRequest = (
  agent: { readonly name: string; readonly scope: Scope },
  reason: string | null,
) => Promise<Scope | null>;

/**
 * What the tools need besides the session.
 */
export interface ToolContext {
  readonly registry: CommandRegistry;
  readonly boards: BoardDirectory;
  readonly window: WindowRunner | undefined;
  readonly vault: VaultRunner | undefined;
  /**
   * Finds words on a board with the search index (`board.find`); without it, the tool refuses.
   */
  readonly find?: FindRunner | undefined;
  /**
   * Works a note out for `board.note.read`; without it, that tool answers the lines alone.
   */
  readonly solve?: SolveRunner | undefined;
  /**
   * Asks the person for more access; without it, the tool is not offered.
   */
  readonly requestAccess?: AccessRequest | undefined;
  /**
   * Tells the session's client its tools changed, after its scope did.
   */
  readonly toolsChanged?: ((session: AgentSession) => void) | undefined;
  /**
   * Posts to and reads threads and the activity log; without it, the thread tools are not
   * offered.
   */
  readonly threads?: ThreadRunner | undefined;
  /**
   * Asks the window showing a board for a picture of blocks on it (#660); without it, render
   * commands are not offered.
   */
  readonly render?: RenderRunner | undefined;
}

/**
 * The largest result a tool call answers, in characters of JSON.
 */
export const MAX_RESULT_CHARACTERS = 16 * 1024 * 1024;

/**
 * The names of the gateway's own tools.
 */
export const GATEWAY_TOOLS = Object.freeze({
  list: "board_list",
  batch: "board_batch",
  access: ACCESS_TOOL,
});

/**
 * The `board` argument every board tool takes.
 */
const BOARD = text({
  max: 26,
  pattern: BOARD_ID_PATTERN,
  description: "The board's id, as board_list gives it",
});

/**
 * The `note` argument an edit's tool takes.
 */
const NOTE = text({
  max: MAX_NOTE,
  description: "Why you are making this change, for the activity log",
});

/**
 * The `editSession` argument an edit's tool takes.
 */
const EDIT_SESSION = text({
  max: 64,
  pattern: EDIT_GROUP_PATTERN,
  description: "An id you choose for one editing session (letters, digits and hyphens). " +
    "Consecutive text edits of one session to the same blocks are undone as one change.",
});

/**
 * Any value; the board actor reads a batch's inputs against each command's schema.
 */
const ANY = anything();

/**
 * The input of `board_batch`.
 */
const BATCH = object({
  board: BOARD,
  commands: list(
    object({
      command: text({ max: MAX_COMMAND_NAME, pattern: COMMAND_NAME_PATTERN }),
      input: ANY,
    }),
    { max: MAX_RUN_OPERATIONS, min: 1 },
  ),
  note: optional(NOTE),
  editSession: optional(EDIT_SESSION),
});

/**
 * The parts of an object's JSON Schema a tool's schema builds on: its fields, and the names of
 * the ones it requires.
 */
const OBJECT_JSON_SCHEMA = fieldsOf({
  properties: dictionary(unknownValue(), { max: 1_000 }),
  required: optional(list(text({ max: 200 }), { max: 1_000 })),
});

/**
 * A command's input schema (`json`) with the board, and for an edit the note, added.
 */
function boardSchema(command: Command, json: JsonSchema = command.input.json): JsonSchema {
  // Every command's input is an object schema, so its JSON Schema names its fields and the
  // ones required; one that does not adds nothing but the board.
  const read = check(OBJECT_JSON_SCHEMA, json);
  const properties = read.ok ? read.value.properties : {};
  const required = read.ok ? read.value.required ?? [] : [];
  return {
    ...json,
    properties: {
      board: BOARD.json,
      ...properties,
      ...(command.kind === "edit" ? { note: NOTE.json, editSession: EDIT_SESSION.json } : {}),
    },
    required: ["board", ...required],
  };
}

/**
 * Whether a command is offered to an agent at all: app commands never (an agent never
 * switches the person's vault), view commands never (an agent never drives the person's
 * screen, ADR-0051), window commands where a window runner is given, render commands where a
 * render runner is given (ADR-0142), and vault commands where
 * a vault runner is given and the agent's scope is the whole vault, or for one that changes no
 * board and no tree entry (storing a picture, ADR-0117) any scope.
 */
export function offered(context: ToolContext, session: AgentSession, command: Command): boolean {
  if (command.kind === "app" || command.kind === "view") return false;
  if (!scopeRuns(session.scope, command.name)) return false;
  if (command.kind === "window") return context.window !== undefined;
  if (command.kind === "render") return context.render !== undefined;
  if (command.kind === "vault") {
    // Every session is an agent, whatever its key reaches: a person-only command is never offered.
    if (command.peopleOnly !== undefined) return false;
    return context.vault !== undefined &&
      (session.scope.boards === "all" || command.anyScope === true ||
        command.boardScoped === true);
  }
  return true;
}

/**
 * Whether calling the tool named `name` changes something: a command that writes, the batch,
 * or asking the person for more access. A retry of such a call is answered once (#269).
 */
export function changesSomething(context: ToolContext, name: unknown): boolean {
  if (name === GATEWAY_TOOLS.batch || name === GATEWAY_TOOLS.access) return true;
  if (name === THREAD_TOOLS.post) return true;
  if (name === GATEWAY_TOOLS.list) return false;
  return context.registry.fromTool(name)?.effect === "write";
}

/**
 * Whether a command is a write for an agent: an edit, or a command that brings people to the
 * agent's view (which reaches other people's screens, #184) or takes part in the board's dot
 * vote (which changes what everyone sees and writes the counts when it ends, #1010).
 */
export function writes(command: Command): boolean {
  return command.effect === "write" ||
    (command.kind === "selection" && (command.bringsPeople === true || command.votes === true));
}

/**
 * The tools a session may see: every command it may run, and the gateway's own.
 */
export function listTools(context: ToolContext, session: AgentSession): Tool[] {
  // Window commands only where a window runner is given; writes only for agents that may write.
  const commands = context.registry.list().filter((command) =>
    offered(context, session, command) &&
    (!writes(command) || !session.scope.readOnly)
  );
  const unavailable = unavailableKinds(context.registry);
  const tools: Tool[] = commands.map((command) => {
    const { description, input } = offeredWithout(command, unavailable);
    return {
      name: toolName(command.name),
      title: command.title,
      description,
      inputSchema: command.kind === "edit" || command.kind === "request" ||
          command.kind === "selection" || command.kind === "render"
        ? boardSchema(command, input)
        : input,
      ...(command.output === undefined ? {} : { outputSchema: command.output.json }),
      annotations: { readOnlyHint: command.effect === "read" },
    };
  });
  // Then the gateway's own: the list of boards, and the batch for agents that may write.
  tools.push({
    name: GATEWAY_TOOLS.list,
    title: "List boards",
    description: LIST_DESCRIPTION,
    inputSchema: object({}).json,
    annotations: { readOnlyHint: true },
  });
  const access = accessTool(context, session);
  if (access !== null) tools.push(access);
  if (context.threads !== undefined) tools.push(...threadTools());
  if (!session.scope.readOnly) {
    tools.push({
      name: GATEWAY_TOOLS.batch,
      title: "Run many edits",
      description: BATCH_DESCRIPTION,
      inputSchema: BATCH.json,
      annotations: { readOnlyHint: false },
    });
  }
  return tools;
}

/**
 * A result carrying `value` as both structured content and its JSON text.
 */
function structured(value: Readonly<Record<string, unknown>>, summary?: string): ToolResult {
  const json = JSON.stringify(value);
  if (json.length > MAX_RESULT_CHARACTERS) {
    return refused("too_large", "the result is too large; read fewer blocks at a time");
  }
  return { content: [{ type: "text", text: summary ?? json }], structuredContent: value };
}

/**
 * A tool result as MCP sends it: any pictures go ahead of the text in `content` (#660).
 */
export function mcpResult(result: ToolResult): Readonly<Record<string, unknown>> {
  const { images, documents, content, ...rest } = result;
  return { ...rest, content: [...images ?? [], ...documents ?? [], ...content] };
}

/**
 * A refusal, as a tool result the agent can read and act on.
 */
export function refused(
  code: RefusalCode,
  message: string,
  locks: readonly LockDetails[] = [],
  retryAfter: number | null = null,
): ToolResult {
  return {
    content: [{ type: "text", text: `Refused (${code}): ${message}` }],
    structuredContent: { code, message, locks, retryAfter },
    isError: true,
  };
}

/**
 * What a board command's tool makes of the board's read, when the command answers more than the
 * blocks read (a copy's fragment).
 */
type ReadAnswer = (
  reply: Extract<ServerMessage, { type: "blocks" }>,
) => RequestAnswer | Promise<RequestAnswer>;

/**
 * The tool result for a reply from the board.
 */
async function fromReply(reply: ServerMessage, answer?: ReadAnswer): Promise<ToolResult> {
  switch (reply.type) {
    case "done": {
      const created = reply.created ?? [];
      const value = {
        seq: reply.seq,
        ...(created.length === 0 ? {} : { created }),
        ...(reply.replaced === undefined ? {} : { replaced: reply.replaced }),
        ...(reply.skipped === undefined ? {} : { skipped: reply.skipped }),
      };
      return structured(
        value,
        reply.replaced === undefined
          ? doneSummary(reply.seq, created)
          : replacedSummary(reply.seq, reply.replaced, reply.skipped ?? []),
      );
    }
    case "blocks": {
      if (answer === undefined) {
        return structured({ seq: reply.seq, blocks: reply.blocks, connectors: reply.connectors });
      }
      const answered = await answer(reply);
      return answered.ok
        ? structured({ seq: reply.seq, ...answered.value }, answered.summary)
        : refused(answered.code, answered.message);
    }
    // A selection command answers the selection now and what it left out.
    case "selected":
      return structured(
        { selection: reply.selection, dropped: reply.dropped, note: reply.note },
        selectedSummary(reply.selection, reply.dropped, reply.note),
      );
    case "refused":
      return refused(reply.code, reply.message, reply.locks, reply.retryAfter);
    default:
      return refused("invalid", `the board answered with ${reply.type}`);
  }
}

/**
 * Checks the session may use `board`, and sends `message` to it, through `route` when given.
 */
async function sendToBoard(
  session: AgentSession,
  board: string,
  message: BoardMessage,
  answer?: ReadAnswer,
  route?: CallRoute,
): Promise<ToolResult> {
  if (!session.mayUse(board)) return refused("not_allowed", `you may not use board ${board}`);
  const routed = route === undefined ? message : route.board(board, message);
  if (isToolResult(routed)) return routed;
  let reply: ServerMessage;
  try {
    // The session sends it on a connection in the thread it works in when it goes out, so a
    // call under way while the person decides its thread never lands in it after (ADR-0173).
    reply = await session.request(board, { ...routed, board });
  } catch (error) {
    if (error instanceof ConnectionError) return refused(error.reason, error.message);
    // The host could not reach the board: not in the vault the agent works in, or gone.
    return refused("no_board", `board ${cutText(board, 64)} is not available to you`);
  }
  return fromReply(reply, answer);
}

/**
 * Splits a board tool's arguments into the board, the note, the edit session and the
 * command's own input.
 */
function splitArguments(
  command: Command,
  args: Readonly<Record<string, unknown>>,
): { board: string; note: string | null; group: string | null; input: unknown } {
  const { board, note, editSession, ...input } = args;
  const edit = command.kind === "edit";
  // A note or a session on a tool that takes none is an unexpected field, like any other.
  const extra = {
    ...(note === undefined ? {} : { note }),
    ...(editSession === undefined ? {} : { editSession }),
  };
  return {
    board: BOARD.read(board, "board"),
    note: edit && note !== undefined ? NOTE.read(note, "note") : null,
    group: edit && editSession !== undefined ? EDIT_SESSION.read(editSession, "editSession") : null,
    input: edit ? input : { ...input, ...extra },
  };
}

/**
 * A run message for an agent's edit commands, in an edit session when one is named.
 */
function runMessage(
  commands: readonly { readonly command: string; readonly input: unknown }[],
  note: string | null,
  group: string | null,
): Readonly<Record<string, unknown>> & { readonly type: string } {
  const message = { type: "run", commands, note };
  return group === null ? message : { ...message, group };
}

/**
 * Whether a value is a refusal already made into a tool result.
 */
function isToolResult(value: unknown): value is ToolResult {
  return ownField(value, "isError") === true;
}

/**
 * A tool call's arguments: a plain object whose field names depend on the tool.
 */
const ARGUMENTS = dictionary(unknownValue(), { max: 1_000 });

/**
 * Reads a tool call's arguments, or throws an InputError: a list, a value made from another
 * prototype or one with a field named `__proto__` is refused here, before any field is read.
 */
export function readArguments(args: unknown): Readonly<Record<string, unknown>> {
  const read = check(ARGUMENTS, args, "arguments");
  if (!read.ok) throw new InputError(read.problem.path, read.problem.message);
  return read.value;
}

/**
 * What a command that finds words (`RequestCommand.search`) gets from the search index before its
 * read: the ids found on `board`, none for a command that asks nothing, or a refusal when the
 * agent may not use the board or the host holds no index for it.
 */
async function foundOn(
  context: ToolContext,
  session: AgentSession,
  command: RequestCommand,
  board: string,
  input: unknown,
): Promise<FoundHits | ToolResult> {
  if (command.search === undefined) return NO_HITS;
  if (!session.mayUse(board)) return refused("not_allowed", `you may not use board ${board}`);
  const { query, kinds } = command.search(input);
  // Nothing typed finds nothing, and the index is not asked.
  if (query === "") return NO_HITS;
  // An index that refuses is answered with the refusal below; anything else is logged too.
  const found = await context.find?.(board, query, kinds, scopeVault(session.scope))
    .catch((error): null => loggedFallback(error, null, "agent"));
  if (found === null || found === undefined) {
    return refused("no_board", "this board is not searchable now: its words are not read yet");
  }
  return found;
}

/**
 * The answer of a search that found nothing.
 */
const NO_HITS: FoundHits = Object.freeze({ ids: Object.freeze([]), total: 0 });

/**
 * The refusal for a vault command on one board (ADR-0244) that names a board outside the agent's
 * scope, or null when the board is one it may use or the command is not on one board.
 */
function outsideScope(session: AgentSession, command: Command, input: unknown): ToolResult | null {
  if (command.kind !== "vault" || command.boardScoped !== true) return null;
  if (session.scope.boards === "all") return null;
  const board = typeof input === "object" && input !== null ? Reflect.get(input, "board") : null;
  if (typeof board === "string" && session.mayUse(board)) return null;
  return refused("not_allowed", `you may not use board ${cutText(String(board), 26)}`);
}

/**
 * Runs `vault_search` (#1482): the boards narrowed to the agent's scope, the core's search in the
 * vault the scope names, and each hit's snippet read from its board (vaultSearchTool.ts).
 */
async function runVaultSearch(
  context: ToolContext,
  runner: VaultRunner,
  session: AgentSession,
  args: unknown,
): Promise<ToolResult> {
  const vault = scopeVault(session.scope);
  const outcome = await searchForAgent(session, {
    boards: async () => (await context.boards.list(vault)).map((board) => board.id),
    search: (input) => runner("vault.search", input, vault, session.agent),
  }, VAULT_SEARCH_INPUT.read(args, "arguments"));
  return outcome.ok ? structured(outcome.value) : refused(outcome.code, outcome.message);
}

/**
 * Runs a vault command for an agent in the core, in the vault its scope names: a search with the
 * boards narrowed and the snippets added (`vault_search`), any other command as the core answers
 * it, with a board outside the agent's scope refused for a command on one board.
 */
async function callVaultCommand(
  context: ToolContext,
  runner: VaultRunner,
  session: AgentSession,
  command: VaultCommand,
  args: Readonly<Record<string, unknown>>,
): Promise<ToolResult> {
  const input = command.input.read(args, "arguments");
  if (command.searches === true) return await runVaultSearch(context, runner, session, input);
  if (command.readsContent === true) {
    const vault = scopeVault(session.scope);
    const ask = (name: string, asked: unknown) => runner(name, asked, vault, session.agent);
    const read = await readContentForAgent(session, ask, command, input);
    return read.ok ? structured(read.value, read.text) : refused(read.code, read.message);
  }
  const outside = outsideScope(session, command, input);
  if (outside !== null) return outside;
  if (session.ended) return refused("not_allowed", "this session has ended");
  // A vault write (a file stored, a board made) spends from the write budget by its input's size,
  // held while it runs, so calls made together are checked together, and charged once it is done
  // (#1755).
  const budget = writes(command) ? session.writeBudget : null;
  const size = budget === null ? 0 : JSON.stringify(input ?? null).length;
  const call = () =>
    withRunnerScope(
      session,
      (scope) => runner(command.name, input, scopeVault(session.scope), session.agent, scope),
    )
      .catch((error: unknown) =>
        refused("invalid", error instanceof Error ? error.message : "refused")
      );
  // A command the core refused answers as a value ({ ok: false, code, message }); it is a refusal
  // to the agent, with its code, and it spends nothing, as a thrown error does not.
  const landed = (answer: unknown) =>
    writeRefusal(answer) === null && !(isToolResult(answer) && answer.isError === true);
  const spent = budget === null
    ? { answer: await call() }
    : await budget.guarded(session.writeSpender, size, call, landed);
  if ("refusal" in spent) {
    return refused("budget_exceeded", spent.refusal.message, [], spent.refusal.retryAfter ?? null);
  }
  const made = spent.answer;
  const refusal = writeRefusal(made);
  if (refusal !== null) return refused(refusal.code, refusal.message);
  return isToolResult(made) ? made : structured({ value: made ?? null }, "Done.");
}

/**
 * Runs a read for an agent on `board`, with what its answer needs: the vault's boards for a read
 * that names them, and the search index's hits for one that finds words.
 */
async function callRequest(
  context: ToolContext,
  session: AgentSession,
  command: RequestCommand,
  board: string,
  read: unknown,
  route: CallRoute | undefined,
): Promise<ToolResult> {
  const { answer } = command;
  const on = (id: string) => context.registry.featureIsOn(id);
  // A read that answers more than blocks asks for the vault's boards; links out of scope read hidden.
  const vault = answer === undefined ? NO_VAULT_BOARDS : scopedVaultBoards(
    await vaultBoardsFor(context.boards, scopeVault(session.scope)),
    (id) => session.mayUse(id),
  );
  const found = await foundOn(context, session, command, board, read);
  if (isToolResult(found)) return found;
  return await sendToBoard(
    session,
    board,
    command.request(read),
    answer === undefined ? undefined : async (reply) => {
      const worked = await workedNotes(context.solve, command, board, read, reply);
      return answer(read, reply, vault, found, on, worked);
    },
    route,
  );
}

/**
 * The refusal a call gets before anything is asked: a person-only command is refused with its
 * reason whatever the key reaches (#4026), and a write by a key that only reads. Null when neither.
 */
function refusedBeforeAsking(session: AgentSession, command: Command): ToolResult | null {
  if (command.kind === "vault" && command.peopleOnly !== undefined) {
    return refused("not_allowed", command.peopleOnly);
  }
  if (writes(command) && session.scope.readOnly) {
    return refused("not_allowed", "this agent may only read");
  }
  return null;
}

/**
 * Runs one registered command for an agent.
 */
async function callCommand(
  context: ToolContext,
  session: AgentSession,
  command: Command,
  args: Readonly<Record<string, unknown>>,
  route?: CallRoute,
): Promise<ToolResult> {
  const early = refusedBeforeAsking(session, command);
  if (early !== null) return early;
  if (!offered(context, session, command)) {
    return refused("not_allowed", "this agent may not run " + command.name);
  }
  const outside = route?.command(command) ?? null;
  if (outside !== null) return outside;
  // A vault command runs in the core; a refusal there comes back as a refusal here.
  if (command.kind === "vault" && context.vault !== undefined) {
    return await callVaultCommand(context, context.vault, session, command, args);
  }
  if (command.kind === "window") {
    if (context.window === undefined) return refused("not_allowed", "no window to act on");
    const report = await context.window(command.name, command.input.read(args, "arguments"));
    return structured({ report: report ?? null }, "Done.");
  }
  const { board, note, group, input } = splitArguments(command, args);
  // An edit that would make a block of a kind whose plugin is off is refused (ADR-0357).
  const hidden = context.registry.refusal(command.name, input);
  if (hidden !== null) return refused("not_allowed", hidden);
  const read = command.input.read(input, "arguments");
  if (command.kind === "render") {
    return await renderOnWindow(context, session, command, board, read);
  }
  if (command.kind === "selection") {
    return await sendToBoard(
      session,
      board,
      {
        type: "select",
        command: command.name,
        input: read,
      },
      undefined,
      route,
    );
  }
  if (command.kind === "request") {
    return await callRequest(context, session, command, board, read, route);
  }
  const refusal = session.mayUse(board)
    ? await refusedBoardNamed(context, session, command, read)
    : null;
  if (refusal !== null) return refusal;
  const content = await routeToContent(context.vault, session, command, board, read);
  if (content.kind === "refused") {
    return refused(content.code, content.message, [], content.retryAfter ?? null);
  }
  if (content.kind === "done") return structured({ edits: content.edits }, "Done.");
  return await sendToBoard(
    session,
    board,
    runMessage([{ command: command.name, input: read }], note, group),
    undefined,
    route,
  );
}

/**
 * Answers a render command (ADR-0142): the picture the window showing `board` paints, as MCP image
 * content with its size, or the refusal it answers. A board the agent may not use is refused
 * `not_allowed`, and one its vault does not hold `no_board`, before any window is asked.
 */
async function renderOnWindow(
  context: ToolContext,
  session: AgentSession,
  command: Command,
  board: string,
  input: unknown,
): Promise<ToolResult> {
  if (context.render === undefined) return refused("not_allowed", "no window to paint on");
  if (!session.mayUse(board)) return refused("not_allowed", `you may not use board ${board}`);
  const vault = scopeVault(session.scope);
  if ((await vaultBoardsFor(context.boards, vault)).board(board)?.deleted !== false) {
    return refused("no_board", `the vault you work in holds no board ${board}`);
  }
  const outcome = await context.render(
    command.name,
    board,
    input,
    vault,
    session.scope.boards === "all" ? undefined : session.scope.boards,
  );
  if (!outcome.ok) return refused(outcome.code, outcome.message);
  return renderContent(board, outcome);
}

/**
 * Runs `board_batch`: many edit commands as one change. A board an entry names that the agent's
 * vault does not hold refuses the whole batch with `no_board`, as the command alone would be; an
 * entry whose input does not read is left for the board to refuse, naming the entry.
 */
async function runBatch(
  context: ToolContext,
  session: AgentSession,
  args: unknown,
): Promise<ToolResult> {
  if (session.scope.readOnly) return refused("not_allowed", "this agent may only read");
  const batch = BATCH.read(args, "arguments");
  // A command of a plugin that is off is no command here, and no entry may name a hidden kind
  // (ADR-0357): the board's own registry knows every command, so this is where it is refused.
  const hidden = batchRefusal(context.registry, session.scope, batch.commands);
  if (hidden !== null) return refused(hidden.code, hidden.message);
  if (session.mayUse(batch.board)) {
    for (const entry of batch.commands) {
      const command = context.registry.edit(entry.command);
      if (command?.boardsNamed === undefined) continue;
      const read = check(command.input, entry.input);
      if (!read.ok) continue;
      const refusal = await refusedBoardNamed(context, session, command, read.value);
      if (refusal !== null) return refusal;
    }
  }
  return await sendToBoard(
    session,
    batch.board,
    runMessage(batch.commands, batch.note ?? null, batch.editSession ?? null),
  );
}

/**
 * Asks the person for more access. Allowed, the session's scope becomes what they chose and
 * its client is told its tools changed; refused, nothing changes.
 */
async function askForAccess(
  context: ToolContext,
  session: AgentSession,
  reason: string | null,
): Promise<ToolResult> {
  if (reachesEverything(session.scope)) {
    return refused("not_allowed", "you can already reach and change every board");
  }
  const scope = await context.requestAccess?.({ name: session.name, scope: session.scope }, reason);
  if (scope === null || scope === undefined) {
    return refused("not_allowed", "the person did not allow more access");
  }
  // More access stays inside the vault the agent was let into; it never moves it to another.
  const vault = scopeVault(session.scope);
  if (vault !== null && scopeVault(scope) !== vault) {
    return refused("not_allowed", "more access is given only in the vault you work in");
  }
  session.widen(scope);
  context.toolsChanged?.(session);
  return structured({ readOnly: scope.readOnly, boards: scope.boards });
}

/**
 * Runs one registered command for an agent by its name, through `route` (ADR-0413): a Code Mode
 * binding call. A command that does not exist and one the agent is not offered get the same
 * refusal, so a script learns nothing of what it may not call. Every refusal is a tool result.
 */
export async function callRouted(
  context: ToolContext,
  session: AgentSession,
  name: string,
  input: unknown,
  route: CallRoute,
): Promise<ToolResult> {
  const command = context.registry.get(name);
  // A write is not offered to a key that only reads, so it is as missing as a name that does not
  // exist: the refusal tells a read-only key nothing of the commands it may not call (L3).
  if (command === undefined || !mayCall(context, session, command)) {
    const held = command === undefined ? context.registry.held(name) : null;
    return refused("missing", held ?? `no command named ${safeName(name)} is offered to you`);
  }
  try {
    return await callCommand(context, session, command, readArguments(input), route);
  } catch (error) {
    if (error instanceof InputError) return refused(inputRefusalCode(error.path), error.message);
    throw error;
  }
}

/**
 * Whether a script of `session` may call `command` now: it is offered, and it is not a write for a
 * key that only reads, which is offered no write (the same filter its API is built with).
 */
export function mayCall(context: ToolContext, session: AgentSession, command: Command): boolean {
  return offered(context, session, command) && (!writes(command) || !session.scope.readOnly);
}

/**
 * Whether `command` is offered to `session` now, read from its scope as it is (ADR-0413 checks
 * it again when a run commits).
 */
export function isOffered(context: ToolContext, session: AgentSession, command: Command): boolean {
  return offered(context, session, command);
}

/**
 * Runs a tool call. Answers undefined for a tool that does not exist, which the gateway
 * answers as a protocol error; everything else, refusals included, is a tool result.
 */
export async function callTool(
  context: ToolContext,
  session: AgentSession,
  name: unknown,
  args: unknown,
): Promise<ToolResult | undefined> {
  try {
    // The gateway's own tools first, then a registered command by its tool name.
    if (name === GATEWAY_TOOLS.list) {
      const vault = scopeVault(session.scope);
      const boards = await context.boards.list(vault);
      const projects = await context.boards.projects?.(vault) ?? [];
      return structured({
        boards: boards.filter((board) => session.mayUse(board.id)),
        projects: projectsFor(session.scope.boards, projects),
      });
    }
    if (name === GATEWAY_TOOLS.batch) return await runBatch(context, session, args);
    if (name === GATEWAY_TOOLS.access && context.requestAccess !== undefined) {
      return await askForAccess(context, session, ACCESS.read(args, "arguments").reason ?? null);
    }
    const threads = context.threads === undefined
      ? undefined
      : await callThreadTool(context.threads, session, name, args);
    if (threads !== undefined) return structured(threads);
    const command = context.registry.fromTool(name);
    if (command === undefined) return undefined;
    return await callCommand(context, session, command, readArguments(args));
  } catch (error) {
    if (error instanceof InputError) return refused(inputRefusalCode(error.path), error.message);
    if (error instanceof ThreadToolRefusal) return refused("not_allowed", error.message);
    // The core refused a thread tool (a thread the vault cannot hold, a full thread).
    if (isThreadToolName(name)) {
      return refused("invalid", error instanceof Error ? error.message : "refused");
    }
    throw error;
  }
}
