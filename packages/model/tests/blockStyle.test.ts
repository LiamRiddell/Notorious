/**
 * @module
 *
 * Tests of a block's style on the board (ADR-0056): each kind takes the fields it declares and
 * refuses the rest by name, a hex code is stored in one form, null resets a field, a stored style
 * is read tolerantly field by field and never rewritten, and two replicas styling a block at once
 * converge, keeping both fields when they set different ones and one winner when they set the
 * same.
 */
import { STICKY } from "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap } from "loro-crdt";
import {
  Board,
  BoardError,
  BORDER_WIDTHS,
  checkStyle,
  CrdtDocument,
  defaultsOf,
  FRAME,
  NO_STYLE,
  NOTE,
  readStyle,
  resolveStyle,
  STICKY_COLORS,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board with a note, a sticky and a frame, committed.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180 });
  made.addBlock({ id: "s1", kind: "sticky", x: 400, y: 0, w: 220, h: 200 });
  made.addBlock({ id: "f1", kind: "frame", x: 0, y: 400, w: 720, h: 460 });
  made.commit();
  return made;
}

/**
 * Sets a style the types forbid, as an agent sending JSON could.
 */
function setStyleUnchecked(target: Board, id: string, patch: unknown): void {
  Reflect.apply(target.setStyle, target, [id, patch]);
}

/**
 * Two replicas of one board, and a way to exchange their changes.
 */
function pair(): { first: Board; second: Board; sync: () => void } {
  const first = board();
  const document = CrdtDocument.create();
  document.import(first.document.exportSince(null));
  const second = Board.open(document);
  const sync = () => {
    first.document.import(second.document.exportSince(null));
    second.document.import(first.document.exportSince(null));
  };
  return { first, second, sync };
}

Deno.test("style: a block with no style reads none, and its kind's defaults resolve", () => {
  const made = board();
  assertEquals(made.block("n1")?.style, {});
  assert(made.block("s1")?.style === NO_STYLE, "every block with no style shares one object");
  assertEquals(resolveStyle(STICKY, NO_STYLE), {
    fill: "light_yellow",
    fontFamily: "sans",
    fontSize: "auto",
    textAlign: "center",
    verticalAlign: "middle",
    stickyShape: "square",
    showAuthor: false,
  });
  assertEquals(defaultsOf(NOTE).fontSize, 14);
  assertEquals([defaultsOf(NOTE).textAlign, defaultsOf(NOTE).verticalAlign], ["left", "top"]);
  assertEquals(defaultsOf(FRAME), {
    // A frame's body is white, as the reference whiteboard's (#1872).
    fill: "white",
    fillOpacity: 1,
    border: "auto",
    borderOpacity: 1,
    borderStyle: "solid",
    borderWidth: 1,
  });
  assert(defaultsOf(NOTE) === resolveStyle(NOTE, NO_STYLE), "the defaults are made once");
});

Deno.test("style: fields are set, kept apart, and reset with null", () => {
  const made = board();
  made.setStyle("n1", { fill: "pink", borderStyle: "dashed", borderWidth: 4 });
  made.setStyle("n1", { textAlign: "center", fill: null });
  made.commit();
  assertEquals(made.block("n1")?.style, {
    borderStyle: "dashed",
    borderWidth: 4,
    textAlign: "center",
  });
  assertEquals(resolveStyle(NOTE, made.block("n1")?.style ?? NO_STYLE).fill, "white");
  assert(Object.isFrozen(made.block("n1")?.style));
});

Deno.test("style: a frame's fill takes an opacity from 0 to 1, and refuses one outside it", () => {
  const made = board();
  made.setStyle("f1", { fill: "light_blue", fillOpacity: 0.5 });
  made.commit();
  assertEquals(made.block("f1")?.style, { fill: "light_blue", fillOpacity: 0.5 });
  made.setStyle("f1", { fill: "none" });
  assertEquals(made.block("f1")?.style.fill, "none", "No color keeps the opacity for later");
  for (const bad of [-0.1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "0.5", "auto", 1e9]) {
    assertThrows(() => setStyleUnchecked(made, "f1", { fillOpacity: bad }), BoardError);
  }
  assertEquals(made.block("f1")?.style.fillOpacity, 0.5, "a refused opacity changes nothing");
  // Null takes the opacity back to the default, opaque.
  made.setStyle("f1", { fillOpacity: null });
  assertEquals(resolveStyle(FRAME, made.block("f1")?.style ?? NO_STYLE).fillOpacity, 1);
});

Deno.test("style: a frame's fill opacity is no format change: an older reading keeps it", () => {
  // A build whose frame takes only a fill reads the opacity as nothing and never rewrites it.
  const made = board();
  made.setStyle("f1", { fill: "pink", fillOpacity: 0.4 });
  made.commit();
  const fill = FRAME.style.fill;
  assert(fill !== undefined);
  const older = { style: Object.freeze({ fill }), noun: FRAME.noun };
  const stored = loroOf(made.document).getMap("blocks").get("f1");
  assert(stored instanceof LoroMap);
  const raw = Object.fromEntries(
    [...stored.keys()].filter((key) => key.startsWith("style.")).map((key) => [
      key.slice("style.".length),
      stored.get(key),
    ]),
  );
  assertEquals(readStyle(older, raw), { fill: "pink" });
  assertEquals(made.block("f1")?.style, { fill: "pink", fillOpacity: 0.4 });
});

Deno.test("style: a frame takes a border as a note does, and every border width stop", () => {
  const made = board();
  made.setStyle("f1", { border: "red", borderStyle: "dotted", borderWidth: 4, borderOpacity: 0.5 });
  made.commit();
  assertEquals(made.block("f1")?.style, {
    border: "red",
    borderStyle: "dotted",
    borderWidth: 4,
    borderOpacity: 0.5,
  });
  made.setStyle("f1", { border: "none" });
  assertEquals(made.block("f1")?.style.border, "none", "No color removes the border");
  assertEquals(BORDER_WIDTHS, [1, 2, 3, 4, 6, 8, 12, 16, 24]);
  for (const kind of [NOTE, FRAME]) {
    for (const width of BORDER_WIDTHS) {
      assertEquals(checkStyle(kind, { borderWidth: width }), null, `${kind.noun.bare} ${width}`);
    }
  }
  for (const bad of [25, -1, Number.NaN, "4", "4px", 1e9, "dotted"]) {
    assertThrows(() => setStyleUnchecked(made, "f1", { borderWidth: bad }), BoardError);
  }
  assertThrows(() => setStyleUnchecked(made, "f1", { borderStyle: "Dotted" }), BoardError);
  assertThrows(() => setStyleUnchecked(made, "f1", { borderStyle: "double" }), BoardError);
  assertEquals(made.block("f1")?.style.borderWidth, 4, "a refused width changes nothing");
});

Deno.test("style: a hex code is stored in one form, lower case with six digits", () => {
  const made = board();
  made.setStyle("n1", { fill: "#ABC", border: "#A1B2C3", textColor: "#0f0" });
  assertEquals(made.block("n1")?.style, {
    fill: "#aabbcc",
    border: "#a1b2c3",
    textColor: "#00ff00",
  });
  made.addBlock({ id: "n2", kind: "note", x: 0, y: 0, w: 320, h: 180, style: { fill: "#DEF" } });
  assertEquals(made.block("n2")?.style, { fill: "#ddeeff" });
});

Deno.test("style: each kind refuses a field it does not take, naming what it takes", () => {
  const made = board();
  assertThrows(
    () => made.setStyle("f1", { textColor: "pink" }),
    BoardError,
    "a frame has no style field textColor; it takes fill, fillOpacity, border",
  );
  assertThrows(
    () => made.setStyle("s1", { textColor: "pink" }),
    BoardError,
    "a sticky has no style field textColor",
  );
  assertThrows(() => made.setStyle("n1", { cornerRadius: 8 }), BoardError, "cornerRadius");
  // A refused patch changes nothing, even its fields the kind takes.
  assertThrows(() => made.setStyle("n1", { fill: "pink", cornerRadius: 8 }), BoardError);
  assertEquals(made.block("n1")?.style, {});
});

Deno.test("style: a sticky's fill is one of its sixteen colors or a custom one, listed when refused", () => {
  const made = board();
  for (const color of STICKY_COLORS) made.setStyle("s1", { fill: color });
  const error = assertThrows(() => made.setStyle("s1", { fill: "white" }), BoardError);
  assertEquals(error.problem, "bad_style");
  for (const color of STICKY_COLORS) assert(error.message.includes(color), color);
  // The sixteen and a custom hex (#1800, #2018).
  assertEquals(error.message.split(", ").length + 1, 17, error.message);
  assert(error.message.includes("#rrggbb"), error.message);
  made.setStyle("s1", { fill: "#123456" });
  for (const refused of ["white", "none", "auto", "light_gray", "Pink", "#12345"]) {
    assertThrows(() => made.setStyle("s1", { fill: refused }), BoardError, undefined, refused);
  }
  assertThrows(() => made.setStyle("s1", { fontSize: 7 }), BoardError);
  made.setStyle("s1", { fontSize: "auto" });
  assertThrows(() => made.setStyle("n1", { fontSize: "auto" }), BoardError, "a note's fontSize");
});

Deno.test("style: hostile: colors that are no color are refused by their shape", () => {
  const made = board();
  const notColors = [
    "#12345",
    "#1234567",
    "#11223344",
    "rgb(1, 2, 3)",
    "url(x)",
    "transparent",
    "inherit",
    "currentColor",
    "＃aabbcc",
    "#аbс",
    "light yellow",
    "light-yellow",
    "<script>",
    "",
    "x".repeat(25),
    "a".repeat(1_000_000),
  ];
  for (const color of notColors) {
    assertThrows(() => made.setStyle("n1", { fill: color }), BoardError, undefined, color);
  }
  assertEquals(made.block("n1")?.style, {});
});

Deno.test("style: hostile: numbers out of range, unknown fields and prototype names", async () => {
  const made = board();
  for (const width of [1e309, -1e309, Number.NaN, -1, 25, "4", null]) {
    if (width === null) continue;
    assertThrows(() => setStyleUnchecked(made, "n1", { borderWidth: width }), BoardError);
  }
  made.setStyle("n1", { borderWidth: -0, fillOpacity: 0 });
  assert(Object.is(made.block("n1")?.style.borderWidth, 0), "-0 is stored as 0");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const patch = JSON.parse(`{"${word}": "pink"}`);
      assertThrows(() => setStyleUnchecked(made, "n1", patch), BoardError, undefined, word);
    }
    for (const patch of [null, [], "pink", 7, { fill: { value: "pink" } }]) {
      assertThrows(() => setStyleUnchecked(made, "n1", patch), BoardError);
    }
  });
  assertThrows(() => made.setStyle("missing", { fill: "pink" }), BoardError, "no block");
});

Deno.test("style: a stored style is read field by field, and a bad field is never rewritten", () => {
  const made = board();
  const block = loroOf(made.document).getMap("blocks").get("s1");
  assert(block instanceof LoroMap);
  block.set("style.fill", "white");
  block.set("style.textAlign", "left");
  block.set("style.fontSize", 1e6);
  block.set("style.cornerRadius", 4);
  block.set("style.__proto__", "pink");
  block.set("style", "pink");
  made.commit();
  assertEquals(made.block("s1")?.style, { textAlign: "left" });
  made.setStyle("s1", { verticalAlign: "top" });
  made.commit();
  assertEquals(made.block("s1")?.style, { textAlign: "left", verticalAlign: "top" });
  // What the kind does not take is still in the document, never rewritten.
  assertEquals(
    ["style.fill", "style.fontSize", "style.cornerRadius"].map((key) => block.get(key)),
    ["white", 1e6, 4],
  );
  // Anything that is no object reads as no style.
  for (const value of [null, "pink", 7, ["fill"], undefined]) {
    assertEquals(readStyle(NOTE, value), NO_STYLE);
  }
});

Deno.test("style: two replicas setting different fields converge to both", () => {
  const { first, second, sync } = pair();
  first.setStyle("n1", { fill: "pink" });
  first.commit();
  second.setStyle("n1", { border: "blue", borderWidth: 3 });
  second.commit();
  sync();
  const expected = { fill: "pink", border: "blue", borderWidth: 3 };
  assertEquals(first.block("n1")?.style, expected);
  assertEquals(second.block("n1")?.style, expected);
  assertEquals(first.document.exportCanonicalSnapshot(), second.document.exportCanonicalSnapshot());
});

Deno.test("style: two replicas setting the same field agree on one winner", () => {
  const { first, second, sync } = pair();
  first.setStyle("s1", { fill: "pink" });
  first.commit();
  second.setStyle("s1", { fill: "blue" });
  second.commit();
  sync();
  const winner = first.block("s1")?.style.fill;
  assert(winner === "pink" || winner === "blue");
  assertEquals(second.block("s1")?.style.fill, winner);
  // A reset on one side and a set on the other also agree.
  first.setStyle("s1", { fill: null });
  first.commit();
  second.setStyle("s1", { fill: "red" });
  second.commit();
  sync();
  assertEquals(first.block("s1")?.style, second.block("s1")?.style);
});

Deno.test("style: checkStyle answers the first refused field, and null always passes", () => {
  assertEquals(checkStyle(NOTE, { fill: null, border: null }), null);
  assertEquals(checkStyle(STICKY, { fill: "pink" }), null);
  assertEquals(checkStyle(FRAME, { fill: "#aabbcc" }), null);
  assertEquals(checkStyle(FRAME, { fill: "none" }), null);
  assertEquals(checkStyle(STICKY, { fill: "none" })?.field, "fill");
  assertEquals(checkStyle(NOTE, { textColor: "none" })?.field, "textColor");
  assertEquals(checkStyle(NOTE, { border: "auto" }), null);
});

Deno.test("style: each typeface of the closed list is set and stored, and one this build does not list reads as the default (ADR-0252)", () => {
  const made = board();
  for (const id of ["sans", "inter", "caveat", "oswald", "serif", "mono"] as const) {
    made.setStyle("s1", { fontFamily: id });
    made.commit();
    assertEquals(made.block("s1")?.style.fontFamily, id);
  }
  for (const id of [...PROTOTYPE_WORDS, "comic-sans", "Caveat", "", "x".repeat(10_000)]) {
    assert(
      checkStyle(STICKY, JSON.parse(JSON.stringify({ fontFamily: id })))?.field === "fontFamily",
    );
  }
  // A face a newer build wrote reads as none set, so the kind's default draws; it is not rewritten.
  const newer: unknown = { fontFamily: "from-the-future", fill: "pink" };
  assertEquals(readStyle(STICKY, newer), { fill: "pink" });
  assertEquals(resolveStyle(STICKY, readStyle(STICKY, newer)).fontFamily, "sans");
  made.setStyle("s1", { fontFamily: null });
  made.commit();
  assertEquals(made.block("s1")?.style.fontFamily, undefined, "null resets it");
});
