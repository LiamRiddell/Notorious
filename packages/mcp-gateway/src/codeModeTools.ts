/**
 * @module
 * Code Mode's tool set (ADR-0413, docs/architecture/mcp.md): what a session whose key is in Code
 * Mode is offered instead of one tool per command. `notorious_run` runs one TypeScript script
 * against a typed API of the commands the key may call, in a fresh isolate, as one change on one
 * board; `notorious_api_search` and `notorious_api_describe` find and show the parts of that API
 * a script needs; and `access_request` is offered as it is in tools mode. The
 * `notorious://api/index`, `notorious://api/declarations` and `notorious://api/commands/{name}`
 * resources sit beside the board resources.
 *
 * The API is built from the commands the session is offered, read from its scope and the plugins
 * that are on when it is asked for, so a narrower scope or a plugin turned off takes commands out
 * of it. Sessions offered the same commands share one API, kept as the same bytes, so a provider's
 * prompt cache keeps the preamble.
 */
import { withReadOnlyHint } from "./readOnlyTypeHint.ts";
import {
  boolean,
  type Command,
  InputError,
  inputRefusalCode,
  list,
  number,
  object,
  offeredAsCommand,
  optional,
  text,
  unavailableKinds,
} from "@notorious/commands";
import {
  agentCommands,
  ApiCatalog,
  declarationsFor,
  IsolateLoader,
  type LoaderOptions,
  MAX_QUERY,
  MAX_RESULTS,
  MAX_SCRIPT_CHARACTERS,
  runInTransaction,
  type RunStopped,
  safeName,
  type SessionEndReason,
  type TransactedRun,
} from "@notorious/mcp-code-mode";
import { RECIPE_ID } from "@notorious/protocol/recipe";
import { ownField } from "@notorious/validation";
import { accessTool } from "./accessTool.ts";
import { callCodeModeDirectTool, codeModeDirectTools } from "./codeModeDirectTools.ts";
import { resolveScript } from "./recipeScript.ts";
import { forModel } from "./modelErrors.ts";
import type { RequestId } from "./jsonRpc.ts";
import { startCancelable } from "./runCancel.ts";
import { runKeysOf } from "./runKeys.ts";
import { GatewayRunTransaction } from "./runTransaction.ts";
import { RunActivityFeed, type RunHandle } from "./runActivity.ts";
import type { AgentSession } from "./session.ts";
import { endedWithRun, scopeText, sessionWords } from "./runSession.ts";
import {
  callTool,
  GATEWAY_TOOLS,
  mayCall,
  refused,
  type Tool,
  type ToolContext,
  type ToolResult,
} from "./tools.ts";

/**
 * Code Mode's own tools, by name.
 */
export const CODE_MODE_TOOLS = Object.freeze({
  run: "notorious_run",
  search: "notorious_api_search",
  describe: "notorious_api_describe",
});

/**
 * The start of every Code Mode resource's address.
 */
export const API_URI = "notorious://api";

/**
 * The most APIs kept at once, one for each set of commands sessions are offered.
 */
const MAX_KEPT_APIS = 16;

/**
 * The longest note a run's change may carry.
 */
export const MAX_RUN_NOTE = 200;

/**
 * The longest retry key a run may carry.
 */
export const MAX_RUN_KEY = 100;

/**
 * What `notorious_run` takes: the script, whether to preview it, the note its change carries and
 * the key that makes a retry safe.
 */
const RUN_INPUT = object({
  script: optional(text({
    min: 1,
    max: MAX_SCRIPT_CHARACTERS,
    description: "The TypeScript script: `notorious` is the API, `console.log` is its output, " +
      "and what it returns comes back as JSON; give this or `recipe`",
  })),
  recipe: optional(RECIPE_ID),
  preview: optional(boolean("Whether to answer what the run would change and apply nothing")),
  session: optional(
    boolean(
      "Whether to keep this script's top-level variables, functions and classes for your next " +
        "run in this conversation (pass it again to use them). A run that fails, a change of " +
        "scope, five idle minutes or thirty in all ends the session, and the answer says so",
    ),
  ),
  note: optional(text({ max: MAX_RUN_NOTE, description: "Why the change was made, kept with it" })),
  runKey: optional(
    text({
      min: 1,
      max: MAX_RUN_KEY,
      description: "A key of your own choosing for this run; send the call again with the same " +
        "key and script after a dropped connection and it is answered once, never applied twice",
    }),
  ),
});

/**
 * What a call of `notorious_run` carries once read.
 */
type RunInput = {
  readonly script: string;
  readonly recipe?: string;
  readonly preview?: boolean;
  readonly session?: boolean;
  readonly note?: string;
  readonly runKey?: string;
};

/**
 * Whether a `tools/call` with `params` is a run that applies its edits: Code Mode's `notorious_run`
 * without `preview`. Its retry by request id is answered once, as a command's is (#269).
 */
export function appliesRun(
  session: AgentSession,
  params: Readonly<Record<string, unknown>>,
): boolean {
  if (session.mcpMode !== "code" || params["name"] !== CODE_MODE_TOOLS.run) return false;
  const args = ownField(params, "arguments");
  return !(typeof args === "object" && args !== null && ownField(args, "preview") === true);
}

/**
 * What `notorious_api_search` takes.
 */
const SEARCH_INPUT = object({
  query: text({
    min: 1,
    max: MAX_QUERY,
    description: 'What you want to do, in words ("move blocks into a frame"), or a namespace ' +
      'such as "board.block.*"',
  }),
  limit: optional(number({ min: 1, max: MAX_RESULTS, whole: true })),
});

/**
 * What `notorious_api_describe` takes.
 */
const DESCRIBE_INPUT = object({
  names: list(text({ min: 1, max: 100 }), {
    min: 1,
    max: MAX_RESULTS,
    description: 'Commands such as "board.block.read", or types such as "Shape"',
  }),
});

/**
 * One session's view of the API: the catalog search and describe read, the declarations a script
 * is checked against, and the preamble.
 */
export interface SessionApi {
  readonly catalog: ApiCatalog;
  readonly declarations: string;
  readonly preamble: string;
  /**
   * The commands it holds, by name.
   */
  readonly commands: ReadonlyMap<string, Command>;
}

/**
 * The APIs made so far for each registry, by the commands they hold, oldest first. A registry's
 * APIs are dropped whenever its commands change (a plugin turned on, off or updated), so a plugin
 * updated with the same command names never keeps serving the old declarations (security review
 * L6), and two registries never share an API.
 */
const APIS_BY_REGISTRY: WeakMap<object, Map<string, SessionApi>> = new WeakMap();

/**
 * The APIs kept for `registry`, started on first use and cleared when its commands change.
 */
function keptFor(registry: ToolContext["registry"]): Map<string, SessionApi> {
  const found = APIS_BY_REGISTRY.get(registry);
  if (found !== undefined) return found;
  const made = new Map<string, SessionApi>();
  APIS_BY_REGISTRY.set(registry, made);
  registry.onChange(() => made.clear());
  return made;
}

/**
 * The commands `session` may call from a script: every command an agent may be offered that its
 * scope and the plugins allow, and none that writes for a key that only reads.
 */
function offeredCommands(context: ToolContext, session: AgentSession): Command[] {
  const unavailable = unavailableKinds(context.registry);
  return agentCommands(context.registry.list()).filter((command) =>
    mayCall(context, session, command)
  ).map((command) => offeredAsCommand(command, unavailable));
}

/**
 * The API of the commands `session` is offered now, made once for each set of commands.
 */
export function sessionApi(context: ToolContext, session: AgentSession): SessionApi {
  const commands = offeredCommands(context, session);
  // The kinds that are off are part of the key: a plugin turned off changes the add's words.
  const key = commands.map((command) => command.name).sort().join(",") +
    [...unavailableKinds(context.registry)].join(",");
  const kept = keptFor(context.registry);
  const found = kept.get(key);
  if (found !== undefined) return found;
  const catalog = new ApiCatalog(commands);
  const made: SessionApi = {
    catalog,
    declarations: declarationsFor(commands),
    preamble: catalog.preamble(),
    commands: new Map(commands.map((command) => [command.name, command])),
  };
  kept.set(key, made);
  // The oldest API goes once more are kept than the gateway's sessions can use.
  for (const old of kept.keys()) {
    if (kept.size <= MAX_KEPT_APIS) break;
    kept.delete(old);
  }
  return made;
}

/**
 * The isolate loader scripts run in, made at the first run so an app no key in Code Mode uses
 * starts no isolate. Gateways share one (APP_CODE_MODE), so the app's limits on runs hold across
 * every gateway (security review H4): each gateway takes it with `use` and gives it back with
 * `release`, and the loader is closed when the last gives it back.
 */
export class CodeModeRunner {
  #loader: IsolateLoader | null = null;
  readonly #make: (options: LoaderOptions) => IsolateLoader;
  readonly #listeners = new Set<(stopped: RunStopped) => void>();
  #users = 0;
  /**
   * What the runs of this runner are doing now, for the core to show (#3559).
   */
  readonly activity: RunActivityFeed = new RunActivityFeed();

  /**
   * A runner making its loader with `make`, a loader with its ready isolates unless given. `make`
   * is handed the options that tell this runner's listeners when Code Mode stops a script.
   */
  constructor(
    make: (options: LoaderOptions) => IsolateLoader = (options) => new IsolateLoader(options),
  ) {
    this.#make = make;
  }

  /**
   * The loader, made now when there is none yet.
   */
  loader(): IsolateLoader {
    this.#loader ??= this.#make({ onStopped: (stopped) => this.#told(stopped) });
    return this.#loader;
  }

  /**
   * Listens for runs Code Mode stopped itself, at their wall time or because their process ended
   * (ADR-0490): the core records them in the crash log, which is how the person is told. Answers
   * how to stop listening.
   */
  onStopped(listener: (stopped: RunStopped) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  #told(stopped: RunStopped): void {
    for (const listener of this.#listeners) listener(stopped);
  }

  /**
   * The runner, counted as used by one more gateway.
   */
  use(): this {
    this.#users += 1;
    return this;
  }

  /**
   * One gateway done with the runner; the last one closes its loader.
   */
  async release(): Promise<void> {
    this.#users = Math.max(0, this.#users - 1);
    if (this.#users === 0) await this.close();
  }

  /**
   * Ends the script sessions of a conversation or a key (ADR-0413 decision 16), when a loader was
   * made: a session ends, a key is revoked or its mode changes. Answers how many ended.
   */
  endSessions(
    match: { readonly key?: string; readonly session?: string },
    reason: SessionEndReason,
  ): number {
    return this.#loader?.endSessions(match, reason) ?? 0;
  }

  /**
   * Ends the loader's isolates and its checker, when it was made.
   */
  async close(): Promise<void> {
    const loader = this.#loader;
    this.#loader = null;
    this.activity.close();
    await loader?.close();
  }
}

/**
 * The app's one runner, which every gateway uses unless it is given its own.
 */
export const APP_CODE_MODE: CodeModeRunner = new CodeModeRunner();

/**
 * The sessions with a run under way: a session runs one script at a time (ADR-0413 decision 18).
 */
const RUNNING: WeakSet<AgentSession> = new WeakSet();

/**
 * The tools a session in Code Mode is offered.
 */
export function codeModeTools(context: ToolContext, session: AgentSession): Tool[] {
  const writer = !session.scope.readOnly;
  // The run tool carries the preamble, so a client that skips the instructions still reads it.
  const tools: Tool[] = [
    {
      name: CODE_MODE_TOOLS.run,
      title: "Run a script",
      description: sessionApi(context, session).preamble,
      inputSchema: RUN_INPUT.json,
      annotations: { readOnlyHint: !writer },
    },
    {
      name: CODE_MODE_TOOLS.search,
      title: "Search the API",
      description: "Finds the commands a script can call for what you want to do, best first, " +
        'one line each; "board.block.*" lists one namespace.',
      inputSchema: SEARCH_INPUT.json,
      annotations: { readOnlyHint: true },
    },
    {
      name: CODE_MODE_TOOLS.describe,
      title: "Describe commands",
      description: "Shows the declarations of the commands and types named, with how a script " +
        "calls each one and an example. A script runs in a small sandbox with no import, fetch, " +
        "timer or file, and a trimmed standard library: Object.hasOwn is there; " +
        "Object.groupBy, Object.getOwnPropertyDescriptors and toLocaleString are not.",
      inputSchema: DESCRIBE_INPUT.json,
      annotations: { readOnlyHint: true },
    },
  ];
  // Asking for more is offered as it is in tools mode: only where the person can be asked.
  const access = accessTool(context, session);
  if (access !== null) tools.push(access);
  // What a run cannot do, a vault write or a whole export, is a direct tool beside these (ADR-0515).
  tools.push(...codeModeDirectTools(context, session));
  return tools;
}

/**
 * A result carrying `value` as structured content and `text` for a reader.
 */
function answered(
  value: Readonly<Record<string, unknown>>,
  text: string,
  isError = false,
): ToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent: value,
    ...(isError ? { isError: true } : {}),
  };
}

/**
 * Where a run's output goes as it is written (#1775): one call a line, which the gateway turns
 * into an MCP progress notification when the client asked for progress.
 */
export type ProgressSink = (line: string) => void;

/**
 * Runs a Code Mode tool. Answers undefined for a tool Code Mode does not offer.
 */
export async function callCodeModeTool(
  context: ToolContext,
  runner: CodeModeRunner,
  session: AgentSession,
  name: unknown,
  args: unknown,
  requestId: RequestId | null = null,
  progress: ProgressSink | null = null,
): Promise<ToolResult | undefined> {
  try {
    // Each tool's arguments are read through its schema; a refusal of them names the field.
    switch (name) {
      case CODE_MODE_TOOLS.run: {
        // A run names a script or a saved recipe, whose script runs under this session's scope.
        const named = await resolveScript(context, session, RUN_INPUT.read(args, "arguments"));
        if (!named.ok) return named.result;
        return await runScript(context, runner, session, named.input, requestId, progress);
      }
      case CODE_MODE_TOOLS.search: {
        const { query, limit } = SEARCH_INPUT.read(args, "arguments");
        const hits = sessionApi(context, session).catalog.search(query, limit);
        const lines = hits.map((hit) => `${hit.call}  ${hit.summary} (${hit.effect})`);
        return answered({ hits }, lines.length === 0 ? "No command matches." : lines.join("\n"));
      }
      case CODE_MODE_TOOLS.describe: {
        const { names } = DESCRIBE_INPUT.read(args, "arguments");
        const declarations = sessionApi(context, session).catalog.describe(names);
        return answered({ declarations }, declarations);
      }
      // Asking for more runs as it does in tools mode.
      case GATEWAY_TOOLS.access:
        return await callTool(context, session, name, args);
      // What a run cannot do, as the same tool in tools mode (ADR-0515).
      default:
        return await callCodeModeDirectTool(context, session, name, args);
    }
  } catch (error) {
    if (error instanceof InputError) return refused(inputRefusalCode(error.path), error.message);
    throw error;
  }
}

/**
 * Runs one script for `session` in a fresh isolate, its edits one change on one board.
 */
async function runScript(
  context: ToolContext,
  runner: CodeModeRunner,
  session: AgentSession,
  input: RunInput,
  requestId: RequestId | null,
  progress: ProgressSink | null,
): Promise<ToolResult> {
  // A key sent again answers from memory, even while the first run goes on; a preview applies
  // nothing, so its key is not kept.
  if (input.runKey !== undefined && input.preview !== true) {
    const content = JSON.stringify([input.script, input.note ?? null]);
    return await runKeysOf(session).answer(
      input.runKey,
      content,
      () => runHeld(context, runner, session, input, requestId, progress),
    );
  }
  return await runHeld(context, runner, session, input, requestId, progress);
}

/**
 * One run, once the session holds its one run.
 */
async function runHeld(
  context: ToolContext,
  runner: CodeModeRunner,
  session: AgentSession,
  input: RunInput,
  requestId: RequestId | null,
  progress: ProgressSink | null,
): Promise<ToolResult> {
  // MCP over HTTP does not keep a session's requests in order, so the one run is held here.
  if (RUNNING.has(session)) {
    return refused("conflict", "a script of this session is running already; wait for it to end");
  }
  // A preview applies nothing, so what its variables hold would never match the board.
  if (input.session === true && input.preview === true) {
    return refused(
      "invalid",
      "a preview applies nothing, so it keeps no session; run it again " +
        "without preview to keep one",
    );
  }
  RUNNING.add(session);
  // The run ends when the session does, the key is revoked or changed, or the client cancels it.
  const cancelable = startCancelable(session, requestId);
  // The run is in the feed for the person to see; a cancel or a throw takes it out again (#3559).
  const activity = runner.activity.start(session.agent ?? "An agent", session.scope.vault ?? null);
  try {
    const answer = await runOne(
      context,
      runner,
      session,
      input,
      cancelable.signal,
      activity,
      progress,
    );
    if (cancelable.signal.aborted) activity.drop();
    return answer;
  } catch (error) {
    activity.drop();
    throw error;
  } finally {
    cancelable.finish();
    RUNNING.delete(session);
  }
}

/**
 * The run itself, once the session holds its one run.
 */
async function runOne(
  context: ToolContext,
  runner: CodeModeRunner,
  session: AgentSession,
  input: RunInput,
  signal: AbortSignal,
  activity: RunHandle,
  progress: ProgressSink | null,
): Promise<ToolResult> {
  const api = sessionApi(context, session);
  const names = [...api.commands.keys()];
  // Every refusal the script reads is written for a model, naming only what the key may call.
  const transaction = new GatewayRunTransaction(
    context,
    session,
    (name, command, answer) => forModel(answer, name, command, names),
  );
  const key = session.agent ?? `session:${session.id}`;
  const run = await runInTransaction(runner.loader(), input.script, transaction, {
    declarations: api.declarations,
    signal,
    onOutput: (line: string) => {
      activity.line(line);
      progress?.(line);
    },
    key,
    // The conversation's name for its session, and what the key may do now: a changed scope ends it.
    ...(input.session === true ? { session: session.id, scope: scopeText(session.scope) } : {}),
    ...(input.preview === true ? { preview: true } : {}),
    note: input.note ?? null,
  });
  const ended = withReadOnlyHint(
    endedWithRun(run, runner, key, session.id),
    session.scope.readOnly,
  );
  activity.end(
    ended.ok ? (ended.difference === undefined ? "done" : "preview") : "failed",
    ended.difference,
  );
  return runAnswer(ended);
}

/**
 * What a run left out of its answer, a line for each: how much of its output, and why its return
 * value is not there. The structured answer counts both, but an agent often reads the text alone, and
 * output cut without a word reads as all there was.
 */
function leftOut({ output, omitted, returnNote }: TransactedRun["result"]): string[] {
  const cut = `Output cut: it logged ${output.length + omitted} characters and ${output.length} ` +
    "came back. Log less, or the rest in another run.";
  return [
    ...(omitted > 0 ? [cut] : []),
    ...(returnNote === undefined ? [] : [`No return value came back: ${returnNote}.`]),
  ];
}

/**
 * What a run answers: its output, its return value, the change it made or would make, or why it
 * applied nothing.
 */
export function runAnswer(run: TransactedRun): ToolResult {
  const { result } = run;
  // The structured answer holds everything; the text says the one thing that matters first.
  const value = {
    ok: run.ok,
    output: result.output,
    omitted: result.omitted,
    calls: result.calls,
    ...(result.returned === undefined ? {} : { returned: result.returned }),
    ...(result.returnNote === undefined ? {} : { returnNote: result.returnNote }),
    ...(result.session === undefined ? {} : { session: result.session }),
    change: run.change,
    ...(run.difference === undefined ? {} : { difference: run.difference }),
    ...(result.error === undefined ? {} : { error: result.error }),
    ...(run.refused === undefined ? {} : { refused: run.refused }),
  };
  // The script's own output first, then what was left out of it, then how the run ended.
  const lines = result.output.length > 0 ? [result.output] : [];
  lines.push(...leftOut(result));
  if (result.error !== undefined) {
    const line = result.error.line === undefined ? "" : ` (line ${result.error.line})`;
    lines.push(`Error ${result.error.code}${line}: ${result.error.message}`);
  } else if (run.refused !== undefined) {
    lines.push(`Refused (${run.refused.code}): ${run.refused.message}`);
  } else if (run.difference !== undefined) {
    const { added, changed, removed } = run.difference;
    lines.push(
      `Preview, nothing applied: ${added.length} added, ${changed.length} changed, ` +
        `${removed.length} removed.`,
    );
  } else {
    lines.push(run.change === null ? "Done. Nothing changed." : `Done. Change ${run.change.seq}.`);
  }
  if (result.session !== undefined) {
    const words = sessionWords(result.session);
    if (words.length > 0) lines.push(words);
  }
  return answered(value, lines.join("\n"), !run.ok);
}

/**
 * The Code Mode resources a session in Code Mode is offered.
 */
export function apiResources(): readonly {
  readonly uri: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly mimeType: "application/json" | "text/plain";
}[] {
  return [
    {
      uri: `${API_URI}/index`,
      name: "api index",
      title: "The API's namespaces",
      description: "The namespaces of the commands a script can call, with how many each holds.",
      mimeType: "application/json",
    },
    {
      uri: `${API_URI}/declarations`,
      name: "api declarations",
      title: "The API's declarations",
      description: "The whole TypeScript declaration file a script is checked against.",
      mimeType: "text/plain",
    },
  ];
}

/**
 * Reads a Code Mode resource for `session`: the index, the declarations, or one command's
 * declaration (`notorious://api/commands/{name}`). Null for an address that is none of them.
 */
export function readApiResource(
  context: ToolContext,
  session: AgentSession,
  uri: string,
): { readonly mimeType: "application/json" | "text/plain"; readonly text: string } | null {
  const api = sessionApi(context, session);
  if (uri === `${API_URI}/index`) {
    const index = { size: api.catalog.size, namespaces: api.catalog.namespaces() };
    return { mimeType: "application/json", text: JSON.stringify(index) };
  }
  if (uri === `${API_URI}/declarations`) return { mimeType: "text/plain", text: api.declarations };
  const prefix = `${API_URI}/commands/`;
  if (!uri.startsWith(prefix)) return null;
  // A name outside the key reads as one that does not exist, never as refused.
  const name = safeName(uri.slice(prefix.length));
  return { mimeType: "text/plain", text: api.catalog.describe([name]) };
}
