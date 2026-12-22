/**
 * @module
 * One board per alpha kind for the suites that run a rule on every kind (clipboardEveryKind,
 * interactionConformance): a block of each kind made with its own commands (a group by grouping
 * its members, a board link by pasting its address, an image from a vault picture), joined by a
 * line to a sticky, over the board actor with every core plugin joined, as the shipped core runs
 * it. The board answers the one change each run is, and an undo takes it back.
 */
import "../plugins/modelJoin.ts";
import { assert } from "@std/assert";
import { Board } from "@notorious/model";
import type { CommandCall, ServerMessage } from "@notorious/protocol";
import { type ActorClient, BoardActor } from "@notorious/collaboration-server";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const REGISTRY = createRegistry(CORE_PLUGIN_PACKAGES);

/**
 * The board a board link copied here points at.
 */
export const LINKED_BOARD = "01JB8Q00000000000000000XYZ";

/**
 * A picture in the vault, as an image block names it: the asset by its hash, and its size.
 */
export const PICTURE = Object.freeze({ asset: `${"ab".repeat(32)}.png`, width: 40, height: 30 });

/**
 * A call that adds one block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * How each alpha kind's block is made at a place, as its id `k` where the calls can name it: a
 * plain add for most, the members grouped for a group, a pasted board address for a board link
 * and an add naming a vault picture for an image (a run is planned against the board before it, so
 * the group is made by a run of its own, `GROUPED`). Copying the last three is where an id or a
 * reference is most often lost.
 */
export const KINDS: Readonly<Record<string, (x: number, y: number) => readonly CommandCall[]>> = {
  sticky: (x, y) => [add({ id: "k", kind: "sticky", x, y, w: 200, h: 200, text: "one" })],
  note: (x, y) => [add({ id: "k", kind: "note", x, y, w: 300, h: 200, title: "N", text: "a" })],
  textBlock: (x, y) => [add({ id: "k", kind: "textBlock", x, y, w: 300, h: 40, text: "words" })],
  shape: (x, y) => [add({ id: "k", kind: "shape", x, y, w: 200, h: 120, text: "box" })],
  frame: (x, y) => [add({ id: "k", kind: "frame", x, y, w: 800, h: 600, title: "Frame" })],
  linkCard: (x, y) => [
    add({ id: "k", kind: "linkCard", x, y, w: 300, h: 120, href: "https://example.com" }),
  ],
  mermaid: (x, y) => [
    add({ id: "k", kind: "mermaid", x, y, w: 400, h: 300, text: "graph TD; A-->B" }),
  ],
  stroke: (x, y) => [
    add({ id: "k", kind: "stroke", x, y, w: 100, h: 100, points: [0, 0, 0.5, 100, 100, 0.5] }),
  ],
  group: (x, y) => [
    add({ id: "m1", kind: "sticky", x, y, w: 200, h: 200, text: "in" }),
    add({ id: "m2", kind: "shape", x: x + 300, y, w: 200, h: 120, text: "too" }),
  ],
  boardLink: (x, y) => [{
    command: "board.clipboard.paste",
    input: { text: `notorious://boards/${LINKED_BOARD}`, at: { x: x + 160, y: y + 110 } },
  }],
  image: (x, y) => [add({ id: "k", kind: "image", x, y, w: 40, h: 30, image: PICTURE })],
};

/**
 * The run that groups the members `KINDS` made for a group, after them.
 */
const GROUPED: Readonly<Record<string, readonly CommandCall[]>> = {
  group: [{ command: "board.block.group", input: { blocks: ["m1", "m2"], id: "k" } }],
};

/**
 * Where each kind's block sits: one per row, 5,000 apart, so no copy lands on another kind.
 */
export function placeOf(kind: string): { readonly x: number; readonly y: number } {
  return { x: 0, y: Object.keys(KINDS).indexOf(kind) * 5000 };
}

/**
 * A client that keeps every message the actor sends it.
 */
function client(answers: ServerMessage[]): ActorClient {
  return {
    peer: { kind: "person", name: "Sam", session: "s0" },
    send: (message) => void answers.push(message),
  };
}

/**
 * A board holding one block of `kind` (id `k`) and a sticky `s` beside it joined by line `c`,
 * with an actor over it; how to run a call, take an undo, and read the board as text.
 */
export function seeded(kind: string): Seeded {
  return seededBoard(kind);
}

/**
 * What `seeded` answers.
 */
export type Seeded = ReturnType<typeof seededBoard>;

/**
 * The board `seeded` builds, held apart so its answer has a name.
 */
function seededBoard(kind: string) {
  // A board and an actor with one client that keeps every answer, then the blocks.
  const board = Board.create();
  const actor = new BoardActor("clipboard-every", board, {
    registry: REGISTRY,
    clock: { now: () => 0, schedule: () => () => {} },
  });
  const answers: ServerMessage[] = [];
  actor.subscribe(client(answers), 0);
  let id = 0;
  // Runs `act` and answers the done message it led to, or null when it was refused.
  const done = (act: () => void) => {
    answers.length = 0;
    act();
    return answers.find((message) => message.type === "done") ?? null;
  };
  const run = (calls: readonly CommandCall[]) => done(() => actor.run("s0", ++id, calls, null));
  const undo = () => done(() => actor.history("s0", ++id, "undo")) !== null;
  const at = placeOf(kind);
  const first = run(KINDS[kind]?.(at.x, at.y) ?? []);
  const made = GROUPED[kind] === undefined ? first : run(GROUPED[kind] ?? []);
  assert(made?.type === "done", `${kind} is made: ${JSON.stringify(answers).slice(0, 300)}`);
  // The block made is `k`, or for a pasted board address the one block the paste made.
  const main = board.block("k") !== undefined ? "k" : made.created?.[0];
  assert(main !== undefined && board.block(main)?.kind === kind, kind);
  const joined = run([
    add({ id: "s", kind: "sticky", x: at.x, y: at.y + 2000, w: 200, h: 200 }),
    { command: "board.connector.add", input: { id: "c", from: main, to: "s" } },
  ]);
  assert(joined !== null, `${kind} is joined: ${JSON.stringify(answers).slice(0, 300)}`);
  const state = () =>
    JSON.stringify({ blocks: [...board.blocks()], lines: [...board.connectors()] });
  return { board, actor, run, undo, state, id: main, answers };
}
