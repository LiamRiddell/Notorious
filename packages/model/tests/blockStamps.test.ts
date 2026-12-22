/**
 * @module
 * Block stamps in the model (#227, ADR-0226): the server records who made a block and who last
 * changed it with `stampChange` and nothing else sets either; a block written before stamps has
 * none; a stored stamp that is malformed reads as none; a hostile writer, name or time is refused
 * by name and changes nothing; a copy never carries a stamp; and the step to schema 31 changes
 * nothing.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  CrdtDocument,
  fragmentOf,
  importJsonCanvas,
  plainFragmentSource,
  readFragment,
} from "../module.ts";
import { LoroMap } from "loro-crdt";
import { loroOf } from "../src/crdt.ts";
import { block as sampleBlock, boardOf } from "./kindSamples.ts";

/**
 * A board with a sticky `s` and a note `n`, neither stamped.
 */
function setup(): Board {
  const board = Board.create();
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Rail pass" });
  board.addBlock({ id: "n", kind: "note", x: 400, y: 0, w: 320, h: 180 });
  board.commit();
  return board;
}

/**
 * The map a block is stored in.
 */
function storedOf(board: Board, id: string): LoroMap {
  const stored = loroOf(board.document).getMap("blocks").get(id);
  assert(stored instanceof LoroMap);
  return stored;
}

/**
 * A document holding everything `board` does, as another replica starts.
 */
function documentCopy(board: Board): CrdtDocument {
  const copy = CrdtDocument.create();
  copy.import(board.document.exportSince(null));
  return copy;
}

const ANA = { kind: "person", name: "Ana" } as const;
const SCOUT = { kind: "agent", name: "Scout" } as const;

Deno.test("block stamps: a block written without stamps has none", () => {
  const board = setup();
  assertEquals(board.block("s")?.created, undefined);
  assertEquals(board.block("n")?.edited, undefined);
});

Deno.test("block stamps: making stamps both, a later change only edited", () => {
  const board = setup();
  board.stampChange("s", ANA, 1_000, true);
  board.commit();
  assertEquals(board.block("s")?.created, { ...ANA, at: 1_000 });
  assertEquals(board.block("s")?.edited, { ...ANA, at: 1_000 });
  board.stampChange("s", SCOUT, 2_000, false);
  board.commit();
  assertEquals(board.block("s")?.created, { ...ANA, at: 1_000 });
  assertEquals(board.block("s")?.edited, { ...SCOUT, at: 2_000 });
});

Deno.test("block stamps: a change to a block never made with a stamp leaves created empty", () => {
  const board = setup();
  board.stampChange("n", SCOUT, 5, false);
  board.commit();
  assertEquals(board.block("n")?.created, undefined);
  assertEquals(board.block("n")?.edited, { ...SCOUT, at: 5 });
});

Deno.test("block stamps: every kind takes a stamp, and a missing block is left alone", () => {
  const board = setup();
  board.stampChange("n", ANA, 0, true);
  assertEquals(board.block("n")?.created?.at, 0);
  board.stampChange("gone", ANA, 1, true);
  assertEquals(board.block("gone"), undefined);
});

Deno.test("block stamps: a bad writer, name or time is refused and changes nothing", () => {
  const board = setup();
  const bad: [unknown, unknown, number][] = [
    ["robot", "Ana", 1],
    ["person", 7, 1],
    ["person", "x".repeat(500), 1],
    ["person", "Ana", -1],
    ["person", "Ana", 1.5],
    ["person", "Ana", Number.NaN],
    ["person", "Ana", Number.POSITIVE_INFINITY],
    ["person", "Ana", Number.MAX_SAFE_INTEGER + 1],
    ["person", "a\ud800", 1],
  ];
  for (const [kind, name, at] of bad) {
    const error = assertThrows(
      () => Reflect.apply(board.stampChange, board, ["s", { kind, name }, at, true]),
      BoardError,
    );
    assertEquals(error.problem, "bad_text");
  }
  assertEquals(board.block("s")?.created, undefined);
  assertEquals(board.block("s")?.edited, undefined);
});

Deno.test("block stamps: negative zero reads as zero", () => {
  const board = setup();
  board.stampChange("s", ANA, -0, true);
  assert(Object.is(board.block("s")?.created?.at, 0));
});

Deno.test("block stamps: names that look odd are kept as the writer sent them", () => {
  const board = setup();
  for (const text of TEXT_EDGES) {
    if (text.length > 80 || !text.isWellFormed()) continue;
    board.stampChange("s", { kind: "person", name: text }, 1, true);
    assertEquals(board.block("s")?.created?.name, text);
  }
});

Deno.test("block stamps: prototype names as the writer stay values", async () => {
  const board = setup();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      board.stampChange("s", { kind: "person", name: word }, 1, true);
      assertEquals(board.block("s")?.edited?.name, word);
    }
    for (const word of PROTOTYPE_WORDS) {
      // A word that is no block is left alone or refused by name; it never reaches a property.
      try {
        board.stampChange(word, ANA, 1, true);
      } catch (error) {
        assert(error instanceof BoardError, word);
      }
      assertEquals(board.block(word), undefined, word);
    }
  });
});

Deno.test("block stamps: a stored stamp that is malformed reads as none", () => {
  const board = setup();
  const bad: unknown[] = [
    "Ana",
    7,
    true,
    [],
    {},
    { kind: "robot", name: "Ana", at: 1 },
    { kind: "person", name: "Ana" },
    { kind: "person", name: "Ana", at: -1 },
    { kind: "person", name: "Ana", at: 1.5 },
    { kind: "person", name: "Ana", at: "1" },
    { kind: "person", name: "x".repeat(500), at: 1 },
  ];
  for (const value of bad) {
    storedOf(board, "s").set("created", value);
    storedOf(board, "s").set("edited", value);
    board.commit();
    assertEquals(board.block("s")?.created, undefined, JSON.stringify(value));
    assertEquals(board.block("s")?.edited, undefined, JSON.stringify(value));
  }
});

Deno.test("block stamps: a copy of a block carries neither stamp", () => {
  const board = setup();
  board.stampChange("s", ANA, 9, true);
  board.commit();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s"], null);
  assert(made.ok);
  const wire = JSON.parse(JSON.stringify(made.fragment));
  assertEquals(wire.blocks[0].created, undefined);
  assertEquals(wire.blocks[0].edited, undefined);
  assert(readFragment(wire).ok);
});

Deno.test("block stamps: both stamps survive a replica's copy", () => {
  const board = setup();
  board.stampChange("s", SCOUT, 42, true);
  board.commit();
  const copy = Board.open(board.document);
  assertEquals(copy.block("s")?.created, { ...SCOUT, at: 42 });
});

Deno.test("block stamps: a clock that went backward never puts a change before the making", () => {
  const board = setup();
  board.stampChange("s", ANA, 10_000, true);
  board.stampChange("s", SCOUT, 4_000, false);
  board.commit();
  assertEquals(board.block("s")?.created, { ...ANA, at: 10_000 });
  assertEquals(board.block("s")?.edited, { ...SCOUT, at: 10_000 });
  // A clock that moves forward again is believed.
  board.stampChange("s", SCOUT, 12_000, false);
  assertEquals(board.block("s")?.edited?.at, 12_000);
});

Deno.test("block stamps: 15 writers stamping one block on 15 replicas settle on one stamp", () => {
  const first = setup();
  first.stampChange("s", ANA, 1, true);
  first.commit();
  const replicas = Array.from({ length: 15 }, (_, at) => {
    const copy = Board.open(documentCopy(first));
    copy.stampChange(
      "s",
      { kind: at % 2 === 0 ? "person" : "agent", name: `W${at}` },
      100 + at,
      false,
    );
    copy.commit();
    return copy;
  });
  for (const left of replicas) {
    for (const right of replicas) left.document.import(right.document.exportSince(null));
  }
  const settled = replicas[0]?.block("s")?.edited;
  assert(settled !== undefined && settled.name.startsWith("W"));
  for (const replica of replicas) {
    assertEquals(replica.block("s")?.edited, settled);
    assertEquals(replica.block("s")?.created, { ...ANA, at: 1 });
  }
});

Deno.test("block stamps: restoring puts both stamps back and refuses a bad one by name", () => {
  const board = setup();
  board.restoreStamps("s", { ...ANA, at: 5 }, { ...SCOUT, at: 9 });
  board.commit();
  assertEquals(board.block("s")?.created, { ...ANA, at: 5 });
  assertEquals(board.block("s")?.edited, { ...SCOUT, at: 9 });
  // Either may be left out, and a missing block is left alone.
  board.restoreStamps("n", undefined, { ...ANA, at: 7 });
  assertEquals(board.block("n")?.created, undefined);
  assertEquals(board.block("n")?.edited, { ...ANA, at: 7 });
  board.restoreStamps("gone", { ...ANA, at: 1 });
  const bad: unknown[] = [{ kind: "robot", name: "x", at: 1 }, { ...ANA, at: -4 }, "Ana", null];
  for (const value of bad) {
    const error = assertThrows(
      () => Reflect.apply(board.restoreStamps, board, ["s", value]),
      BoardError,
    );
    assertEquals(error.problem, "bad_text");
  }
  assertEquals(board.block("s")?.created, { ...ANA, at: 5 });
});

Deno.test("block stamps: JSON Canvas writes both stamps and an import ignores them", () => {
  const stamped = sampleBlock({
    id: "s1",
    kind: "sticky",
    text: "Rail pass",
    created: { ...SCOUT, at: 1_000 },
    edited: { ...ANA, at: 2_000 },
  });
  const file = boardToJsonCanvas(boardOf([stamped]));
  const parsed = JSON.parse(file);
  assertEquals(parsed.nodes[0].notoriousCreated, { ...SCOUT, at: 1_000 });
  assertEquals(parsed.nodes[0].notoriousEdited, { ...ANA, at: 2_000 });
  // A block with none writes neither key.
  const plain = JSON.parse(boardToJsonCanvas(boardOf([sampleBlock({ id: "s2", kind: "sticky" })])));
  assertEquals("notoriousCreated" in plain.nodes[0], false);
  // A file naming a stamp does not give the imported block one.
  const imported = importJsonCanvas(file);
  assert(imported.ok);
  assertEquals(Object.hasOwn(imported.blocks[0] ?? {}, "created"), false);
  assertEquals(Object.hasOwn(imported.blocks[0] ?? {}, "edited"), false);
});

Deno.test("block stamps: a stamper stamps as stampChange does, many blocks with one check (#1517)", () => {
  const board = setup();
  board.stampChange("s", ANA, 1_000, true);
  board.commit();
  const alone = setup();
  alone.stampChange("s", ANA, 1_000, true);
  alone.commit();
  const stamp = board.stamper(SCOUT, 2_000);
  stamp("s", false);
  stamp("n", true);
  board.commit();
  alone.stampChange("s", SCOUT, 2_000, false);
  alone.stampChange("n", SCOUT, 2_000, true);
  alone.commit();
  for (const id of ["s", "n"]) {
    assertEquals(board.block(id)?.created, alone.block(id)?.created, id);
    assertEquals(board.block(id)?.edited, alone.block(id)?.edited, id);
  }
  assertEquals(board.block("s")?.created, { ...ANA, at: 1_000 });
  assertEquals(board.block("s")?.edited, { ...SCOUT, at: 2_000 });
});

Deno.test("block stamps: a stamper checks only when a block is there, and refuses a bad writer by name", () => {
  const board = setup();
  const bad = board.stamper({ kind: "person", name: "x".repeat(500) }, 1);
  // No block, nothing checked, nothing refused.
  bad("gone", true);
  const error = assertThrows(() => bad("s", true), BoardError);
  assertEquals(error.problem, "bad_text");
  // The refusal repeats for every block rather than being remembered as checked.
  assertThrows(() => bad("n", true), BoardError);
  assertEquals(board.block("s")?.edited, undefined);
  assertEquals(board.block("n")?.created, undefined);
  const late = board.stamper(ANA, -1);
  late("gone", false);
  assertThrows(() => late("s", false), BoardError);
});

Deno.test("block stamps: a stamper never puts a change before the making, whatever the order", () => {
  const board = setup();
  board.stampChange("s", ANA, 9_000, true);
  board.commit();
  const stamp = board.stamper(SCOUT, 100);
  stamp("s", false);
  stamp("n", true);
  stamp("s", false);
  assertEquals(board.block("s")?.edited, { ...SCOUT, at: 9_000 });
  assertEquals(board.block("n")?.edited, { ...SCOUT, at: 100 });
});

Deno.test("block stamps: a stamper writes each block its own stamp object", () => {
  const board = setup();
  board.stampChange("s", ANA, 5_000, true);
  const stamp = board.stamper(SCOUT, 100);
  stamp("s", false);
  stamp("n", true);
  board.commit();
  assertEquals(board.block("s")?.created, { ...ANA, at: 5_000 });
  assertEquals(board.block("s")?.edited, { ...SCOUT, at: 5_000 });
  assertEquals(board.block("n")?.created, { ...SCOUT, at: 100 });
  assertEquals(board.block("n")?.edited, { ...SCOUT, at: 100 });
});

Deno.test("block stamps: hostile: a stamper over prototype names stays inside values", async () => {
  const board = setup();
  await expectPrototypeUntouched(() => {
    const stamp = board.stamper({ kind: "person", name: "__proto__" }, 1);
    stamp("s", true);
    for (const word of PROTOTYPE_WORDS) {
      try {
        stamp(word, true);
      } catch (error) {
        assert(error instanceof BoardError, word);
      }
      assertEquals(board.block(word), undefined, word);
    }
    assertEquals(board.block("s")?.edited?.name, "__proto__");
  });
});

Deno.test("block stamps: boundary: a stamper over a thousand blocks in one command stamps each once", () => {
  const board = Board.create();
  for (let index = 0; index < 1_000; index++) {
    board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 320, h: 180 });
  }
  board.commit();
  board.indexed(() => {
    const stamp = board.stamper(ANA, 77);
    for (let index = 0; index < 1_000; index++) stamp(`n${index}`, index % 2 === 0);
  });
  board.commit();
  assertEquals(board.block("n0")?.created, { ...ANA, at: 77 });
  assertEquals(board.block("n1")?.created, undefined);
  assertEquals(board.block("n999")?.edited, { ...ANA, at: 77 });
});
