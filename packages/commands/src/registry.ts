/**
 * @module
 *
 * The command registry (docs/architecture/mcp.md): every action in Notorious, by a namespaced
 * name such as `board.block.move`, with a typed input schema. The registry is the one list
 * both front ends are generated from: the app's buttons, shortcuts and palette, and the MCP
 * gateway's tools. A command that is not registered cannot be run, so nothing exists for
 * people and not for agents.
 *
 * A command is one of seven kinds, which decides who runs it:
 *
 * - An edit plans the board edits it makes, against the board as it stands. The board actor
 *   runs it, works out the edits that undo it, and keeps them for the writer's undo.
 * - A request becomes one collaboration protocol request to a board: a read, a lock, an undo.
 * - A vault command changes the vault's tree (projects and boards); the core runs it.
 * - An app command changes the app itself, such as which vault is open; the core runs it, and
 *   agents are not offered it, since an agent never switches the person's vault.
 * - A window command is run by the desktop shell.
 * - A view command is run by the window on its own screen: the tool, the view, the person's
 *   selection, a menu or a dialog opening (ADR-0051). It changes no board data itself, so the
 *   core never runs it, and agents are not offered it, since an agent never drives the
 *   person's screen.
 * - A selection command changes only the caller's own selection on a board (ADR-0101): the
 *   window runs it for the person, and the board actor for an agent, whose selection goes out
 *   as its presence. It changes no board data.
 *
 * A command may declare the keys that run it (keyBindings.ts). The app's shortcut dispatcher
 * is built from them, and registering two commands on one key in one scope is refused.
 *
 * ```mermaid
 * flowchart LR
 *   REG["Registry<br/>name, schema, kind"] --> UI["App: buttons, shortcuts, palette"]
 *   REG --> MCP["MCP gateway: one tool per command"]
 *   UI & MCP -->|"edit: run message"| ACTOR["Board actor"]
 *   UI & MCP -->|"request: read, lock, history"| ACTOR
 *   UI & MCP -->|"vault"| CORE["App core: the vault's tree"]
 *   UI -->|"app, window"| SHELL["App core and desktop shell"]
 *   UI -->|"view: keys, rail, menus"| SCREEN["The window's own screen"]
 *   UI -->|"selection: the person's"| SCREEN
 *   MCP -->|"selection: select message"| ACTOR
 *   ACTOR -->|"plan against the board"| EDITS["Edits, applied as one change"]
 *   EDITS --> UNDO["Undo edits kept per writer"]
 * ```
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import type { Block, Board, Connector, VaultBoards } from "@notorious/model";
import type { FlowEdge } from "@notorious/model/blocks";
import {
  type BlocksMessage,
  type BoardOperation,
  type BreakMessage,
  COMMAND_NAME_PATTERN,
  type EditMessage,
  type HistoryMessage,
  type LockMessage,
  type LockOwner,
  MAX_COMMAND_NAME,
  type ReadMessage,
  type RefusalCode,
  type SkippedItem,
  type UnlockMessage,
} from "@notorious/protocol";
import {
  checkedBindingInput,
  type KeyBinding,
  KeyBindingError,
  keyConflicts,
  type NamedBinding,
  parseChord,
} from "./keyBindings.ts";
import type { ContentCreateRoute, ContentPlanRoute } from "./contentRunCommands.ts";
import type { JsonSchema, Schema } from "./schema.ts";
import type { SelectionPlan, SelectionSource } from "./selectionPlans.ts";
import { checkCodeModeFields } from "./codeModeFields.ts";

/**
 * Whether a command only reads or also changes something; read-only agents run only reads.
 */
export type CommandEffect = "read" | "write";

/**
 * A command's description: everything except how it runs.
 */
export interface CommandBase<Input> {
  /**
   * The namespaced name, such as `board.block.move`: lowercase words joined by dots, with
   * underscores inside a part when it needs two words.
   */
  readonly name: string;
  /**
   * A short title for menus and the palette, such as "Move a block".
   */
  readonly title: string;
  /**
   * What the command does, for the palette's help and for an agent choosing a tool.
   */
  readonly description: string;
  readonly effect: CommandEffect;
  readonly input: Schema<Input>;
  /**
   * The keys that run the command, each with the input it runs with. Checked when the command
   * is registered: every chord must read, every input must match the schema, and no key may
   * mean two things in one scope.
   */
  readonly keys?: readonly KeyBinding[];
  /**
   * Words people use for the command that its name and title do not carry ("move into a frame"
   * for `board.frame.wrap`), for Code Mode's API search (ADR-0413). At most
   * `MAX_SEARCH_WORDS`, each a word of at most `MAX_SEARCH_WORD` characters.
   */
  readonly searchWords?: readonly string[];
  /**
   * The schema of what the command answers an agent (ADR-0413): the tool's structured content,
   * and the value a Code Mode script gets back. Given, the declarations type the answer with it
   * instead of `unknown` and the gateway gives it to the tool as `outputSchema`.
   */
  readonly output?: Schema<unknown>;
  /**
   * The input Code Mode's describe shows as the command's one usage example (ADR-0413). Checked
   * when the command is registered: the input must read through the command's schema. Without
   * it, an example is made from the schema.
   */
  readonly example?: Readonly<Record<string, unknown>>;
  /**
   * For a read whose whole answer can be more than a run hands back (`board.export.files`): what its
   * example takes of the answer before it logs it, as the script writes it after the call
   * (`.files.length`), so an agent that copies the example is not answered cut. Without it the
   * example logs the whole answer.
   */
  readonly exampleReads?: string;
}

/**
 * A command that edits a board.
 */
export interface EditCommand<Input = unknown> extends CommandBase<Input> {
  readonly kind: "edit";
  readonly effect: "write";
  /**
   * The edits for `input`, planned against `board` as it is before the run the command is
   * part of, on the board `at` names. Throws a CommandError when the command cannot run. The
   * board actor checks the edits against the board before applying them, and works out the
   * edits that undo them.
   */
  plan(input: Input, board: Board, at: PlanPlace): readonly BoardOperation[];
  /**
   * The vault's boards the input names by document id (a board link's target), which whoever
   * knows the vault checks it holds before the command reaches the board: a board it does not
   * hold is refused `no_board` (ADR-0072). Without it the command names none.
   */
  boardsNamed?(input: Input): readonly string[];
  /**
   * Set for a plugin command whose change, for a block that points at a content document, is made
   * in that document by one of its type's plans instead of on the board (#1668,
   * `contentRunCommands.ts`). A block that points at nothing keeps `plan`.
   */
  readonly contentPlan?: ContentPlanRoute;
  /**
   * Set for a command that makes a new content document and a block pointing at it when its input
   * asks (#1668): the core's run makes the document and swaps the command for the block's add and
   * its pointer, since only the core can make a document.
   */
  readonly contentCreate?: ContentCreateRoute<Input>;
}

/**
 * What a plan tells its writer besides its edits (#1252): how much a replace changed, and the
 * items it left alone. The command fills it in while it plans; whoever runs the command sends it
 * back with `done`.
 */
export interface PlanReport {
  /**
   * The times the words were replaced, the items they were replaced in, and how many items were
   * left alone in all; null until a replace has run.
   */
  replaced: { occurrences: number; items: number; skipped: number } | null;
  /**
   * The items left alone, at most MAX_SKIPPED_LISTED of them.
   */
  readonly skipped: SkippedItem[];
}

/**
 * A report with nothing in it yet.
 */
export function emptyReport(): PlanReport {
  return { replaced: null, skipped: [] };
}

/**
 * The board an edit's plan reads, as `EditCommand.plan` is handed it: the model's board, named here
 * so a plugin package that declares edits plans against it through the commands' interface
 * (ADR-0364) and never imports the model itself.
 */
export type PlanBoard = Board;

/**
 * The shape a new line takes on `board` when nothing taught it one (ADR-0504), read without the
 * model's main entry, which the page cannot load (ADR-0507), and named here so a plan in a plugin
 * package reads it from the commands.
 */
export { newLineShape } from "./newLineShape.ts";

/**
 * A connector as a plan reads it from `PlanBoard` (`connector`, `connectorsTouching`): the model's
 * connector, named here so a plugin package's plan that reads one (the connectors plugin's,
 * ADR-0393) never imports the model itself.
 */
export type PlanConnector = Connector;

/**
 * A block as a plan reads it from `PlanBoard` (`block`): the model's block, named here so a
 * plugin package's plan that copies one (the connectors plugin's mind map nodes, ADR-0394)
 * never imports the model itself.
 */
export type PlanBlock = Block;

/**
 * Where an edit is planned: the board's document id, or null where it is not known (a board
 * made in a test, or the story harness's). Where the board keeps locks that live only in memory
 * (another writer's hold on a block), `held` says who holds a block against the writer; and a
 * `report` collects what the command has to tell its writer.
 */
export interface PlanPlace {
  readonly board: string | null;
  /**
   * Who holds `block` (or a frame around it) against the writer planning, or undefined when
   * nobody does or the place keeps no such locks.
   */
  held?(block: string): LockOwner | undefined;
  /**
   * The connectors the commands before this one in the same run draw, which the board does not
   * hold yet (#4486). Undefined where a command is planned on its own.
   */
  readonly drawn?: readonly FlowEdge[];
  /**
   * Where a command that reports (a replace) writes what it changed and what it left alone.
   */
  readonly report?: PlanReport;
}

/**
 * A plan made where the board's id is not known.
 */
export const UNKNOWN_PLACE: PlanPlace = Object.freeze({ board: null });

/**
 * A request to a board, as a command builds it: a collaboration protocol message without the
 * request id and board id, which whoever sends it adds.
 */
export type BoardRequest =
  | Omit<ReadMessage, "id" | "board">
  | Omit<LockMessage, "id" | "board">
  | Omit<UnlockMessage, "id" | "board">
  | Omit<BreakMessage, "id" | "board">
  | Omit<EditMessage, "id" | "board">
  | Omit<HistoryMessage, "id" | "board">;

/**
 * A note worked out by Solve, as a command that reads results gets it: each line's result and
 * whether it is an error, and the note's Total when it has one.
 */
export interface WorkedNote {
  readonly lines: readonly {
    readonly line: number;
    readonly text: string;
    readonly error: boolean;
  }[];
  readonly total?: string | undefined;
}

/**
 * A command that becomes one request to a board.
 */
export interface RequestCommand<Input = unknown> extends CommandBase<Input> {
  readonly kind: "request";
  request(input: Input): BoardRequest;
  /**
   * What the command answers from the board's reply to its read, when that is more than the
   * blocks read: `board.blocks.copy` answers the fragment made from them, and `board.block.read`
   * each board link with its target resolved against `vault`, the boards of the vault the reader
   * works in. `features` says which features held back until a later release are on (ADR-0421),
   * so a read that lists choices (`board.shape.list`, #1895) lists only the ones offered; left
   * out, every held feature reads as held. Without it the reply is answered as it is.
   */
  answer?(
    input: Input,
    reply: BlocksMessage,
    vault: VaultBoards,
    found?: FoundHits,
    features?: FeatureCheck,
    worked?: ReadonlyMap<string, WorkedNote>,
  ): RequestAnswer;
  /**
   * For a command that reads notes' Solve results (`board.note.read`): the notes of the board's
   * reply to work out, each with its text. Whoever runs the command works them out through
   * Solve and hands the results, by note id, to `answer` as `worked`; with Solve off, or a note it
   * could not work out, `worked` holds nothing for it and the answer says the lines alone.
   */
  works?(
    input: Input,
    reply: BlocksMessage,
  ): readonly { readonly id: string; readonly text: string }[];
  /**
   * For a command that finds words on the board (`board.find`): what to ask the search index for.
   * Whoever runs the command asks it first, for the board named, and hands the ids it found to
   * `answer` with the board's read; a host with no index refuses the command. Without it the
   * command asks the index nothing.
   */
  search?(input: Input): { readonly query: string; readonly kinds: readonly string[] | null };
}

/**
 * The ids the search index found for a command that finds words (`RequestCommand.search`): the
 * best of them, and how many blocks matched in all.
 */
export interface FoundHits {
  readonly ids: readonly string[];
  readonly total: number;
  /**
   * How many boards of the vault the index has not read yet, so the matches may grow; left out
   * when none.
   */
  readonly reading?: number;
  /**
   * True when an encrypted vault's saved index is off because its key could not be used, so
   * the index is built again at each start (#1485); left out when it is not.
   */
  readonly savedIndexOff?: boolean;
}

/**
 * What a request command answers in place of the board's reply: a value, or a refusal with its
 * code and a reason.
 */
export type RequestAnswer =
  | {
    readonly ok: true;
    readonly value: Readonly<Record<string, unknown>>;
    /**
     * The text an agent reads in place of the value's JSON, when that reads better: the Mermaid
     * text of `board.graph.read` (ADR-0320). The value goes along as structured content.
     */
    readonly summary?: string;
  }
  | { readonly ok: false; readonly code: RefusalCode; readonly message: string };

/**
 * A command the desktop shell runs on the app's window.
 */
export interface WindowCommand<Input = unknown> extends CommandBase<Input> {
  readonly kind: "window";
}

/**
 * A command that changes the vault's tree: makes, renames or removes a project or a board.
 */
export interface VaultCommand<Input = unknown> extends CommandBase<Input> {
  readonly kind: "vault";
  /**
   * Set for a vault command any agent that may write runs, whatever boards its scope reaches,
   * since it changes no board and no entry of the tree: storing a picture by its content
   * (ADR-0117). Left out, only an agent whose scope is the whole vault is offered it.
   */
  readonly anyScope?: true;
  /**
   * Set for a vault command that names one board in its `board` input and changes only that
   * board (restoring it to a point of its history, ADR-0244): an agent is offered it whatever
   * boards its scope reaches, and is refused one board outside its scope when it calls it.
   */
  readonly boardScoped?: true;
  /**
   * Set for the vault command that searches the index across boards (`vault.search`, #1482): an
   * agent is offered it whatever boards its scope reaches, and the gateway, not the core, narrows
   * its `boards` to the ones the agent may read and adds each hit's snippet from the board.
   */
  readonly searches?: true;
  /**
   * Set for a command that reads a pointed block's content a window at a time (#1677,
   * `contentReadCommands.ts`): the gateway reads the block over the agent's own connection, so
   * the document is always the one the block points at, and answers the window between data
   * markers with its provenance. The core never runs it by name.
   */
  readonly readsContent?: true;
  /**
   * Set, with the reason in plain words, for a vault command that only a person may run (#4026):
   * accepting a thread's work, which promises that a person looked at it. Every MCP session is an
   * agent, whatever its key reaches, so the gateway never lists the command (tools mode or Code
   * Mode) and refuses a call to it with this reason, and the core refuses it again where the
   * command runs for an agent, so no route reaches it by hiding alone.
   */
  readonly peopleOnly?: string;
}

/**
 * A command that changes the app itself, such as which vault is open.
 */
export interface AppCommand<Input = unknown> extends CommandBase<Input> {
  readonly kind: "app";
}

/**
 * A command the window runs on its own screen: the tool, the view, the person's selection, a
 * menu or a dialog. It never reaches the core.
 */
export interface ViewCommand<Input = unknown> extends CommandBase<Input> {
  readonly kind: "view";
}

/**
 * A command that changes only the caller's own selection on a board (ADR-0101): the page plans it
 * against its own screen for the person, and the board actor plans it for an agent and sends the
 * new selection out as the agent's presence. It changes no board data, so it is a read.
 */
export interface SelectionCommand<Input = unknown> extends CommandBase<Input> {
  readonly kind: "selection";
  readonly effect: "read";
  /**
   * True for a command that reaches other people's screens (`board.presence.summon`, #184): an
   * agent that may only read is refused it, as it is a write.
   */
  readonly bringsPeople?: true;
  /**
   * True for a command that takes part in the board's dot vote (#1010, ADR-0243): it changes what
   * everyone on the board sees and ending a vote writes to the board, so an agent that may only
   * read is refused it, as it is a write.
   */
  readonly votes?: true;
  /**
   * The new selection for `input`, from the selection `current` and the board as `source` reads
   * it. Throws a CommandError when the command cannot run.
   */
  select(input: Input, source: SelectionSource, current: readonly string[]): SelectionPlan;
}

/**
 * A command the window showing a board answers for an agent (#660, ADR-0142): a picture it paints
 * of blocks on that board. The core cannot paint, so the gateway asks the open window, and an
 * agent is refused `no_board` when no window shows the board. It changes nothing.
 */
export interface RenderCommand<Input = unknown> extends CommandBase<Input> {
  readonly kind: "render";
  readonly effect: "read";
}

/**
 * Any command.
 */
export type Command<Input = unknown> =
  | RenderCommand<Input>
  | SelectionCommand<Input>
  | EditCommand<Input>
  | RequestCommand<Input>
  | VaultCommand<Input>
  | AppCommand<Input>
  | WindowCommand<Input>
  | ViewCommand<Input>;

/**
 * The most keys one command may declare.
 */
export const MAX_COMMAND_KEYS = 16;

/**
 * Checks a command's keys: at most MAX_COMMAND_KEYS, each chord readable and each input one the
 * command takes. Throws a KeyBindingError naming the command.
 */
function checkKeys(command: Command): void {
  const keys: readonly KeyBinding[] = command.keys ?? [];
  // A command built at run time may hold anything there; only a short list is taken.
  const declared: unknown = keys;
  if (!Array.isArray(declared) || keys.length > MAX_COMMAND_KEYS) {
    throw new KeyBindingError(`${command.name} declares more than ${MAX_COMMAND_KEYS} keys`);
  }
  for (const binding of keys) {
    try {
      parseChord(binding.keys);
      command.input.read(checkedBindingInput(binding), "input");
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new KeyBindingError(`${command.name}, ${String(binding.keys)}: ${reason}`);
    }
  }
}

/**
 * A command that cannot run, with a reason the collaboration protocol can carry.
 */
export class CommandError extends InvalidOperationError {
  /**
   * The refusal the collaboration protocol carries, `invalid`, `locked` and the rest; the
   * registered code is `command.refused`.
   */
  readonly reason: RefusalCode;

  constructor(reason: RefusalCode, message: string) {
    super({ code: "command.refused", message, context: { reason } });
    this.name = "CommandError";
    this.reason = reason;
  }
}

/**
 * The path of a command input's stacking key: a field named `z` at any depth (`block.z`).
 */
const STACK_KEY_FIELD = /\.z$/;

/**
 * The path of a board link's target in a command's input: `target` or `block.target`.
 */
const TARGET_FIELD = /\.target$/;

/**
 * The refusal for an input a command's schema refused, by the path of the field at fault: a
 * stacking key is `bad_z` and a board link's target `bad_block`, so an agent can tell them from
 * any other mistake, `invalid`.
 */
export function inputRefusalCode(path: string): RefusalCode {
  if (STACK_KEY_FIELD.test(path)) return "bad_z";
  return TARGET_FIELD.test(path) ? "bad_block" : "invalid";
}

/**
 * The name of the MCP tool a command becomes: the dots become underscores, because many MCP
 * clients accept only letters, digits, `_` and `-` in a tool name.
 */
export function toolName(commandName: string): string {
  return commandName.replaceAll(".", "_");
}

/**
 * A command as an MCP tool, for the gateway's `tools/list`.
 */
export interface ToolDescription {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
  readonly annotations: { readonly readOnlyHint: boolean };
}

/**
 * A check of one edit command's input, answering why it must not run, or null.
 */
export type CommandRefusal = (name: string, input: unknown) => string | null;

/**
 * Why a command or tool name that is not registered is absent on purpose, or null: the words for
 * a command a held feature keeps out (ADR-0421).
 */
export type HeldCheck = (name: string) => string | null;

/**
 * Whether the feature `id` is on (ADR-0421): false for a feature held back and for anything that
 * is no feature's id.
 */
export type FeatureCheck = (id: string) => boolean;

/**
 * The words for a command that cannot be run because it is not registered: the held feature's
 * words when one keeps it out, so an agent is told the truth (ADR-0421), and "no command named"
 * otherwise. The name is cut at 64 characters and never read as anything but text.
 */
export function absentCommand(registry: Pick<CommandRegistry, "held">, name: unknown): string {
  const shown = typeof name === "string" ? name.slice(0, 64) : "that is not text";
  const held = registry.held(name);
  return held === null ? `no command named ${shown}` : held;
}

/**
 * The registry of commands.
 */
export class CommandRegistry {
  readonly #commands = new Map<string, Command>();
  readonly #tools = new Map<string, string>();
  readonly #listeners = new Set<() => void>();
  #refusal: CommandRefusal | null = null;
  #held: HeldCheck | null = null;
  #features: FeatureCheck | null = null;

  /**
   * Registers commands. A name that is malformed or already taken is refused with a
   * KeyBindingError, because two commands with one name would make a tool and its keys
   * ambiguous.
   */
  register(...commands: readonly Command[]): this {
    for (const command of commands) {
      const { name } = command;
      if (name.length > MAX_COMMAND_NAME || !COMMAND_NAME_PATTERN.test(name)) {
        throw new KeyBindingError(`bad command name ${name}`);
      }
      if (this.#commands.has(name)) throw new KeyBindingError(`${name} is registered twice`);
      // `a.b_c.d` and `a.b.c_d` would become one MCP tool, so an agent could not tell them apart
      // (ADR-0406 §6): the second is refused by name.
      const taken = this.#tools.get(toolName(name));
      if (taken !== undefined) {
        throw new KeyBindingError(`${name} becomes the tool ${toolName(name)}, which ${taken} has`);
      }
      checkKeys(command);
      checkCodeModeFields(command);
      this.#commands.set(name, command);
      this.#tools.set(toolName(name), name);
    }
    // A key means one thing per scope, across every command registered so far.
    const conflicts = keyConflicts(this.bindings());
    if (conflicts.length > 0) throw new KeyBindingError(`keys clash: ${conflicts.join("; ")}`);
    if (commands.length > 0) this.#changed();
    return this;
  }

  /**
   * Takes commands out by name, with their tools, their keys and their palette rows: what a
   * plugin that is turned off does (ADR-0357). A name that is not registered is left alone, and
   * the listeners hear of the change once.
   */
  unregister(...names: readonly string[]): this {
    let removed = false;
    for (const name of names) {
      if (!this.#commands.delete(name)) continue;
      this.#tools.delete(toolName(name));
      removed = true;
    }
    if (removed) this.#changed();
    return this;
  }

  /**
   * Calls `listener` after commands are registered or unregistered, as when a plugin is turned on
   * or off, so the tool lists and the screen can be built again; answers how to stop.
   */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Tells every listener, then throws the first failure, so one that throws never stops the others.
   */
  #changed(): void {
    const failures: unknown[] = [];
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) throw failures[0];
  }

  /**
   * Gives the registry the check that refuses an edit by what its input names (a block of a kind
   * whose plugin is off), which `refusal` runs.
   */
  setRefusal(check: CommandRefusal | null): void {
    this.#refusal = check;
  }

  /**
   * Why an edit command must not run with `input`, or null when it may: the check a registry made
   * by `pluginRegistry` holds names the hidden kind the input would make or paste. Only edit
   * commands are checked; every other command, and a registry with no check, answers null.
   */
  refusal(name: unknown, input: unknown): string | null {
    const command = this.get(name);
    if (command?.kind !== "edit" || this.#refusal === null) return null;
    return this.#refusal(command.name, input);
  }

  /**
   * Gives the registry the check that says why a name is absent on purpose (a held feature's
   * command, ADR-0421), which `held` runs.
   */
  setHeld(check: HeldCheck | null): void {
    this.#held = check;
  }

  /**
   * Why a command or MCP tool name is held out of the registry, or null: null for a name that is
   * registered, for anything that is not text, and for a registry with no check.
   */
  held(name: unknown): string | null {
    if (typeof name !== "string" || this.#held === null) return null;
    if (this.get(name) !== undefined || this.fromTool(name) !== undefined) return null;
    return this.#held(name);
  }

  /**
   * Gives the registry the check that says which held features are on (ADR-0421), which
   * `featureIsOn` runs and a read that lists choices is answered with.
   */
  setFeatures(check: FeatureCheck | null): void {
    this.#features = check;
  }

  /**
   * Whether the feature `id` is on: false for anything that is not text, and for every feature in
   * a registry with no check, so a held choice is never listed by mistake.
   */
  featureIsOn(id: unknown): boolean {
    if (typeof id !== "string" || this.#features === null) return false;
    return this.#features(id);
  }

  /**
   * Every key every registered command declares, with the command's name.
   */
  bindings(): NamedBinding[] {
    return this.list().flatMap((command) =>
      (command.keys ?? []).map((binding) => ({ command: command.name, binding }))
    );
  }

  /**
   * A command by name, or undefined. A Map, so `__proto__` or `constructor` find nothing.
   */
  get(name: unknown): Command | undefined {
    return typeof name === "string" ? this.#commands.get(name) : undefined;
  }

  /**
   * An edit command by name, or undefined when the name is not one.
   */
  edit(name: unknown): EditCommand | undefined {
    const command = this.get(name);
    return command?.kind === "edit" ? command : undefined;
  }

  /**
   * A selection command by name, or undefined when the name is not one.
   */
  selection(name: unknown): SelectionCommand | undefined {
    const command = this.get(name);
    return command?.kind === "selection" ? command : undefined;
  }

  /**
   * The command an MCP tool name stands for, or undefined.
   */
  fromTool(name: unknown): Command | undefined {
    return typeof name === "string" ? this.get(this.#tools.get(name)) : undefined;
  }

  /**
   * Every command, by name.
   */
  list(): Command[] {
    return [...this.#commands.values()].sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    );
  }

  /**
   * The commands chosen by `keep`, as MCP tool descriptions.
   */
  tools(keep: (command: Command) => boolean = () => true): ToolDescription[] {
    return this.list().filter(keep).map((command) => ({
      name: toolName(command.name),
      title: command.title,
      description: command.description,
      inputSchema: command.input.json,
      annotations: { readOnlyHint: command.effect === "read" },
    }));
  }
}
