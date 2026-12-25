/**
 * @module
 * How many blocks and connectors a change added, changed and removed (#4262). The board actor
 * counts a change as it commits it and the replay index counts it again from the saved history, so
 * every case here goes through both and has to come out the same.
 */
import { assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader, type HistoryChange } from "@notorious/model";
import type { ActivityChange, BoardOperation, ChangeCounts } from "@notorious/protocol";
import { BATCH_MS, CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { noCounts } from "../src/changeCounts.ts";
import { ReplayIndex } from "../src/replayIndex.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * One writer on one board, and what the board reported for each change.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const reported: ActivityChange[] = [];
  const actor = server.openBoard(BOARD, Board.create(), undefined, (changes) => {
    reported.push(...changes);
  });
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  // Sends a request and lets its batch go out, so its change is reported.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  await send(client.hello({ kind: "person", name: "Sam" }, null));
  await send(client.subscribe(BOARD));
  const edit = async (operations: BoardOperation[]) => {
    const reply = await send(client.command(BOARD, operations));
    assertEquals(reply.type, "done", JSON.stringify(reply));
    await send(Promise.resolve());
  };
  const undo = async () => {
    await send(client.history(BOARD, "undo"));
    await send(Promise.resolve());
  };
  return { actor, reported, edit, undo };
}

/**
 * The counts the saved history of `board` gives its newest change.
 */
function countsInHistory(board: Board): ChangeCounts | undefined {
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const index = new ReplayIndex();
  while (!reader.done) for (const change of reader.read(500)) index.add(change);
  reader.free();
  return index.entries(0, 1000, null).at(-1)?.counts;
}

/**
 * Counts with only the numbers named, the rest zero.
 */
function counts(
  blocks: Partial<ChangeCounts["blocks"]>,
  connectors: Partial<ChangeCounts["connectors"]> = {},
): ChangeCounts {
  const none = noCounts();
  return {
    blocks: { ...none.blocks, ...blocks },
    connectors: { ...none.connectors, ...connectors },
  };
}

/**
 * The edit that adds a block.
 */
function add(id: string, kind: "note" | "frame" = "note", parent?: string): BoardOperation {
  const block = { id, kind, x: 0, y: 0, w: 320, h: 120 };
  return { action: "add", block: parent === undefined ? block : { ...block, parent } };
}

/**
 * The edit that joins two blocks.
 */
function join(id: string, from: string, to: string): BoardOperation {
  return { action: "connect", id, from, to };
}

/**
 * Two notes joined by a line.
 */
const JOINED = [add("a"), add("b"), join("line", "a", "b")];

/**
 * A frame holding two notes, and one note outside it.
 */
const FRAMED = [add("f", "frame"), add("a", "note", "f"), add("b", "note", "f"), add("c")];

/**
 * Each case: what the board held, the change, and what it counts as.
 */
const CASES: readonly (readonly [
  name: string,
  before: BoardOperation[],
  change: BoardOperation[],
  expected: ChangeCounts,
])[] = [
  ["adding blocks", [add("z")], [add("a"), add("b")], counts({ added: 2 })],
  [
    "adding into a frame leaves the frame out",
    FRAMED,
    [add("d", "note", "f")],
    counts({ added: 1 }),
  ],
  ["a move", JOINED, [{ action: "move", id: "a", x: 50, y: 60 }], counts({ changed: 1 })],
  ["typing", JOINED, [{ action: "insert", id: "a", at: 0, text: "Hi" }], counts({ changed: 1 })],
  ["removing a block", FRAMED, [{ action: "remove", id: "c" }], counts({ removed: 1 })],
  [
    "removing a block takes its line",
    JOINED,
    [{ action: "remove", id: "a" }],
    counts({ removed: 1 }, { removed: 1 }),
  ],
  [
    "removing a frame lets its children go",
    FRAMED,
    [{ action: "remove", id: "f" }],
    counts({ removed: 1, changed: 2 }),
  ],
  ["drawing a line", [add("a"), add("b")], [join("line", "a", "b")], counts({}, { added: 1 })],
  ["removing a line", JOINED, [{ action: "disconnect", id: "line" }], counts({}, { removed: 1 })],
  ["turning a line round", JOINED, [{ action: "reverse", id: "line" }], counts({}, { changed: 1 })],
  [
    "locking a line",
    JOINED,
    [{ action: "lock", id: "line", locked: true, item: "connector" }],
    counts({}, { changed: 1 }),
  ],
  [
    "unlocking a line",
    [...JOINED, { action: "lock", id: "line", locked: true, item: "connector" }],
    [{ action: "lock", id: "line", locked: false, item: "connector" }],
    counts({}, { changed: 1 }),
  ],
  ["locking a block", JOINED, [{ action: "lock", id: "a", locked: true }], counts({ changed: 1 })],
  [
    "removing a block and adding it again under its id",
    [add("a"), add("b")],
    [{ action: "remove", id: "a" }, add("a")],
    counts({ changed: 1 }),
  ],
  [
    "adding a block and removing it in one change",
    [add("a")],
    [add("b"), { action: "move", id: "a", x: 9, y: 9 }, { action: "remove", id: "b" }],
    counts({ changed: 1 }),
  ],
  ["a new background", JOINED, [{ action: "background", name: "dark_gray" }], counts({})],
  [
    "all three at once",
    JOINED,
    [add("c"), { action: "move", id: "b", x: 9, y: 9 }, { action: "remove", id: "a" }],
    counts({ added: 1, changed: 1, removed: 1 }, { removed: 1 }),
  ],
];

for (const [name, before, change, expected] of CASES) {
  Deno.test(`change counts: ${name}, live and in history`, async () => {
    const { actor, reported, edit } = await setup();
    await edit(before);
    await edit(change);
    assertEquals(reported.length, 2);
    assertEquals(reported.at(-1)?.counts, expected, "as the board reported it");
    assertEquals(countsInHistory(actor.board), expected, "as the history tells it");
  });
}

Deno.test("change counts: undoing a removal adds the block and its line again", async () => {
  const { actor, reported, edit, undo } = await setup();
  await edit(JOINED);
  await edit([{ action: "remove", id: "a" }]);
  await undo();
  const expected = counts({ added: 1 }, { added: 1 });
  assertEquals(reported.at(-1)?.counts, expected);
  assertEquals(countsInHistory(actor.board), expected);
});

Deno.test("hostile: blocks named after inherited properties are counted like any other", async () => {
  const { actor, reported, edit } = await setup();
  const ids = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
  await edit(ids.map((id) => add(id)));
  assertEquals(reported.at(-1)?.counts, counts({ added: ids.length }));
  await edit(ids.map((id) => ({ action: "remove", id })));
  assertEquals(reported.at(-1)?.counts, counts({ removed: ids.length }));
  assertEquals(countsInHistory(actor.board), counts({ removed: ids.length }));
});

/**
 * A change read from history that touched `blocks`, every other field empty.
 */
function changeTouching(blocks: HistoryChange["blocks"]): HistoryChange {
  return {
    peer: "0",
    counter: 0,
    length: 0,
    time: 0,
    message: null,
    blocks,
    texts: new Map(),
    connectors: new Map(),
  };
}

Deno.test("change counts: history that says a block is gone twice counts it once", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  board.commit();
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const made = reader.read(500).findLast((change) => change.blocks.has("a"));
  reader.free();
  const block = present(made?.blocks.get("a") ?? undefined, "the block as history holds it");
  const index = new ReplayIndex();
  // An hour of a thinned board that only its last change speaks for touches nothing at first.
  index.add(changeTouching(new Map()));
  index.add(changeTouching(new Map([["a", block]])));
  index.add(changeTouching(new Map([["a", null]])));
  index.add(changeTouching(new Map([["a", null], ["never", null]])));
  index.add(changeTouching(new Map([["a", block]])));
  assertEquals(index.entries(0, 100, null).map((entry) => entry.counts), [
    counts({}),
    counts({ added: 1 }),
    counts({ removed: 1 }),
    counts({}),
    counts({ added: 1 }),
  ]);
});
