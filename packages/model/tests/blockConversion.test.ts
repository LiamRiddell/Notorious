/**
 * @module
 * Changing a sticky, a text block or a note into another of the three, in the model (#173,
 * ADR-0225): `conversionProblem` names what does not fit the new kind; `carryStyle` keeps what the
 * new kind takes, sets aside what it does not under the kind it left, and restores what was set
 * aside under the kind it enters; `Board.convertBlock` flips the kind in place, keeping id, place,
 * text and connectors. Hostile: kinds that do not convert, prototype words, a hidden field that is
 * not JSON, is too long or names fields it should not.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardError } from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import {
  carryStyle,
  conversionProblem,
  CONVERTIBLE_KINDS,
  isConvertibleKind,
  kindProblem,
  readKept,
  type StoredStyleValue,
} from "../src/blocks/conversion.ts";
import type { Block } from "../src/blocks/block.ts";
import { STYLE_FIELDS, type StyleField } from "@notorious/protocol";

/**
 * A block of `kind` with the fields given over plain defaults.
 */
function block(kind: Block["kind"], fields: Partial<Block> = {}): Block {
  return {
    id: "b",
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    collapsed: false,
    parent: null,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    ...fields,
  };
}

/**
 * Stored style fields as the map `carryStyle` reads.
 */
function stored(fields: Record<string, StoredStyleValue>): Map<StyleField, StoredStyleValue> {
  const map = new Map<StyleField, StoredStyleValue>();
  for (const field of STYLE_FIELDS) {
    const value = Object.hasOwn(fields, field) ? fields[field] : undefined;
    if (value !== undefined) map.set(field, value);
  }
  return map;
}

Deno.test("convertible kinds: exactly a sticky, a text block and a note, looked up in the list", () => {
  assertEquals([...CONVERTIBLE_KINDS], ["sticky", "textBlock", "note"]);
  for (const kind of CONVERTIBLE_KINDS) assert(isConvertibleKind(kind));
  for (const kind of ["frame", "shape", "image", "group", "stroke", "boardLink", "", undefined]) {
    assertEquals(isConvertibleKind(kind), false, String(kind));
  }
  for (const word of PROTOTYPE_WORDS) assertEquals(isConvertibleKind(word), false, word);
});

Deno.test("conversion problem: a block that fits the new kind has none", () => {
  assertEquals(conversionProblem(block("sticky", { text: "hello" }), "textBlock"), null);
  assertEquals(conversionProblem(block("note", { title: "Plan" }), "sticky"), null);
  assertEquals(conversionProblem(block("textBlock", { rotation: 0 }), "note"), null);
});

Deno.test("conversion problem: each thing the new kind cannot hold is named", () => {
  const note = block("note", { title: "Plan" });
  assert(conversionProblem(note, "textBlock")?.startsWith("title:"));
  const turned = block("textBlock", { rotation: 30 });
  assert(conversionProblem(turned, "sticky")?.startsWith("rotation:"));
  const tagged = block("sticky", { tags: ["t1"] });
  assert(conversionProblem(tagged, "note")?.startsWith("tags:"));
  const folded = block("sticky", { collapsed: true });
  assert(conversionProblem(folded, "textBlock")?.startsWith("collapsed:"));
  const marked = block("textBlock", {
    text: "hello",
    marks: [{ from: 0, to: 5, mark: "highlight", value: "#ffee00" }],
  });
  assert(conversionProblem(marked, "sticky")?.startsWith("marks:"));
  assert(conversionProblem(marked, "note")?.startsWith("marks:"));
  const listed = block("textBlock", { text: "a\nb", lines: [{ line: 0, list: "bullet" }] });
  assert(conversionProblem(listed, "sticky")?.startsWith("lines:"));
  assertEquals(conversionProblem(listed, "textBlock"), null);
});

Deno.test("conversion problem: a kind that does not convert is named, whichever end it is", () => {
  assertEquals(
    conversionProblem(block("frame"), "note"),
    "a frame cannot be converted; only a sticky, a text block and a note convert",
  );
  assertEquals(
    conversionProblem(block("note"), "boardLink"),
    "a board link cannot be converted; only a sticky, a text block and a note convert",
  );
  assertEquals(
    kindProblem("sticky", "linkCard"),
    "a link card cannot be converted; only a sticky, a text block and a note convert",
  );
  // A name that is no kind at all gets a plain noun, never a crash.
  const odd = Reflect.apply(kindProblem, undefined, ["sticky", "__proto__"]);
  assert(String(odd).startsWith("this block cannot"));
});

Deno.test("carry style: what the new kind takes stays, what it does not is set aside under the old kind", () => {
  const carry = carryStyle(
    stored({ fill: "orange", fontFamily: "serif", showAuthor: true }),
    "sticky",
    "textBlock",
    undefined,
  );
  // A text block takes a font and not a sticky's fill or author toggle.
  assertEquals([...carry.drop].sort(), ["fill", "showAuthor"]);
  assertEquals(carry.restore.size, 0);
  assertEquals(readKept(carry.kept).get("sticky"), stored({ fill: "orange", showAuthor: true }));
});

Deno.test("carry style: going back restores what was set aside, and clears it", () => {
  const away = carryStyle(stored({ fill: "orange" }), "sticky", "textBlock", undefined);
  const back = carryStyle(stored({}), "textBlock", "sticky", away.kept);
  assertEquals([...back.restore], [["fill", "orange"]]);
  assertEquals(back.kept, null);
});

Deno.test("carry style: a field set on the block now is not overwritten by what was kept", () => {
  const kept = JSON.stringify({ sticky: { fontFamily: "mono" } });
  const carry = carryStyle(stored({ fontFamily: "serif" }), "textBlock", "sticky", kept);
  assertEquals(carry.restore.size, 0);
});

Deno.test("carry style: what is kept under three kinds stays apart", () => {
  const first = carryStyle(stored({ fill: "orange" }), "sticky", "textBlock", undefined);
  const second = carryStyle(stored({ widthMode: "fixed" }), "textBlock", "note", first.kept);
  const kept = readKept(second.kept);
  assertEquals(kept.get("sticky"), stored({ fill: "orange" }));
  assertEquals(kept.get("textBlock"), stored({ widthMode: "fixed" }));
});

Deno.test("kept style: hostile text reads as nothing kept", () => {
  const hostile: unknown[] = [
    undefined,
    null,
    42,
    "",
    "not json",
    "[]",
    "null",
    '"x"',
    "{".repeat(10_000),
    "x".repeat(100_000),
    JSON.stringify({ frame: { fill: "red" } }),
    JSON.stringify({ sticky: "fill" }),
    JSON.stringify({ sticky: [1] }),
    JSON.stringify({ sticky: { fill: { nested: true } } }),
    JSON.stringify({ sticky: { fill: "not-a-sticky-color" } }),
    JSON.stringify({ sticky: { shape: "circle" } }),
    '{"__proto__":{"fill":"orange"},"sticky":{"__proto__":{"fill":"orange"}}}',
  ];
  expectPrototypeUntouchedSync(() => {
    for (const raw of hostile) assertEquals(readKept(raw).size, 0, String(raw).slice(0, 40));
  });
});

/**
 * Runs `run` and checks `Object.prototype` has not changed.
 */
function expectPrototypeUntouchedSync(run: () => void): void {
  const before = Object.getOwnPropertyNames(Object.prototype).sort();
  run();
  assertEquals(Object.getOwnPropertyNames(Object.prototype).sort(), before);
  assertEquals(Object.hasOwn({}, "fill"), false);
}

/**
 * A board with a sticky s holding "hello" in orange and a connector from it to a note n.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({
    id: "s",
    kind: "sticky",
    x: 10,
    y: 20,
    w: 200,
    h: 200,
    text: "hello",
    style: { fill: "orange", showAuthor: true },
  });
  made.addBlock({ id: "n", kind: "note", x: 400, y: 0, w: 320, h: 180, title: "Plan" });
  made.addBlock({ id: "f", kind: "frame", x: 0, y: 1_000, w: 500, h: 500 });
  made.addConnector("c", "s", "n");
  made.commit();
  return made;
}

Deno.test("Board.convertBlock: the kind flips in place, text, id, place and connector kept", () => {
  const made = board();
  made.convertBlock("s", "textBlock");
  const converted = made.block("s");
  assertEquals(converted?.kind, "textBlock");
  assertEquals(converted?.text, "hello");
  assertEquals([converted?.x, converted?.y, converted?.w, converted?.h], [10, 20, 200, 200]);
  assertEquals(converted?.style, {});
  assertEquals(made.connector("c")?.from, "s");
  assertEquals(made.kindOf("s"), "textBlock");
});

Deno.test("Board.convertBlock: the sticky's color and author toggle come back with the kind", () => {
  const made = board();
  made.convertBlock("s", "textBlock");
  made.convertBlock("s", "sticky");
  assertEquals(made.block("s")?.style, { fill: "orange", showAuthor: true });
  // Nothing is left kept once it has come back.
  const held = loroOf(made.document).getMap("blocks").get("s");
  assert(held instanceof LoroMap);
  assertEquals(held.get("convertedStyle"), undefined);
});

Deno.test("Board.convertBlock: the same kind changes nothing, and a block that does not fit is refused", () => {
  const made = board();
  const version = made.document.version();
  made.convertBlock("s", "sticky");
  assertEquals(made.document.version(), version);
  const titled = assertThrows(() => made.convertBlock("n", "textBlock"), BoardError);
  assertEquals(titled.problem, "bad_block");
  assertEquals(made.block("n")?.kind, "note");
});

Deno.test("Board.convertBlock: a frame, a missing block and a kind that is no kind are refused by name", () => {
  const made = board();
  assertEquals(assertThrows(() => made.convertBlock("f", "note"), BoardError).problem, "bad_block");
  assertEquals(
    assertThrows(() => made.convertBlock("s", "frame"), BoardError).problem,
    "bad_block",
  );
  assertEquals(
    assertThrows(() => made.convertBlock("gone", "note"), BoardError).problem,
    "missing",
  );
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => made.convertBlock(word, "note"), BoardError);
    assertThrows(() => Reflect.apply(made.convertBlock, made, ["s", word]), BoardError);
  }
  assertEquals(made.block("s")?.kind, "sticky");
});

Deno.test("Board.convertBlock: a hidden field from another replica that is junk restores nothing", async () => {
  await expectPrototypeUntouched(() => {
    const made = board();
    const held = loroOf(made.document).getMap("blocks").get("s");
    assert(held instanceof LoroMap);
    held.set("convertedStyle", '{"textBlock":{"__proto__":{"fill":"red"},"fontSize":999999}}');
    made.convertBlock("s", "textBlock");
    made.convertBlock("s", "sticky");
    assertEquals(made.block("s")?.style, { fill: "orange", showAuthor: true });
  });
});
