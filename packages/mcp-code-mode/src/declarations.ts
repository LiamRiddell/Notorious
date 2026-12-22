/**
 * @module
 * The declaration generator: the commands one session is offered, written as one TypeScript API
 * with doc comments. Each command is a method on a namespace that follows its name (apiPaths.ts),
 * its doc comment carrying the command's title, description, effect, tool name and one usage
 * example (examples.ts), and its input typed from its schema (schemaTypes.ts).
 */
import { type Command, toolName } from "@notorious/commands";
import { callOf, pathOf, scriptSchema } from "./apiPaths.ts";
import { exampleOf } from "./examples.ts";
import { commentSafe, pascalCase, TypeWriter } from "./schemaTypes.ts";

/**
 * The types every script sees, at the top of every declaration file.
 */
export const BASE_TYPES = `/** What every edit answers. */
interface EditResult {
  /** The board's change number after the edit; null while the run's change is not yet applied. */
  readonly seq: number | null;
  /** The ids of the top-level blocks the edit added. */
  readonly created?: readonly string[];
}

/** A block as board.query answers it: a snapshot, read when the query ran. */
interface BlockHandle {
  readonly id: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title: string;
  readonly text: string;
  /** The id of the frame holding the block, or null when it is on no frame. */
  readonly frame: string | null;
  /** The block's fill, a palette name or a hex color, or null when it has none of its own. */
  readonly fill: string | null;
  readonly locked: boolean;
}

/** What board.query keeps: every filter given must match, and none given keeps every block. */
interface BlockQuery {
  /** A block kind, or a list of kinds. */
  readonly kind?: string | readonly string[];
  /** A fill, as a handle's fill reads. */
  readonly fill?: string;
  /** The id of a frame, or null for the blocks on no frame. */
  readonly frame?: string | null;
  /** Text a block's title or text holds, in any case. */
  readonly text?: string;
  /** The most handles answered, 1 to 5000; 5000 when left out. */
  readonly limit?: number;
}

/** The blocks of a layout: the handles board.query answers, or block ids. */
type LayoutItems = ReadonlyArray<BlockHandle | string>;

/** A refusal: code is what a tool result would carry (not_allowed, locked, missing, invalid and the rest). */
interface NotoriousError extends Error {
  readonly code: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

declare const NotoriousError: { new (wire: { code: string; message: string }): NotoriousError };

/** What a script prints with console.log comes back to you, one call a line. */
declare const console: {
  log(...values: unknown[]): void;
  error(...values: unknown[]): void;
};
`;

/**
 * The comment of one command's method: what it does, its effect, its tool and its example.
 */
function methodComment(command: Command, indent: string): string {
  const summary = commentSafe(`${command.title}. ${command.description}`);
  const effect = command.effect === "read"
    ? "Reads only."
    : "Writes; part of this run's one change and one undo step.";
  const example = commentSafe(exampleOf(command));
  return `${indent}/**\n${indent} * ${summary}\n${indent} * ${effect} Tool: ${
    toolName(command.name)
  }.\n` +
    `${indent} * @example ${example}\n${indent} */\n`;
}

/**
 * The method declaration of one command, with its doc comment.
 */
function methodOf(writer: TypeWriter, command: Command, name: string, indent: string): string {
  const schema = scriptSchema(command);
  const input = writer.type(schema, `${pascalCase(command.name)}Input`, indent);
  // An input with no required field may be left out, as the example leaves it out.
  const required = schema["required"];
  const optional = input === "{}" || !Array.isArray(required) || required.length === 0;
  const parameter = optional ? `input?: ${input}` : `input: ${input}`;
  // A command with an answer schema is typed by it (#1771); an edit answers EditResult, and any
  // other read is unknown until it has one.
  const answer = command.output !== undefined
    ? writer.type(command.output.json, `${pascalCase(command.name)}Answer`, indent)
    : command.kind === "edit"
    ? "EditResult"
    : "unknown";
  return `${methodComment(command, indent)}${indent}${name}(${parameter}): Promise<${answer}>;`;
}

/**
 * One namespace of the API: the methods it holds and the namespaces inside it.
 */
interface Tree {
  readonly methods: Map<string, Command>;
  readonly children: Map<string, Tree>;
}

/**
 * A namespace with nothing in it yet.
 */
function emptyTree(): Tree {
  return { methods: new Map(), children: new Map() };
}

/**
 * Puts a command into the tree at `path`.
 */
function insert(tree: Tree, path: readonly string[], command: Command): void {
  const [head, ...rest] = path;
  if (head === undefined) return;
  if (rest.length === 0) {
    tree.methods.set(head, command);
    return;
  }
  const child = tree.children.get(head) ?? emptyTree();
  tree.children.set(head, child);
  insert(child, rest, command);
}

/**
 * A namespace as a TypeScript object type.
 */
function writeTree(writer: TypeWriter, tree: Tree, indent: string): string {
  const inner = `${indent}  `;
  const lines: string[] = [];
  for (const [name, command] of tree.methods) {
    // A name that is a command and a namespace (vault.board.restore and its .plan) is callable
    // with members, as the prelude's proxy is, so it is written with its namespace below.
    if (!tree.children.has(name)) lines.push(methodOf(writer, command, name, inner));
  }
  for (const [name, child] of tree.children) {
    const command = tree.methods.get(name);
    const members = writeTree(writer, child, inner);
    const call = command === undefined ? "" : `${methodOf(writer, command, "", `${inner}  `)}\n`;
    // The call signature goes first inside the namespace's braces.
    const body = call === "" ? members : `{\n${call}${members.slice(2)}`;
    lines.push(`${inner}readonly ${name}: ${body};`);
  }
  return `{\n${lines.join("\n")}\n${indent}}`;
}

/**
 * The names the declaration file holds besides the types made from commands: its own interfaces
 * and the globals of TypeScript a type of the same name would hide from the script.
 */
const RESERVED_NAMES: readonly string[] = [
  "BlockHandle",
  "BlockQuery",
  "LayoutItems",
  "EditResult",
  "NotoriousError",
  "BoardApi",
  "Array",
  "Boolean",
  "Date",
  "Error",
  "Map",
  "Number",
  "Object",
  "Promise",
  "Readonly",
  "Record",
  "Set",
  "String",
];

/**
 * The members of one board's API that the prelude writes over its commands (#1773): `query`, and
 * the layout helpers whose moves are calls of the same run.
 */
const BOARD_HELPERS = `  /**
   * Finds blocks by what they are: every filter given must match. Reads only (one board.block.read).
   * Example: const stickies = await board.query({ kind: "sticky", text: "todo" });
   */
  query(filter?: BlockQuery): Promise<BlockHandle[]>;
  /** Lays blocks out; every move is part of this run's one change and one undo step. */
  readonly layout: {
@GRID@    /**
     * One after another from the first block's top left corner, in the order given, with gap
     * between them (40 when left out); a column unless direction is "row".
     * Example: await board.layout.stack(handles, { direction: "row", gap: 24 });
     */
    stack(
      items: LayoutItems,
      options?: { readonly direction?: "row" | "column"; readonly gap?: number },
    ): Promise<EditResult>;
@TREE@  };`;

/**
 * The grid helper's declaration, written only while board.block.layout is offered.
 */
const GRID_HELPER = `    /**
     * Rows and columns in reading order (board.block.layout, engine grid); needs two blocks.
     * Example: await board.layout.grid(await board.query({ kind: "note" }), { columns: 3 });
     */
    grid(items: LayoutItems, options?: { readonly columns?: number }): Promise<EditResult>;
`;

/**
 * The tree helper's declaration, written only while board.block.layout is offered.
 */
const TREE_HELPER = `    /**
     * A tidy tree along the blocks' connectors (board.block.layout, engine tree); needs two blocks.
     * Example: await board.layout.tree(handles, { direction: "right" });
     */
    tree(
      items: LayoutItems,
      options?: { readonly direction?: "down" | "right" | "left" | "up" },
    ): Promise<EditResult>;
`;

/**
 * Whether the grid and tree helpers can run: the command they call is among `commands`.
 */
export function offersLayoutEngines(commands: readonly Command[]): boolean {
  return commands.some((command) => command.name === "board.block.layout");
}

/**
 * One board's API with the helpers written into it, before its closing brace.
 */
function withHelpers(boardApi: string, engines: boolean): string {
  // Grid and tree call board.block.layout, so they are declared only while that command is offered
  // (a held feature keeps it out, ADR-0421); stack is moves and stays.
  const helpers = BOARD_HELPERS.replace("@GRID@", engines ? GRID_HELPER : "")
    .replace("@TREE@", engines ? TREE_HELPER : "");
  return `${boardApi.slice(0, boardApi.lastIndexOf("\n}"))}\n${helpers}\n}`;
}

/**
 * The commands sorted by name, so the same commands always write the same text.
 */
export function byName(commands: readonly Command[]): Command[] {
  return [...commands].sort((
    left,
    right,
  ) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}

/**
 * The trees of the API: one board's and each root namespace's, in name order.
 */
function treesOf(commands: readonly Command[]): { board: Tree; roots: Map<string, Tree> } {
  const board = emptyTree();
  const roots = new Map<string, Tree>();
  for (const command of byName(commands)) {
    const path = pathOf(command);
    if (path.onBoard) {
      insert(board, path.path, command);
      continue;
    }
    const tree = roots.get(path.root) ?? emptyTree();
    roots.set(path.root, tree);
    insert(tree, path.path, command);
  }
  return { board, roots };
}

/**
 * The `notorious` global's declaration, naming the board function and each root namespace.
 */
function globalOf(roots: readonly string[]): string {
  const namespaces = roots.map((root) =>
    `  /** The ${root} commands. */\n  readonly ${root}: ${pascalCase(root)}Api;`
  );
  return `declare const notorious: {\n` +
    `  /** The boards you may use, with their ids and names. */\n` +
    `  boards(): Promise<Array<{ id: string; name: string }>>;\n` +
    `  /** The commands of one board, by its 26-character id; board is filled in on every call. */\n` +
    `  board(boardId: string): BoardApi;\n${namespaces.join("\n")}\n};\n`;
}

/**
 * Writes every command's method with `writer`, in the file's fixed order, which is the order the
 * named types get their names in.
 */
function writeAll(
  writer: TypeWriter,
  commands: readonly Command[],
): { boardApi: string; rootApis: string[]; roots: Map<string, Tree> } {
  for (const command of byName(commands)) writer.count(scriptSchema(command));
  const { board, roots } = treesOf(commands);
  writer.reserve([...RESERVED_NAMES, ...[...roots.keys()].map((root) => `${pascalCase(root)}Api`)]);
  const boardApi = writeTree(writer, board, "");
  const rootApis = [...roots].map(([root, tree]) =>
    `/** The ${root} commands. */\ninterface ${pascalCase(root)}Api ${
      writeTree(writer, tree, "")
    }\n`
  );
  return { boardApi, rootApis, roots };
}

/**
 * Two writers over a catalog's commands with every named type named as the declaration file
 * names it: one that abbreviates long lists, for describe's answer, and one that does not, for a
 * named type asked for in full.
 */
export interface DescribeWriters {
  readonly short: TypeWriter;
  readonly full: TypeWriter;
}

/**
 * The describe writers for a catalog's `commands`.
 */
export function describeWriters(commands: readonly Command[]): DescribeWriters {
  const short = new TypeWriter(true);
  const full = new TypeWriter(false);
  writeAll(short, commands);
  writeAll(full, commands);
  return { short, full };
}

/**
 * The whole declaration file for `commands`: every command as a method, every named type in
 * full, in a fixed order, so the same commands always give the same bytes.
 */
export function declarationsFor(commands: readonly Command[]): string {
  const writer = new TypeWriter(false);
  const { boardApi, rootApis, roots } = writeAll(writer, commands);
  return `${BASE_TYPES}\n${globalOf([...roots.keys()])}\n${
    [...writer.aliases().values()].join("\n")
  }\n` +
    `/** One board's commands. */\ninterface BoardApi ${
      withHelpers(boardApi, offersLayoutEngines(commands))
    }\n\n${rootApis.join("\n")}`;
}

/**
 * What describe answers for some commands and named types: each command as a standalone
 * declaration of its method with the call that reaches it, the named types those use under the
 * names the declaration file gives them, and, for a name that is a type (`Shape`), that type in
 * full.
 */
export function describeCommands(
  commands: readonly Command[],
  types: readonly string[],
  writers: DescribeWriters,
): string {
  const used = writers.short.record();
  const methods = commands.map((command) => {
    const name = command.name.split(".").at(-1) ?? command.name;
    return `// ${callOf(command)}(...)\n${methodOf(writers.short, command, name, "")}`;
  });
  writers.short.stopRecording();
  const asked = types.map((name) =>
    writers.full.aliases().get(name) ?? `// ${safeName(name)}: no such type\n`
  );
  const aliases = writers.short.aliasesOf(used).join("\n");
  return [aliases, methods.join("\n\n"), asked.join("\n")].filter((part) => part.length > 0)
    .join("\n");
}

/**
 * A name an agent sent, repeated back only as letters, digits, dots and underscores, cut to 100,
 * so an answer never carries text shaped like a declaration or a script.
 */
export function safeName(name: string): string {
  return name.slice(0, 100).replaceAll(/[^A-Za-z0-9._]/g, "?");
}
