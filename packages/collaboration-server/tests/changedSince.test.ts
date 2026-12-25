/**
 * @module
 * What others changed since a point, as rows (changedSince.ts, #4327, ADR-0712). Ordinary: one row
 * for each writer and block, what each says happened, the newest reason, paging. Boundary: ten
 * thousand moved blocks, a change past the size the refresh reader takes, a change that arrives
 * late. Every change nobody signed is made here by the code that writes it, never by hand: a
 * refused command and vote, migrations and plugin migrations that work and that throw, a rebase.
 * Hostile: look-alike messages, unreadable messages, and points the board does not hold.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertNotEquals, assertThrows } from "@std/assert";
import {
  type BlockInput,
  Board,
  BOARD_MIGRATIONS,
  BOARD_SCHEMA,
  boardChangesSince,
  boardVersion,
  CrdtDocument,
  migrateBoard,
  migratePlugins,
  type Migration,
  type PluginStep,
  rebaseBoardEdits,
} from "@notorious/model";
import { BLOCK_KINDS, type BlockKind, type BoardOperation } from "@notorious/protocol";
import { changedSince } from "../src/changedSince.ts";
import { CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import {
  added,
  ANA,
  cutsInHalf,
  Device,
  FACE,
  lines,
  RESEARCH,
  SAM,
} from "./changedSinceBoards.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";
import { VOTE_REGISTRY } from "./voteStandIns.ts";

/**
 * A board of three stickies and a note that starts with an emoji, made by Sam.
 */
function plan(replica?: string): Device {
  return Device.create([
    added("a", 0, "first", "sticky"),
    added("b", 300, "second", "sticky"),
    added("c", 600, "third", "sticky"),
    added("face", 900, `${FACE} hello`),
  ], replica);
}

function move(id: string, x: number): BoardOperation {
  return { action: "move", id, x, y: 40 };
}

function type(id: string, text = "typed "): BoardOperation {
  return { action: "insert", id, at: 0, text };
}

Deno.test("changedSince: five edits of one sticky are one row, with the time and note of the last", () => {
  const device = plan();
  const point = device.point();
  device.by(RESEARCH, [type("a")], { note: "a first reason" });
  for (let edit = 0; edit < 3; edit++) device.by(RESEARCH, [type("a")]);
  device.by(RESEARCH, [move("b", 5)], { note: "about another sticky" });
  device.by(RESEARCH, [type("a")], { note: "a newer reason" });
  device.by(RESEARCH, [type("a")]);
  const page = device.since(point);
  assertEquals(lines(page), ["Research: a changed", "Research: b moved"]);
  const [row] = page.rows;
  assert(row !== undefined);
  assertEquals(row.id, "block:a:agent:Research");
  assertEquals(
    row.note,
    "a newer reason",
    "a later edit without a reason keeps the last one given",
  );
  assertEquals(row.at, device.board.document.changes().at(-1)?.time);
  assertEquals(page.writers, [{ writer: RESEARCH, rows: 2 }]);
  assertEquals([page.total, page.unplaced], [2, 0]);
});

Deno.test("changedSince: each thing done to a block or line has its own exact words", () => {
  const device = plan();
  const point = device.point();
  device.by(RESEARCH, [added("new", 5, "made", "sticky")]);
  device.by(RESEARCH, [move("a", 10)]);
  device.by(RESEARCH, [type("b")]);
  device.by(RESEARCH, [{ action: "remove", id: "c" }]);
  device.by(RESEARCH, [{ action: "connect", id: "l", from: "a", to: "b", label: "" }]);
  device.by(RESEARCH, [{ action: "resize", id: "face", w: 300, h: 300 }]);
  assertEquals(lines(device.since(point)), [
    "Research: face changed",
    "Research: l added",
    "Research: c removed",
    "Research: b changed",
    "Research: a moved",
    "Research: new added",
  ]);
  device.by(RESEARCH, [type("new"), move("new", 90)]);
  device.by(RESEARCH, [move("b", 90)]);
  const page = device.since(point);
  assertEquals(lines(page).slice(0, 2), ["Research: b changed and moved", "Research: new added"]);
  assertEquals(page.rows.find(({ item }) => item === "l")?.of, "connector");
});

Deno.test("changedSince: a move to the same place writes only a stamp, and gives no row", () => {
  const device = plan();
  const point = device.point();
  const changes = device.board.document.changeCount();
  device.by(RESEARCH, [{ action: "move", id: "a", x: 0, y: 0 }]);
  assert(device.board.document.changeCount() > changes, "the stamp was written");
  assertEquals(device.since(point).rows, []);
});

Deno.test("changedSince: an undo lists only what the board still shows was done", () => {
  const device = plan();
  const point = device.point();
  const undoAdd = device.by(RESEARCH, [added("new")]);
  device.by(RESEARCH, undoAdd, { restoring: true });
  assertEquals(device.since(point).rows, []);
  const undoRemove = device.by(RESEARCH, [{ action: "remove", id: "a" }]);
  assertEquals(lines(device.since(point)), ["Research: a removed"]);
  device.by(ANA, undoRemove, { restoring: true });
  assertEquals(lines(device.since(point)), ["Ana: a changed", "Research: a changed"]);
});

/**
 * What a block of a kind can't be added without.
 */
const NEEDED: { readonly [K in BlockKind]?: Partial<BlockInput> } = {
  boardLink: { target: "01JB8Q00000000000000000BGT" },
  stroke: { points: [0, 10, 0.5, 20, 0, 0.8] },
  image: { image: { asset: `${"ab".repeat(32)}.png`, width: 40, height: 30 } },
  linkCard: { href: "https://example.com/ferry" },
  stamp: { style: { stamp: "heart" } },
};

Deno.test("changedSince: a move of any kind of block is only a move", () => {
  for (const kind of BLOCK_KINDS) {
    const board = Board.create();
    board.addBlock({ id: "a", kind, x: 0, y: 0, w: 100, h: 100, ...NEEDED[kind] });
    // A group is as big as what is in it, moves with it, and is taken away once empty.
    const inGroup = kind === "group" ? ["one", "two"] : [];
    for (const id of inGroup) {
      board.addBlock({ id, kind: "note", x: 0, y: 0, w: 100, h: 100, parent: "a" });
    }
    board.commit("made");
    const device = new Device(board);
    const point = device.point();
    device.by(RESEARCH, ["a", ...inGroup].map((id) => move(id, 70)));
    const row = device.since(point).rows.find(({ item }) => item === "a");
    assertEquals(row?.kinds, ["moved"], kind);
  }
});

Deno.test("changedSince: the caller's own rows are left out by exact kind and name", () => {
  const device = plan();
  const point = device.point();
  device.by(SAM, [move("a", 10)]);
  device.by({ kind: "agent", name: "Sam" }, [move("b", 10)]);
  device.by({ kind: "person", name: "sam" }, [move("c", 10)]);
  assertEquals(lines(device.since(point)), ["sam: c moved", "Sam: b moved"]);
  // What the caller did still decides what is there: a block Sam added and Ana typed in.
  device.by(SAM, [added("mine")]);
  device.by(ANA, [type("mine")]);
  device.by(SAM, [{ action: "remove", id: "a" }]);
  assertEquals(lines(device.since(point))[0], "Ana: mine changed");
  device.by(SAM, [{ action: "remove", id: "mine" }]);
  assertEquals(lines(device.since(point)), ["sam: c moved", "Sam: b moved"]);
});

Deno.test("changedSince: an edit of a sticky another writer removed is still listed", () => {
  const device = plan();
  const point = device.point();
  device.by(ANA, [type("a")]);
  device.by(RESEARCH, [{ action: "remove", id: "a" }]);
  assertEquals(lines(device.since(point)), ["Research: a removed", "Ana: a changed"]);
});

Deno.test("changedSince: a late edit of a sticky already gone at the point is shown, not hidden", () => {
  const device = plan();
  const offline = device.copy();
  device.by(SAM, [{ action: "remove", id: "a" }]);
  const point = device.point();
  offline.by(ANA, [type("a")]);
  device.takeFrom(offline);
  assertEquals(device.board.blocks().has("a"), false);
  assertEquals(lines(device.since(point)), ["Ana: a changed"]);
});

Deno.test("changedSince: a line drawn to a block another device removed is listed on every page", () => {
  const device = plan();
  const offline = device.copy();
  const point = device.point();
  device.by(RESEARCH, [{ action: "remove", id: "b" }]);
  offline.by(ANA, [{ action: "connect", id: "late", from: "a", to: "b" }]);
  device.takeFrom(offline);
  assertEquals(device.board.connector("late"), undefined);
  const first = device.since(point);
  assertEquals(lines(first).sort(), ["Ana: late added", "Research: b removed"]);
  device.by(ANA, [move("a", 900)]);
  assertEquals(device.since(point, SAM, { until: first.point }).rows, first.rows);
});

Deno.test("changedSince: a change made before the point and synced after it is listed", () => {
  const device = plan();
  const offline = device.copy();
  offline.by(ANA, [move("a", 77)]);
  for (let edit = 0; edit < 9; edit++) device.by(SAM, [type("b")]);
  const point = device.point();
  device.takeFrom(offline);
  const answered = device.board.document.changes();
  assertNotEquals(answered.at(-1)?.message?.includes("Ana"), true, "it applies before the point");
  assertEquals(lines(device.since(point)), ["Ana: a moved"]);
});

Deno.test("changedSince: a removal that lost to a newer write says changed, for the sticky is there", () => {
  const device = plan();
  const offline = device.copy();
  offline.by(ANA, [{ action: "remove", id: "a" }]);
  const undo = device.by(SAM, [{ action: "remove", id: "a" }]);
  device.by(SAM, undo, { restoring: true });
  const point = device.point();
  device.takeFrom(offline);
  assert(device.board.block("a") !== undefined, "Sam's newer write won");
  assertEquals(lines(device.since(point)), ["Ana: a changed"]);
});

Deno.test("changedSince: a removal is listed when two devices each put the sticky back", () => {
  const device = plan();
  const undo = device.by(SAM, [{ action: "remove", id: "a" }]);
  const other = device.copy();
  device.by(SAM, undo, { restoring: true });
  const point = device.point();
  other.by(ANA, undo, { restoring: true });
  other.by(ANA, [{ action: "remove", id: "a" }]);
  device.takeFrom(other);
  assertEquals(device.board.block("a"), undefined);
  assertEquals(
    device.since(point).rows.length,
    1,
    "the sticky Sam saw is gone, and the list says so",
  );
});

Deno.test("changedSince: pages hold each row once while the board is written to between them", () => {
  const device = plan();
  const point = device.point();
  for (const id of ["a", "b", "c", "face"]) device.by(RESEARCH, [move(id, 11)]);
  const first = device.since(point, SAM, { count: 3 });
  device.by(ANA, [move("a", 500)]);
  device.by(RESEARCH, [{ action: "remove", id: "face" }]);
  const second = device.since(point, SAM, { from: 3, count: 3, until: first.point });
  assertEquals([...lines(first), ...lines(second)], [
    "Research: face moved",
    "Research: c moved",
    "Research: b moved",
    "Research: a moved",
  ]);
  assertEquals([first.total, second.total], [4, 4]);
  assertEquals(second.point, first.point);
  const past = device.since(point, SAM, { from: 4, until: first.point });
  assertEquals([past.rows.length, past.total], [0, 4]);
});

Deno.test("changedSince: no point answers the present one and no rows", () => {
  const device = plan();
  const question = { until: null, taken: 1234, self: SAM, from: 0, count: 200 };
  const answer = changedSince(device.board.document, { ...question, point: null });
  const point = { heads: device.board.document.frontiers(), at: 1234 };
  assertEquals(answer, { rows: [], total: 0, writers: [], point, unplaced: 0 });
  assertEquals(device.since(point).rows, []);
});

Deno.test("changedSince: a point the board does not hold is named, never an empty list", () => {
  const device = plan();
  const other = plan();
  other.by(SAM, [move("a", 1)]);
  const question = { until: null, taken: 1, self: SAM, from: 0, count: 200 };
  const ask = (point: { heads: string[]; at: number }) =>
    changedSince(device.board.document, { ...question, point });
  assertEquals(ask({ heads: other.board.document.frontiers(), at: 1 }), "unknown");
  const [head = ""] = device.board.document.frontiers();
  assertEquals(ask({ heads: [`4294967296@${head.split("@")[1]}`], at: 1 }), "unknown");
  const held = device.point();
  assertEquals(
    changedSince(device.board.document, { ...question, point: held, until: other.point() }),
    "unknown",
  );
  device.by(RESEARCH, [move("a", 9)]);
  const thinned = CrdtDocument.create();
  const cut = boardVersion(device.board.document);
  device.by(RESEARCH, [move("b", 9)]);
  thinned.import(device.board.document.exportThinnedSnapshot(cut));
  assertEquals(changedSince(thinned, { ...question, point: held }), "older");
});

Deno.test("changedSince: ten thousand moved blocks are ten thousand rows, and paging reaches the last", () => {
  const ids = Array.from({ length: 10_000 }, (_, index) => `n${index}`);
  const board = Board.create();
  for (const id of ids) board.addBlock({ id, kind: "note", x: 0, y: 0, w: 10, h: 10 });
  board.commit("made");
  const device = new Device(board);
  const point = device.point();
  const version = boardVersion(board.document);
  for (let from = 0; from < ids.length; from += 500) {
    device.by(RESEARCH, ids.slice(from, from + 500).map((id) => move(id, 50)));
  }
  const page = device.since(point);
  assertEquals([page.rows.length, page.total, page.unplaced], [200, 10_000, 0]);
  assert(page.rows.every(({ kinds }) => kinds.join() === "moved"));
  const last = device.since(point, SAM, { from: 9_999, until: page.point });
  assertEquals(last.rows.length, 1);
  assertEquals(
    boardChangesSince(board.document, version),
    null,
    "the refresh reader's limit stays",
  );
});

Deno.test("changedSince: a very long typed text is one row", () => {
  const device = plan();
  const point = device.point();
  for (let run = 0; run < 5; run++) device.by(RESEARCH, [type("face", "x".repeat(90_000))]);
  assertEquals(lines(device.since(point)), ["Research: face changed"]);
});

Deno.test("changedSince: a command refused halfway leaves no row, and hides nothing else", () => {
  for (const first of [move("a", 9), added("new"), { action: "remove", id: "a" } as const]) {
    const device = plan();
    const point = device.point();
    const changes = device.board.document.changeCount();
    assertThrows(() => device.by(RESEARCH, [first, cutsInHalf("face")]));
    assert(device.board.document.changeCount() > changes, "the edits and their undo are history");
    assertEquals(device.since(point).rows, [], first.action);
  }
  const device = plan();
  const point = device.point();
  device.by(RESEARCH, [move("a", 9)]);
  device.by(ANA, [type("b")]);
  assertThrows(() => device.by(RESEARCH, [move("c", 9), cutsInHalf("face")]));
  assertEquals(lines(device.since(point)), ["Ana: b changed", "Research: a moved"]);
});

Deno.test("changedSince: a vote refused halfway leaves no row, and a counted vote is a change", async () => {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE, registry: VOTE_REGISTRY });
  const device = plan();
  const { board } = device;
  server.openBoard("01JB8Q00000000000000000BRD", board);
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  const step = async <Answer>(answer: Promise<Answer>): Promise<Answer> => {
    await settle();
    clock.advance(20);
    await settle();
    return await answer;
  };
  await step(client.hello(ANA));
  await step(client.subscribe("01JB8Q00000000000000000BRD"));
  const vote = (command: string, input: unknown = {}) =>
    step(client.select("01JB8Q00000000000000000BRD", `board.vote.${command}`, input));
  const run = async () => {
    await vote("start");
    await vote("place", { id: "a" });
    await vote("place", { id: "b" });
    return await vote("end");
  };
  const point = device.point();
  // The disk or the model can fail on any count, so the second one written fails here.
  const setVotes = board.setVotes.bind(board);
  let written = 0;
  board.setVotes = (id, votes) => {
    written += 1;
    if (written === 2) throw new RangeError("the second count failed");
    setVotes(id, votes);
  };
  await run().catch(() => null);
  board.setVotes = setVotes;
  assertEquals(written, 2);
  const messages = board.document.changes().map(({ message }) => message);
  assertEquals(messages.at(-1), "reverted: a refused vote");
  assertEquals(device.since(point).rows, []);
  await vote("end");
  await vote("cancel");
  await run();
  assertEquals(lines(device.since(point)).sort(), ["Ana: a changed", "Ana: b changed"]);
});

/**
 * A step to the schema after this build's that moves every block, then throws if told to.
 */
function boardStep(fails: boolean): Migration {
  return {
    from: BOARD_SCHEMA,
    describe: "move every block",
    apply: (root) => {
      const boxes = root.map("boxes");
      for (const [key] of boxes.entries()) if (!key.endsWith(".s")) boxes.set(key, [7, 7]);
      if (fails) throw new TypeError("half way");
    },
  };
}

function pluginStep(fails: boolean): PluginStep {
  return {
    plugin: "tables",
    from: 1,
    describe: "tables 1 to 2",
    migrate: (view) => {
      for (const block of view.items("blocks")) block.setDefault("tables.step", true);
      if (fails) throw new TypeError("half way");
    },
  };
}

Deno.test("changedSince: making a board and migrating it or a plugin's data is nobody's change", () => {
  // Each run is under the start of the message it has to leave last on the board.
  const runs: Record<string, (document: CrdtDocument) => void> = {
    "board.migrated:": (document) =>
      void migrateBoard(document, [...BOARD_MIGRATIONS, boardStep(false)], BOARD_SCHEMA + 1),
    "plugin.tables:1->2": (document) =>
      void migratePlugins(document, new Set(["tables"]), {
        steps: [pluginStep(false)],
        targets: new Map([["tables", 2]]),
      }),
    "plugin.tables.reverted": (document) =>
      void migratePlugins(document, new Set(["tables"]), {
        steps: [pluginStep(true)],
        targets: new Map([["tables", 2]]),
      }),
  };
  for (const [message, run] of Object.entries(runs)) {
    const device = plan();
    device.by(RESEARCH, [move("a", 1)]);
    const point = device.point();
    device.by(RESEARCH, [move("b", 1)]);
    run(device.board.document);
    const last = device.board.document.changes().at(-1)?.message ?? "";
    assert(last.startsWith(message), `${message} was written, not ${last}`);
    assertEquals(lines(device.since(point)), ["Research: b moved"], message);
  }
});

Deno.test("changedSince: held edits a rebase brought over are listed with no writer", () => {
  const first = plan("01JB8Q00000000000000000AAA");
  const held = first.copy("01JB8Q00000000000000000BBB");
  const vault = first.copy("01JB8Q00000000000000000CCC");
  const base = held.board.document.version();
  held.by(ANA, [move("a", 44), { action: "insert", id: "b", at: 0, text: "held " }]);
  vault.by(SAM, [type("b", "vault ")]);
  const point = vault.point();
  const state = vault.board.document.exportSince(null);
  const rebased = rebaseBoardEdits(
    held.board.document,
    base,
    state,
    "01JB8Q00000000000000000BBB",
  );
  assert(rebased !== null);
  const device = new Device(Board.open(rebased.document));
  const messages = new Set(rebased.document.changes().map(({ message }) => message));
  assert(messages.has("board.rebase") && messages.has("board.rebase.conflict"));
  assertEquals(lines(device.since(point)).sort(), ["nobody: a moved", "nobody: b-copy1 added"]);
  assertEquals(device.since(point).writers, [{ writer: null, rows: 2 }]);
});

Deno.test("changedSince: a change whose message this list does not know is listed, not hidden", () => {
  // Each is one step from a message the list leaves out, or a signature that names no writer.
  const near = [
    "reverted: a refused commander",
    " reverted: a refused command",
    "reverted: a refused vote\n",
    "board.migrated.reverted.",
    "plugin..reverted",
    "plugin.tables:1->",
    "board.created2",
    "__proto__",
    '{"author":{"kind":"person"}}',
    '{"author":{"kind":"root","name":"Sam"}}',
    '{"__proto__":{"author":{"kind":"person","name":"Sam"}}}',
    "{",
  ];
  for (const message of near) {
    const device = plan();
    const point = device.point();
    device.board.moveBlock("a", 3, 3);
    device.board.commit(message);
    const page = device.since(point);
    assertEquals(lines(page), ["nobody: a moved"], message);
    assertEquals([page.rows[0]?.id, page.rows[0]?.note], ["block:a:", null], message);
  }
  const device = plan();
  const point = device.point();
  device.board.moveBlock("a", 3, 3);
  device.board.commit();
  assertEquals(lines(device.since(point)), ["nobody: a moved"], "no message at all");
});
