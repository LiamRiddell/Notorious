/**
 * @module
 * Every command that changes a board takes back with one undo (#1738, design specification 4.11.1,
 * acceptance 3 and 4): each registered edit command, of the shared packages and of every core
 * plugin, is run on a board of each alpha kind with an input made from its own JSON schema, the
 * change undone once, and the board compared as text with the board before. A run that changes
 * nothing, or that the command refuses for this board, has no change to take back and is counted
 * apart; a command whose generated input never reaches a change on any kind is listed in
 * `NEEDS_AN_EXAMPLE`, which only shrinks, so a command added later is either reached by its schema
 * or named there on purpose. The undo also leaves every block selectable, deletable and
 * unlockable: after each undone run every block is removed and unlocked on the restored board.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import type { CommandCall } from "@notorious/protocol";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { ACCOUNTED_FOR, PREPARED } from "./everyCommandExamples.ts";
import { KINDS, type Seeded, seeded } from "./everyKindBoard.ts";

const REGISTRY = createRegistry(CORE_PLUGIN_PACKAGES);

/**
 * The ids a generated input names, besides the seeded block `k` and sticky `s`.
 */
const EXTRA_BLOCKS = Object.freeze(["x1", "x2", "x3"]);

/**
 * The block ids an input may name, in order.
 */
const POOL = Object.freeze(["k", "s", ...EXTRA_BLOCKS]);

/**
 * A ULID, for the fields that name an asset or a board.
 */
const ULID = "01JB8Q00000000000000000XYZ";

/**
 * Commands whose generated input never reaches a change on any kind: each needs an example of its
 * own (a state to start from, a vault, a plugin that is off). The list only shrinks (#1738); the
 * commands that are not one undo step on purpose are in `ACCOUNTED_FOR`, with their reasons.
 */
const NEEDS_AN_EXAMPLE: ReadonlySet<string> = new Set<string>([]);

/**
 * Inputs for commands the schema alone cannot make one for: a value the board only takes from a
 * short list, a text with a shape, a second block to join. A command here is run with this input
 * instead of the generated one.
 */
const EXAMPLES: Readonly<Record<string, unknown>> = Object.freeze({
  "board.background.set": { name: "black" },
  "board.block.align": { ids: ["x1", "x2"], edge: "left" },
  "board.block.link": { ids: ["k"], href: "https://example.com" },
  "board.block.react": { id: "k", emoji: "\u{1F44D}", on: true },
  "board.block.restack": { blocks: [{ id: "k", z: null }] },
  "board.connector.add": { id: "c2", from: "k", to: "x1" },
  "board.frame.preset": { id: "fr", preset: "a4" },
  "board.layer.add": { name: "Second" },
  "board.shape.switch": { ids: ["k"], shape: "circle" },
  "board.startview.set": { rect: { x: 0, y: 0, w: 800, h: 600 } },
  "board.tag.create": { name: "urgent" },
  // Tags, layers and comments the world primer below makes, taken apart one by one (#1738).
  "board.tag.rename": { name: "urgent", to: "later" },
  "board.tag.recolor": { name: "urgent", color: "red" },
  "board.tag.remove": { name: "urgent" },
  "board.block.untag": { ids: ["s"], name: "urgent" },
  "board.layer.rename": { name: "Second", to: "Third" },
  "board.layer.remove": { name: "Second" },
  "board.layer.set_hidden": { name: "Second", hidden: true },
  "board.layer.set_locked": { name: "Second", locked: true },
  "board.layer.arrange": { name: "Second", to: "back" },
  "board.startview.clear": {},
  "board.comment.add": { anchor: { type: "board", x: 5, y: 5 }, text: "hello", id: "t9" },
  "board.comment.reply": { thread: "t1", text: "a reply" },
  "board.comment.resolve": { thread: "t1" },
  "board.comment.mark_read": { thread: "t1" },
  "board.comment.mark_unread": { thread: "t1" },
  "board.comment.mark_all_read": {},
  "board.comment.remove": { thread: "t1" },
  "board.comment.move": { thread: "t1", anchor: { type: "board", x: 40, y: 40 } },
  "board.mindmap.collapse": { id: "ma" },
  "board.mindmap.color": { id: "ma", color: "red" },
  "board.mindmap.layout": { id: "mr" },
  "board.mindmap.promote": { id: "mc" },
  "board.mindmap.reorder": { id: "ma", direction: "later" },
  "board.mindmap.reparent": { id: "mb", parent: "ma" },
  "board.mindmap.sibling": { id: "ma" },
  "board.table.cells.set": { id: "tb", cells: [{ row: "r1", column: "c1", value: "z" }] },
  "board.table.column.add": { id: "tb", column: { name: "New" } },
  "board.table.column.move": { id: "tb", column: "c2", before: "c1" },
  "board.table.column.remove": { id: "tb", column: "c2" },
  "board.table.column.update": { id: "tb", column: "c1", name: "Renamed" },
  "board.table.filter": { id: "tb", filters: [{ column: "c1", test: "is", value: "a" }] },
  "board.table.group": { id: "tb", column: "c1" },
  "board.table.layout": { id: "tb", layout: "cards" },
  "board.table.row.add": { id: "tb", cells: [{ column: "c1", value: "n" }] },
  "board.table.row.remove": { id: "tb", rows: ["r1"] },
  "board.table.row.move": { id: "tb", row: "r2", before: "r1" },
  "board.table.sort": { id: "tb", column: "c2", direction: "descending" },
  "board.connector.label": { id: "c", label: "l1", text: "names the line" },
  "board.connector.style": { ids: ["c"], patch: { shape: "curved" } },
});

/**
 * A JSON value that is an object, read by field.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The field `name` of a schema, or undefined.
 */
function field(schema: Record<string, unknown>, name: string): unknown {
  return Object.hasOwn(schema, name) ? schema[name] : undefined;
}

/**
 * A number the schema takes, near `want`: within its minimum and maximum, whole when it asks.
 */
function numberFor(schema: Record<string, unknown>, want: number): number {
  const low = field(schema, "minimum");
  const high = field(schema, "maximum");
  let value = want;
  if (typeof low === "number" && value < low) value = low;
  if (typeof high === "number" && value > high) value = high;
  return field(schema, "type") === "integer" ? Math.round(value) : value;
}

/**
 * Whether a schema names a block, a line or another id by its pattern.
 */
function isIdSchema(schema: Record<string, unknown>): boolean {
  return field(schema, "pattern") === "^[A-Za-z0-9_-]{1,64}$";
}

/**
 * A value for `schema`, the property it sits under named `name`: ids from the seeded board, a
 * short text, the first choice of an enum, a number near a sensible one, `true`, one item of a list
 * (as many as its minimum, ids from the pool), and for an object its required fields.
 */
function valueFor(schema: unknown, name: string): unknown {
  if (!isRecord(schema)) return null;
  const options = field(schema, "anyOf");
  if (Array.isArray(options)) {
    const first = options.find((option) => isRecord(option) && field(option, "type") !== "null");
    return valueFor(first ?? options[0], name);
  }
  const choices = field(schema, "enum");
  if (Array.isArray(choices)) return choices[0];
  const type = field(schema, "type");
  if (type === "string") return stringFor(schema, name);
  if (type === "boolean") return true;
  if (type === "number" || type === "integer") return numberFor(schema, wantedNumber(name));
  if (type === "array") return listFor(schema, name);
  if (type === "object") return objectFor(schema);
  return null;
}

/**
 * The number a property of this name usually wants.
 */
function wantedNumber(name: string): number {
  if (name === "x" || name === "y") return 100;
  if (name === "w" || name === "h" || name === "width" || name === "height") return 220;
  return 10;
}

/**
 * The id a string naming something on the board takes, by what the schema says it names.
 */
function idFor(schema: Record<string, unknown>, name: string): string {
  const says = `${name} ${String(field(schema, "description") ?? "")}`;
  if (/connector|line/i.test(says)) return "c";
  if (/comment|thread/i.test(says)) return "t1";
  if (/parent|frame/i.test(says)) return "fr";
  return name === "from" || name === "to" ? POOL[name === "from" ? 0 : 1] ?? "k" : "k";
}

/**
 * A string for a property: a block or line id from the seeded board, a ULID, or short text.
 */
function stringFor(schema: Record<string, unknown>, name: string): string {
  if (isIdSchema(schema)) return idFor(schema, name);
  if (typeof field(schema, "pattern") === "string") return ULID;
  const max = field(schema, "maxLength");
  const text = "words";
  return typeof max === "number" ? text.slice(0, Math.max(1, max)) : text;
}

/**
 * A list for a property: as many items as its minimum asks (one at least), ids taken from the pool.
 */
function listFor(schema: Record<string, unknown>, name: string): unknown[] {
  const items = field(schema, "items");
  const min = field(schema, "minItems");
  const count = Math.max(1, typeof min === "number" ? min : 1);
  if (isRecord(items) && isIdSchema(items)) {
    const says = `${name} ${String(field(items, "description") ?? "")}`;
    return /connector|line/i.test(says) ? ["c"] : POOL.slice(0, Math.min(count, POOL.length));
  }
  return Array.from({ length: count }, () => valueFor(items, name));
}

/**
 * An object for a property: its required fields, each made for its own schema.
 */
function objectFor(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = field(schema, "properties");
  const required = field(schema, "required");
  const made: Record<string, unknown> = {};
  if (!isRecord(properties) || !Array.isArray(required)) return made;
  for (const name of required) {
    if (typeof name === "string") made[name] = valueFor(field(properties, name), name);
  }
  return made;
}

/**
 * Adds to a seeded board the extra stickies a list of three blocks needs.
 */
function enriched(kind: string): Seeded {
  const seed = seeded(kind);
  const calls: CommandCall[] = EXTRA_BLOCKS.map((id, at) => ({
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x: 600 + at * 300, y: 9000, w: 200, h: 200 } },
  }));
  assert(seed.run(calls) !== null, "the extra blocks are added");
  return seed;
}

/**
 * The world primer (#1738): a tag on a block, a second layer, a start view and a frame with a
 * comment thread on it, so the commands that take those apart have something to take.
 */
const WORLD: readonly CommandCall[] = Object.freeze([
  { command: "board.tag.create", input: { name: "urgent" } },
  { command: "board.block.tag", input: { ids: ["s"], name: "urgent" } },
  { command: "board.layer.add", input: { name: "Second" } },
  { command: "board.startview.set", input: { rect: { x: 0, y: 0, w: 800, h: 600 } } },
  {
    command: "board.block.add",
    input: { block: { id: "fr", kind: "frame", x: 0, y: -2000, w: 600, h: 400, title: "F" } },
  },
  {
    command: "board.comment.add",
    input: { anchor: { type: "board", x: 10, y: 10 }, text: "hello", id: "t1" },
  },
]);

/**
 * The map primer (#1738): a mind map of a root, two branches and a node under the first, so the
 * commands that move, color, lay out and add to a map have one.
 */
const MAP: readonly CommandCall[] = Object.freeze([
  ...[["mr", 4000, 0, true], ["ma", 4300, 0, false], ["mb", 4300, 200, false], [
    "mc",
    4600,
    0,
    false,
  ]].map(([id, x, y, root]): CommandCall => ({
    command: "board.block.add",
    input: {
      block: {
        id,
        kind: "shape",
        x,
        y,
        w: 200,
        h: 100,
        text: id,
        style: root === true
          ? { shape: "round_rectangle", mapRoot: true, mapLayout: "right_tree" }
          : { shape: "round_rectangle" },
      },
    },
  })),
  { command: "board.connector.add", input: { id: "mm1", from: "mr", to: "ma" } },
  { command: "board.connector.add", input: { id: "mm2", from: "mr", to: "mb" } },
  { command: "board.connector.add", input: { id: "mm3", from: "ma", to: "mc" } },
]);

/**
 * The table primer (#1738): a table of two columns (c1 text, c2 number) and two rows (r1, r2), for
 * the commands that change one.
 */
const TABLE: readonly CommandCall[] = Object.freeze([{
  command: "board.table.add",
  input: {
    id: "tb",
    x: 5000,
    y: 0,
    title: "T",
    columns: [{ name: "Name" }, { name: "Qty", type: "number" }],
    rows: [["a", "1"], ["b", "2"]],
  },
}]);

/**
 * The states a command is tried from, each a run of calls that sets the board up first: as it is,
 * with blocks collapsed, with them locked, and with a frame and a comment thread on it.
 */
const PRIMERS: readonly (readonly CommandCall[])[] = Object.freeze([
  [],
  [{ command: "board.block.collapse", input: { ids: ["k", "s", "x1"] } }],
  [{ command: "board.block.lock", input: { ids: [...POOL] } }],
  [
    {
      command: "board.block.add",
      input: { block: { id: "fr", kind: "frame", x: 0, y: -2000, w: 600, h: 400, title: "F" } },
    },
    {
      command: "board.comment.add",
      input: { anchor: { type: "board", x: 10, y: 10 }, text: "hello", id: "t1" },
    },
  ],
  WORLD,
  MAP,
  TABLE,
]);

/**
 * What running one command with its generated input did on one board.
 */
type Outcome = "undone" | "unchanged" | "refused" | "no-undo" | "not-restored" | "ghost";

/**
 * The board as text: its blocks and lines, and what belongs to the board as a whole (background,
 * tags, layers, start view), so an undo that leaves any of them changed is seen.
 */
function boardText(seed: Seeded): string {
  const { board } = seed;
  return JSON.stringify([
    seed.state(),
    board.background(),
    board.tags(),
    board.layers(),
    board.startView(),
    board.comments(),
  ]);
}

/**
 * Whether every block on the board can be unlocked and removed as a person would (#1738, B19):
 * an undo never leaves one read-only with no way to delete it.
 */
function everyBlockGoes(seed: Seeded): boolean {
  const ids = [...seed.board.blocks().keys()];
  if (ids.length === 0) return true;
  seed.run([{ command: "board.block.unlock", input: { ids } }]);
  return ids.every((id) =>
    seed.board.block(id) === undefined ||
    seed.run([{ command: "board.block.remove", input: { id, contents: true } }]) !== null
  );
}

/**
 * Runs `command` on a board of `kind`, takes it back once and says what became of it.
 */
function tryCommand(
  command: string,
  makeInput: (seed: Seeded) => unknown,
  kind: string,
  primer: readonly CommandCall[],
): Outcome {
  const seed = enriched(kind);
  try {
    // A primer the board refuses leaves it as it was: the command is then tried from there.
    // Each call on its own, so a later one finds what an earlier one made (a tag, then its use).
    for (const call of primer) seed.run([call]);
    // The input comes after the primer, and what readying the board for it makes is the starting
    // point the change is taken back to.
    const input = makeInput(seed);
    const before = boardText(seed);
    const answer = seed.run([{ command, input }]);
    if (answer === null) return "refused";
    if (boardText(seed) === before) return "unchanged";
    if (!seed.undo()) return Object.hasOwn(ACCOUNTED_FOR, command) ? "unchanged" : "no-undo";
    if (boardText(seed) !== before) return "not-restored";
    return everyBlockGoes(seed) ? "undone" : "ghost";
  } finally {
    seed.actor.close();
  }
}

/**
 * Tries one command from every starting state on every kind: whether any run was undone whole, and
 * the runs that were not, named.
 */
function tryEverywhere(
  name: string,
  makeInput: (seed: Seeded) => unknown,
): { undone: boolean; broken: string[] } {
  const broken: string[] = [];
  let undone = false;
  for (const kind of Object.keys(KINDS)) {
    for (const [at, primer] of PRIMERS.entries()) {
      const outcome = tryCommand(name, makeInput, kind, primer);
      if (outcome === "undone") undone = true;
      if (outcome === "no-undo" || outcome === "not-restored" || outcome === "ghost") {
        broken.push(`${name} on ${kind} (primer ${at}): ${outcome}`);
      }
    }
  }
  return { undone, broken };
}

/**
 * How a command's input is made on a seeded board: its prepared example, its plain example, or one
 * generated from its own schema.
 */
function inputOf(name: string, schema: unknown): (seed: Seeded) => unknown {
  if (Object.hasOwn(PREPARED, name)) return PREPARED[name] ?? (() => null);
  const given = Object.hasOwn(EXAMPLES, name) ? EXAMPLES[name] : valueFor(schema, "");
  return () => given;
}

Deno.test("every command: each edit command takes back with one undo, on every kind it reaches", () => {
  const edits = REGISTRY.list().filter((command) => command.kind === "edit");
  assert(edits.length > 100, `${edits.length} edit commands`);
  const reached: string[] = [];
  const unreached: string[] = [];
  const broken: string[] = [];
  for (const command of edits) {
    const tried = tryEverywhere(command.name, inputOf(command.name, command.input.json));
    broken.push(...tried.broken);
    (tried.undone ? reached : unreached).push(command.name);
  }
  assertEquals(broken, [], "every change a command makes takes back whole with one undo");
  // The commands the generated input never changes anything with are named on purpose.
  const unlisted = unreached.filter((name) =>
    !NEEDS_AN_EXAMPLE.has(name) && !Object.hasOwn(ACCOUNTED_FOR, name)
  );
  assertEquals(unlisted, [], `${reached.length} reached; these need an example or a listing`);
  // A command reached now leaves the list: it only shrinks.
  const stale = reached.filter((name) =>
    NEEDS_AN_EXAMPLE.has(name) || Object.hasOwn(ACCOUNTED_FOR, name)
  );
  assertEquals(stale, [], "reached commands are taken off NEEDS_AN_EXAMPLE");
});

Deno.test("every command: every example and every accounted name is a registered edit command", () => {
  const edits = new Set(
    REGISTRY.list().filter((command) => command.kind === "edit").map((command) => command.name),
  );
  const named = [
    ...Object.keys(EXAMPLES),
    ...Object.keys(PREPARED),
    ...Object.keys(ACCOUNTED_FOR),
    ...NEEDS_AN_EXAMPLE,
  ];
  // A misspelled name would never be tried, and the command would pass unseen.
  assertEquals(named.filter((name) => !edits.has(name)), [], "unknown command names");
  // A command has one example, never a prepared one over a plain one.
  assertEquals(Object.keys(PREPARED).filter((name) => Object.hasOwn(EXAMPLES, name)), []);
  assertEquals(Object.keys(ACCOUNTED_FOR).filter((name) => Object.hasOwn(PREPARED, name)), []);
});
