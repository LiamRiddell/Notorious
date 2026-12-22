/**
 * @module
 * What a screen reader hears of the kinds that read the same way as the note does (#1888): the
 * kind's noun, then its name, then its facts, then what it holds, then where it stands and its
 * state. Text and stickies and shapes here; hostile names (direction marks, zero-width characters,
 * ten thousand letters, prototype words) are plain text and cut; a board of ten thousand blocks
 * asks at most one window's worth of blocks for their words; and a shape's outline change is said.
 */
import "#every-plugin-page";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  type AccessibleWords,
  countedChange,
  MIRROR_LIMIT,
  MIRROR_NAME,
  mirrorOf,
} from "../src/boardMirror.ts";

/**
 * A block with its defaults, its kind and the fields a test sets.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id" | "kind">): SceneBlock {
  return {
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: fields.id,
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * What the mirror makes of `subject`, selected alone among `others`.
 */
function entryOf(subject: SceneBlock, others: readonly SceneBlock[] = []) {
  const entry = mirrorOf([subject, ...others], [subject.id]).entries.find((one) =>
    one.id === subject.id
  );
  return { name: entry?.name ?? "", description: entry?.description ?? "" };
}

const BIDI = String.fromCharCode(0x202e);
const ZERO_WIDTH = String.fromCharCode(0x200b);

Deno.test("text: its noun, then its first line, then where it is", () => {
  const text = block({ id: "t", kind: "textBlock", text: "\n  Hello there\nsecond line" });
  assertEquals(entryOf(text), {
    name: "Text block, Hello there",
    description: "1 of 1 on the board",
  });
});

Deno.test("sticky: its noun, its text, then the name of its color", () => {
  const yellow = block({
    id: "s",
    kind: "sticky",
    text: "Idea",
    style: { ...NO_STYLE, fill: "yellow" },
  });
  assertEquals(entryOf(yellow).name, "Sticky, Idea, Yellow");
  // No fill is the default color, which has a name too; a brand color has none to say.
  assertEquals(
    entryOf(block({ id: "d", kind: "sticky", text: "Plain" })).name.startsWith(
      "Sticky, Plain, ",
    ),
    true,
  );
  assertEquals(
    entryOf(
      block({ id: "b", kind: "sticky", text: "Brand", style: { ...NO_STYLE, fill: "#123456" } }),
    )
      .name,
    "Sticky, Brand",
  );
});

Deno.test("shape: its noun, its outline's name, then its text", () => {
  const rhombus = block({
    id: "r",
    kind: "shape",
    text: "Yes",
    style: { ...NO_STYLE, shape: "rhombus" },
  });
  assertEquals(entryOf(rhombus).name, "Shape, Rhombus, Yes");
  // A shape with no text says only its outline.
  assertEquals(entryOf({ ...rhombus, text: "" }).name, "Shape, Rhombus");
});

Deno.test("every state follows the place, for each of the three kinds", () => {
  for (const kind of ["textBlock", "sticky", "shape"]) {
    const base = block({ id: "x", kind, text: "Words" });
    const frame = block({ id: "f", kind: "frame", title: "Plan" });
    const inFrame = entryOf({ ...base, parent: "f" }, [frame]);
    assertEquals(inFrame.description, "1 of 1 in Plan", kind);
    assertEquals(
      entryOf({ ...base, locked: true }).description,
      "1 of 1 on the board, Locked",
      kind,
    );
    assertEquals(
      entryOf({ ...base, lockedBy: { kind: "person", name: "Ana" } }).description.includes("Ana"),
      true,
      kind,
    );
    assertEquals(
      entryOf({ ...base, collapsed: true }).description,
      "1 of 1 on the board, Collapsed",
      kind,
    );
    const found = mirrorOf([base], ["x"], undefined, undefined, { matches: ["x"] }).entries[0];
    assertEquals(found?.description, "1 of 1 on the board, Search match 1 of 1", kind);
  }
});

Deno.test("hostile: direction marks, zero-width letters, endless and prototype names read as plain text", () => {
  for (const kind of ["textBlock", "sticky", "shape"]) {
    const reversed = entryOf(block({ id: "h", kind, text: `gnp.${BIDI}exe${ZERO_WIDTH}` }));
    assert(!reversed.name.includes(BIDI) && !reversed.name.includes(ZERO_WIDTH), kind);
    const long = entryOf(block({ id: "l", kind, text: "a".repeat(10_000) }));
    assert([...long.name].length <= MIRROR_NAME, `${kind} ${[...long.name].length}`);
    assert(long.name.includes("…"), `${kind} is cut with an ellipsis`);
    const empty = entryOf(block({ id: "e", kind, text: " \n " }));
    assert(empty.name.length > 0, `${kind} still says what it is`);
    for (const word of PROTOTYPE_WORDS) {
      const named = entryOf(block({ id: "p", kind, text: word }));
      assert(named.name.includes(word), `${kind} ${word}`);
    }
  }
});

Deno.test("a board of ten thousand blocks asks a kind for its words at most MIRROR_LIMIT times", () => {
  const kinds = ["textBlock", "sticky", "shape", "frame", "note"];
  const many = Array.from({ length: 10_000 }, (_, at) =>
    block({
      id: `b${at}`,
      kind: kinds[at % kinds.length] ?? "sticky",
      x: (at % 100) * 220,
      y: Math.floor(at / 100) * 120,
      text: `n${at}`,
    }));
  // A spy for the lookup counts how many blocks the mirror asks a kind about, which is the work
  // that grows with the board; a wall clock would measure the machine as much as the code.
  let names = 0;
  let summaries = 0;
  const spy: AccessibleWords = () => ({
    accessibleName: () => (names++, ""),
    accessibleSummary: () => (summaries++, ""),
  });
  const mirror = mirrorOf(many, ["b5000", "b1", "b9999"], spy);
  assert(mirror.entries.length <= MIRROR_LIMIT, `${mirror.entries.length} entries`);
  assert(names <= MIRROR_LIMIT, `${names} names asked`);
  assert(summaries <= MIRROR_LIMIT, `${summaries} summaries asked`);
  assert(names > 0 && summaries > 0, "the spy was asked, so the checks could fail");
});

Deno.test("diagram and drawing: the shared order, noun then name then facts", () => {
  const diagram = block({ id: "d", kind: "mermaid", text: "flowchart TD\nA-->B" });
  assertEquals(entryOf(diagram).name, "Mermaid diagram, Flowchart, 2 nodes");
  const drawing = block({ id: "w", kind: "stroke", points: [0, 0, 1, 5, 5, 1] });
  assertEquals(entryOf(drawing).name, "Drawing, 2 points");
  assertEquals(entryOf(drawing).description, "1 of 1 on the board");
  // A drawing with no points says only that it is a drawing.
  assertEquals(entryOf(block({ id: "z", kind: "stroke" })).name, "Drawing");
});

Deno.test("a name that is only the noun, and a summary that starts with it, are not said twice", () => {
  assertEquals(entryOf(block({ id: "g", kind: "group" })).name, "Group");
  assertEquals(
    entryOf(block({ id: "s", kind: "sticky", text: "Sticky" })).name.startsWith(
      "Sticky, ",
    ),
    true,
  );
  const words: AccessibleWords = () => ({ accessibleSummary: () => "Sticky, 3 things" });
  const named = mirrorOf([block({ id: "x", kind: "sticky", text: "Idea" })], ["x"], words);
  assertEquals(named.entries[0]?.name, "Sticky, Idea, 3 things");
});

Deno.test("a shape's outline change is said once, its text change is not", () => {
  const rhombus = block({
    id: "r",
    kind: "shape",
    text: "Yes",
    style: { ...NO_STYLE, shape: "rhombus" },
  });
  const first = countedChange(null, rhombus, [rhombus]);
  assertEquals(first.say, null, "a first look says nothing");
  const oval = block({
    id: "r",
    kind: "shape",
    text: "Yes",
    style: { ...NO_STYLE, shape: "circle" },
  });
  assertEquals(countedChange(first.now, oval, [oval]).say, "Shape, Oval");
  const retyped = { ...rhombus, text: "No" };
  assertEquals(countedChange(first.now, retyped, [retyped]).say, null);
});

Deno.test("the whole name is cut at MIRROR_NAME, however many parts are long", () => {
  const words: AccessibleWords = () => ({
    accessibleName: () => "n".repeat(10_000),
    accessibleSummary: () => "s".repeat(10_000),
  });
  const entry = mirrorOf([block({ id: "x", kind: "sticky" })], ["x"], words).entries[0];
  assert([...(entry?.name ?? "")].length <= MIRROR_NAME, `${[...(entry?.name ?? "")].length}`);
});
