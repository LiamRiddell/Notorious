/**
 * @module
 * Where each command sits in the script API. A command that works on one board (an edit, a
 * request, a selection or a render named `board.*`, or a vault command that names one board in
 * its `board` input, `boardScoped`, such as `board.table.rows.read`) is a method of
 * `notorious.board(id)`, which fills in `board` on every call: `board.block.add` is
 * `notorious.board(id).block.add(input)`.
 * Every other command is a method on the namespace its name starts with: `vault.search` is
 * `notorious.vault.search(input)`.
 */
import type { Command, JsonSchema } from "@notorious/commands";

/**
 * The kinds of command the gateway adds `board` to, so a script names the board once.
 */
export const BOARD_KINDS: ReadonlySet<string> = new Set(["edit", "request", "selection", "render"]);

/**
 * The root a name with no parts would land in; a registered name always has two parts.
 */
const VAULT_ROOT = "vault";

/**
 * Where a command sits: on one board (`board`), or under a root namespace such as `vault`, with
 * the parts of its name after that.
 */
export interface ApiPath {
  readonly root: string;
  readonly onBoard: boolean;
  readonly path: readonly string[];
}

/**
 * Whether a command is a method of `notorious.board(id)`: a command named `board.*` of a board
 * kind, or a vault command that names one board and is `boardScoped` (a content read, whose
 * names are kept because their MCP tools already exist). The gateway refuses it for a board
 * outside the key's scope, as it does when the tool is called.
 */
export function onBoard(command: Command): boolean {
  return command.name.startsWith("board.") &&
    (BOARD_KINDS.has(command.kind) || (command.kind === "vault" && command.boardScoped === true));
}

/**
 * The input schema a script sees for a command. A vault command on one board names it in its own
 * `board` field, which `notorious.board(id)` fills in, so a script is neither asked for it nor
 * typed with it; every other command shows its own schema.
 */
export function scriptSchema(command: Command): JsonSchema {
  const schema = command.input.json;
  if (command.kind !== "vault" || !onBoard(command)) return schema;
  const named = schema["properties"];
  const properties = typeof named === "object" && named !== null
    ? Object.fromEntries(Object.entries(named).filter(([name]) => name !== "board"))
    : {};
  const required = schema["required"];
  return {
    ...schema,
    properties,
    ...(Array.isArray(required) ? { required: required.filter((name) => name !== "board") } : {}),
  };
}

/**
 * Where a command sits in the API.
 */
export function pathOf(command: Command): ApiPath {
  const [root = VAULT_ROOT, ...rest] = command.name.split(".");
  // Every command named `board.*` is of a board kind (a test holds it), so `board` stays the
  // function that opens one board and never a namespace of its own.
  return { root, onBoard: onBoard(command), path: rest };
}

/**
 * How a script calls a command, without its input: `notorious.board(boardId).frame.wrap`.
 */
export function callOf(command: Command): string {
  const { root, onBoard: board, path } = pathOf(command);
  return board
    ? `notorious.board(boardId).${path.join(".")}`
    : `notorious.${root}.${path.join(".")}`;
}

/**
 * The binding name a script's call reaches for a path: the command's own name, put back
 * together. The isolate's prelude makes the same name from the property names it is given.
 */
export function bindingName(path: ApiPath): string {
  return `${path.root}.${path.path.join(".")}`;
}
