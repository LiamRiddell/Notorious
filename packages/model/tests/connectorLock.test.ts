/**
 * @module
 * The lock a connector stores (#1099, ADR-0300): a line locks and unlocks naming who locked it, a
 * stored owner that is no owner reads as a lock nobody is named for, the lock rule refuses every
 * change to a locked line (its ends, bends, labels, style, stacking, reversal and removal) and the
 * removal of a block a locked line is attached to, and lets through a locked block's free lines
 * and a locked line's free blocks. JSON Canvas and Markdown keep the lock, and schema 40 brings it.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { BoardOperation } from "@notorious/protocol";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  boardToMarkdown,
  CrdtDocument,
  importJsonCanvas,
  type LockLookup,
  lockRefusal,
} from "../module.ts";
import { LoroMap } from "loro-crdt";
import { loroOf } from "../src/crdt.ts";

const ANA = Object.freeze({ kind: "person", name: "Ana" } as const);
const AGENT = Object.freeze({ kind: "agent", name: "Research agent" } as const);

/**
 * Two notes joined by the line c1, and a third note with a free line c2 to the first.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 300, h: 200, title: "Start" });
  made.addBlock({ id: "n2", kind: "note", x: 600, y: 0, w: 300, h: 200, title: "End" });
  made.addBlock({ id: "n3", kind: "note", x: 0, y: 600, w: 300, h: 200 });
  made.addConnector("c1", "n1", "n2", "goes to");
  made.addConnector("c2", "n3", "n1");
  made.commit();
  return made;
}

/**
 * The lock rule's view of a board, as it is.
 */
function lookupOf(source: Board): LockLookup {
  return {
    lockOf: (id) => source.lockOf(id),
    connectorLockOf: (id) => source.connectorLockOf(id),
    lockedLineOn: (id) => source.connectorsTouching(id).find((line) => line.locked === true)?.id,
    parentOf: (id) => source.parentOf(id),
    placeOf: (id) => source.placeOf(id),
  };
}

/**
 * What the lock rule answers for one edit by `writer`.
 */
function refusalOf(
  source: Board,
  operation: BoardOperation,
  writer: { readonly kind: "person" | "agent"; readonly name: string } = ANA,
): string | null {
  return lockRefusal(operation, 0, writer, new Map(), lookupOf(source))?.code ?? null;
}

Deno.test("connector lock: a line locks and unlocks, naming who locked it", () => {
  const made = board();
  assertEquals(made.connectorLockOf("c1"), { locked: false, by: null });
  made.setConnectorLocked("c1", true, ANA);
  assertEquals(made.connectorLockOf("c1"), { locked: true, by: ANA });
  assertEquals(made.connector("c1")?.locked, true);
  assertEquals(made.connector("c1")?.lockedBy, ANA);
  assertEquals(made.connector("c2")?.locked, undefined);
  assertEquals(made.lockedConnectors(), ["c1"]);
  made.setConnectorLocked("c1", false, ANA);
  assertEquals(made.connector("c1")?.locked, undefined);
  assertEquals(made.connector("c1")?.lockedBy, undefined);
  assertEquals(made.lockedConnectors(), []);
});

Deno.test("connector lock: a block's lock and a line's lock are separate", () => {
  const made = board();
  made.setLocked("n1", true, ANA);
  assertEquals(made.connectorLockOf("c1")?.locked, false);
  assertEquals(made.connectorLockOf("c2")?.locked, false);
  made.setConnectorLocked("c1", true, ANA);
  assertEquals(made.lockOf("n2")?.locked, false);
  assertEquals(made.lockedBlocks(), ["n1"]);
});

Deno.test("connector lock: a line that is not there is refused, as is an owner that is no owner", () => {
  const made = board();
  const missing = assertThrows(() => made.setConnectorLocked("nope", true, ANA), BoardError);
  assertEquals(missing.problem, "missing");
  // A block's id names no line.
  assertEquals(
    assertThrows(() => made.setConnectorLocked("n1", true, ANA), BoardError).problem,
    "missing",
  );
  // What a client sending JSON could send, which the types forbid.
  const lockWith = (...args: unknown[]) => Reflect.apply(made.setConnectorLocked, made, args);
  const owner = assertThrows(() => lockWith("c1", true, { kind: "robot", name: "x" }), BoardError);
  assertEquals(owner.problem, "bad_text");
  const flag = assertThrows(() => lockWith("c1", "yes", ANA), BoardError);
  assertEquals(flag.problem, "bad_number");
  assertEquals(made.connector("c1")?.locked, undefined);
});

Deno.test("connector lock: hostile ids and prototype words name nothing", async () => {
  const made = board();
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "../c1", "", "c1 ", "c".repeat(65)]) {
      assertEquals(made.connectorLockOf(word), undefined, word);
      assertThrows(() => made.setConnectorLocked(word, true, ANA), BoardError);
    }
    assertEquals(Reflect.apply(made.connectorLockOf, made, [5]), undefined);
  });
});

Deno.test("connector lock: a stored owner that is no owner reads as a lock nobody is named for", () => {
  const made = board();
  const stored = loroOf(made.document).getMap("connectors").get("c1");
  assert(stored instanceof LoroMap);
  const map = stored;
  map.set("locked", true);
  map.set("lockedBy", { kind: "robot", name: 5 });
  made.commit();
  assertEquals(made.connectorLockOf("c1"), { locked: true, by: null });
  assertEquals(made.connector("c1")?.locked, true);
  assertEquals(made.connector("c1")?.lockedBy, undefined);
  // A lock that is not exactly true is no lock.
  map.set("locked", "true");
  made.commit();
  assertEquals(made.connectorLockOf("c1")?.locked, false);
});

Deno.test("connector lock: two replicas locking and unlocking one line at once agree", () => {
  const first = board();
  const document = CrdtDocument.create();
  document.import(first.document.exportSince(null));
  const second = Board.open(document);
  first.setConnectorLocked("c1", true, ANA);
  first.commit();
  second.setConnectorLocked("c1", true, AGENT);
  second.commit();
  const left = first.document.exportSince(null);
  const right = second.document.exportSince(null);
  first.document.import(right);
  second.document.import(left);
  assertEquals(first.connectorLockOf("c1"), second.connectorLockOf("c1"));
  assertEquals(first.connectorLockOf("c1")?.locked, true);
});

Deno.test("connector lock rule: a locked line refuses every change to it", () => {
  const made = board();
  made.setConnectorLocked("c1", true, ANA);
  const refused: BoardOperation[] = [
    { action: "disconnect", id: "c1" },
    { action: "reconnect", id: "c1", end: "to", block: "n3" },
    { action: "reconnect", id: "c1", end: "from", point: { x: 5, y: 5 } },
    { action: "line", id: "c1", style: { shape: "straight" } },
    { action: "label", id: "c1", label: "l1", text: "x" },
    { action: "waypoints", id: "c1", points: [{ x: 1, y: 1 }] },
    { action: "reverse", id: "c1" },
    { action: "z", item: "connector", id: "c1", z: null },
  ];
  for (const operation of refused) {
    const refusal = lockRefusal(operation, 3, ANA, new Map(), lookupOf(made));
    assertEquals(refusal?.code, "locked_block", operation.action);
    assertEquals(refusal?.block, "c1");
    assert(refusal?.message.includes("Locked by Ana"), refusal?.message);
    assert(refusal?.message.includes("Unlock connector c1"), refusal?.message);
    assert(refusal?.message.includes("edit 4"), refusal?.message);
  }
});

Deno.test("connector lock rule: drawing a line and the lock edit itself are not refused", () => {
  const made = board();
  made.setConnectorLocked("c1", true, ANA);
  const connect: BoardOperation = { action: "connect", id: "c9", from: "n1", to: "n2" };
  assertEquals(refusalOf(made, connect), null);
  const lock: BoardOperation = { action: "lock", id: "c1", locked: true, item: "connector" };
  assertEquals(refusalOf(made, lock), null);
  assertEquals(refusalOf(made, { ...lock, locked: false }), null);
});

Deno.test("connector lock rule: a locked block with free lines and a locked line between free blocks both stand", () => {
  const made = board();
  made.setLocked("n1", true, ANA);
  // The lines at a locked block's ends are free to bend, restyle and remove.
  assertEquals(refusalOf(made, { action: "reverse", id: "c1" }), null);
  assertEquals(refusalOf(made, { action: "disconnect", id: "c2" }), null);
  made.setLocked("n1", false, ANA);
  made.setConnectorLocked("c1", true, ANA);
  // The blocks at a locked line's ends are free to move and resize.
  assertEquals(refusalOf(made, { action: "move", id: "n1", x: 9, y: 9 }), null);
  assertEquals(refusalOf(made, { action: "resize", id: "n2", w: 400, h: 300 }), null);
  // Another line on the same block is free.
  assertEquals(refusalOf(made, { action: "reverse", id: "c2" }), null);
});

Deno.test("connector lock rule: a block with a locked line attached cannot be removed", () => {
  const made = board();
  made.setConnectorLocked("c1", true, ANA);
  for (const id of ["n1", "n2"]) {
    const refusal = lockRefusal({ action: "remove", id }, 0, ANA, new Map(), lookupOf(made));
    assertEquals(refusal?.code, "locked_block", id);
    assert(refusal?.message.includes("c1"), refusal?.message);
  }
  // The block with only a free line goes, and the line goes with it.
  assertEquals(refusalOf(made, { action: "remove", id: "n3" }), null);
  made.setConnectorLocked("c1", false, ANA);
  assertEquals(refusalOf(made, { action: "remove", id: "n1" }), null);
});

Deno.test("connector lock rule: an agent may not unlock a person's lock on a line, only an agent's", () => {
  const made = board();
  made.setConnectorLocked("c1", true, ANA);
  made.setConnectorLocked("c2", true, AGENT);
  const unlock = (id: string) =>
    ({ action: "lock", id, locked: false, item: "connector" }) as const;
  assertEquals(refusalOf(made, unlock("c1"), AGENT), "not_allowed");
  assertEquals(refusalOf(made, unlock("c2"), AGENT), null);
  assertEquals(refusalOf(made, unlock("c1"), ANA), null);
  const message = lockRefusal(unlock("c1"), 0, AGENT, new Map(), lookupOf(made))?.message ?? "";
  assert(message.includes("connector c1"), message);
  // The same id without the item reads the block of that name, of which there is none.
  assertEquals(refusalOf(made, { action: "lock", id: "c1", locked: false }, AGENT), null);
});

Deno.test("connector lock: JSON Canvas keeps the lock and an import locks the line again", () => {
  const made = board();
  made.setConnectorLocked("c1", true, ANA);
  const exported = {
    name: "Board",
    blocks: [...made.blocks().values()],
    connectors: [...made.connectors().values()],
    results: new Map(),
  };
  const text = boardToJsonCanvas(exported);
  const edges: Array<{ id: string; notoriousLocked?: unknown }> = JSON.parse(text).edges;
  assertEquals(edges.find((edge) => edge.id === "c1")?.notoriousLocked, true);
  assertEquals(edges.find((edge) => edge.id === "c2")?.notoriousLocked, undefined);
  const result = importJsonCanvas(text);
  assert(result.ok);
  assertEquals(result.connectors.find((line) => line.edge === "c1")?.locked, true);
  assertEquals(result.connectors.find((line) => line.edge === "c2")?.locked, undefined);
});

Deno.test("connector lock: a file that says something else locks nothing", () => {
  const text = JSON.stringify({
    nodes: [
      { id: "a", type: "text", text: "A", x: 0, y: 0, width: 100, height: 50 },
      { id: "b", type: "text", text: "B", x: 300, y: 0, width: 100, height: 50 },
    ],
    edges: [
      { id: "e1", fromNode: "a", toNode: "b", notoriousLocked: "yes" },
      { id: "e2", fromNode: "a", toNode: "b", notoriousLocked: 1 },
      { id: "e3", fromNode: "a", toNode: "b", notoriousLocked: true },
    ],
  });
  const result = importJsonCanvas(text);
  assert(result.ok);
  assertEquals(result.connectors.map((line) => line.locked), [undefined, undefined, true]);
});

Deno.test("connector lock: the Markdown connections list marks a locked line, labeled or not", () => {
  const made = board();
  made.setConnectorLocked("c1", true, ANA);
  made.setConnectorLocked("c2", true, ANA);
  const files = boardToMarkdown({
    name: "Board",
    blocks: [...made.blocks().values()],
    connectors: [...made.connectors().values()],
    results: new Map(),
  });
  const connections = files.find((file) => file.name.startsWith("Connections"));
  assert(connections !== undefined);
  assert(connections.text.includes("Start → End (locked): goes to"), connections.text);
  assert(connections.text.includes("(locked)\n"), connections.text);
  made.setConnectorLocked("c2", false, ANA);
  const again = boardToMarkdown({
    name: "Board",
    blocks: [...made.blocks().values()],
    connectors: [...made.connectors().values()],
    results: new Map(),
  }).find((file) => file.name.startsWith("Connections"));
  assertEquals(again?.text.includes("n3"), false);
});
