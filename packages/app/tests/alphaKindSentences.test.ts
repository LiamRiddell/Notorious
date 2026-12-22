/**
 * @module
 * What a screen reader hears of every kind the public alpha ships (#1888), in one table: for each of
 * the eleven kinds a sentence in the order noun, name, facts, then place and state; every state
 * (in a frame, locked, held by a person or an agent, collapsed, a search match) after the place;
 * hostile names (direction marks, zero-width letters, ten thousand characters, prototype words,
 * script-shaped text) read as plain text and cut at the mirror's caps; and a board of ten thousand
 * blocks of all eleven kinds asks for at most one window's words.
 *
 * Not held here, and still open on the issue: the 2 ms mirror build budget (the build of the
 * 10,000-block board measures about 3 ms, and no row in `benchmarks/budgets.json` enforces it), the
 * note's "Total 1,515" and "3 of 12" fragments, and the NVDA run per
 * kind. The "agent {name} is working" state is held in agentWorkSentence.test.ts.
 */
import "#every-plugin-page";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ALPHA_KINDS as ALPHA_KIND_NAMES } from "./alphaKinds.ts";
import type { SceneBlock } from "@notorious/canvas";
import { MAX_MERMAID_TITLE, NO_STYLE } from "@notorious/model/blocks";
import {
  type AccessibleWords,
  MIRROR_LIMIT,
  MIRROR_NAME,
  MIRROR_TEXT,
  mirrorOf,
  plainText,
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
 * One alpha kind: how to make one with a given piece of text in the field its name comes from, and
 * the sentence its name must be for the plain case.
 */
interface AlphaKind {
  readonly kind: string;
  /**
   * A block of the kind whose name field holds `words`.
   */
  readonly make: (words: string) => SceneBlock;
  /**
   * The name the mirror says for `make("Alpha")`.
   */
  readonly sentence: string;
}

/**
 * The most letters of one text, written out here so that a changed cap in the mirror fails the
 * tests that read the words, not only the one that reads the constants.
 */
const TEXT_CAP = 200;

/**
 * The most letters of one sentence, written out for the same reason.
 */
const NAME_CAP = 300;

/**
 * The eleven kinds, one row each.
 */
const ALPHA_KINDS: readonly AlphaKind[] = [
  {
    kind: "sticky",
    make: (words) =>
      block({ id: "x", kind: "sticky", text: words, style: { ...NO_STYLE, fill: "yellow" } }),
    sentence: "Sticky, Alpha, Yellow",
  },
  {
    kind: "note",
    make: (words) => block({ id: "x", kind: "note", title: words, text: "one\ntwo\nthree" }),
    sentence: "Note, Alpha, 3 lines",
  },
  {
    kind: "textBlock",
    make: (words) => block({ id: "x", kind: "textBlock", text: words }),
    sentence: "Text block, Alpha",
  },
  {
    kind: "shape",
    make: (words) =>
      block({ id: "x", kind: "shape", text: words, style: { ...NO_STYLE, shape: "rhombus" } }),
    sentence: "Shape, Rhombus, Alpha",
  },
  {
    kind: "frame",
    make: (words) => block({ id: "x", kind: "frame", title: words }),
    sentence: "Frame, Alpha",
  },
  {
    kind: "linkCard",
    make: (words) =>
      block({ id: "x", kind: "linkCard", title: words, href: "https://example.com/page" }),
    sentence: "Link card, Alpha, example.com",
  },
  {
    kind: "boardLink",
    make: (words) =>
      block({
        id: "x",
        kind: "boardLink",
        link: { state: "ok", name: words, project: "Work", preview: null },
      }),
    sentence: "Board link, Alpha, in Work",
  },
  {
    kind: "mermaid",
    // A diagram is named by the title its source gives, in the front matter.
    make: (words) =>
      block({
        id: "x",
        kind: "mermaid",
        text: `---
title: ${words}
---
flowchart TD
A-->B`,
      }),
    sentence: "Mermaid diagram, Alpha, Flowchart, 2 nodes",
  },
  {
    kind: "stroke",
    make: (words) => block({ id: "x", kind: "stroke", title: words, points: [0, 0, 1, 5, 5, 1] }),
    sentence: "Drawing, Alpha, 2 points",
  },
  {
    kind: "image",
    make: (words) => block({ id: "x", kind: "image", title: words, text: "a plan" }),
    sentence: "Image, Alpha, alt text: a plan",
  },
  {
    kind: "group",
    make: (words) => block({ id: "x", kind: "group", title: words }),
    sentence: "Group, Alpha",
  },
];

const BIDI = String.fromCharCode(0x202e);
const ZERO_WIDTH = String.fromCharCode(0x200b);

/**
 * What the mirror makes of `subject`, selected alone among `others`.
 */
function entryOf(subject: SceneBlock, others: readonly SceneBlock[] = []) {
  const entry = mirrorOf([subject, ...others], [subject.id]).entries.find((one) =>
    one.id === subject.id
  );
  return { name: entry?.name ?? "", description: entry?.description ?? "" };
}

Deno.test("every alpha kind says its noun, its name, its facts, in that order", () => {
  assertEquals(ALPHA_KINDS.length, 11, "the alpha ships eleven kinds");
  for (const each of ALPHA_KINDS) {
    assertEquals(entryOf(each.make("Alpha")).name, each.sentence, each.kind);
  }
});

Deno.test("a frame and a group say how many blocks they hold", () => {
  const frame = block({ id: "f", kind: "frame", title: "Plan" });
  const group = block({ id: "g", kind: "group" });
  const held = [
    block({ id: "a", kind: "sticky", parent: "f" }),
    block({ id: "b", kind: "sticky", parent: "f" }),
    block({ id: "c", kind: "sticky", parent: "g" }),
  ];
  assertEquals(entryOf(frame, [group, ...held]).name, "Frame, Plan, 2 blocks");
  assertEquals(entryOf(group, [frame, ...held]).name, "Group, 1 block");
});

Deno.test("the table has a row for every alpha kind, and no other", () => {
  assertEquals(
    ALPHA_KINDS.map((each) => each.kind),
    [...ALPHA_KIND_NAMES],
    "a kind added to the shared alpha list needs its row here",
  );
});

Deno.test("the mirror's caps are the ones the issue sets", () => {
  assertEquals(MIRROR_TEXT, TEXT_CAP);
  assertEquals(MIRROR_NAME, NAME_CAP);
});

/**
 * How many times `part` appears in `words`.
 */
function times(words: string, part: string): number {
  return words.split(part).length - 1;
}

Deno.test("every state follows the place, word for word, for every alpha kind", () => {
  const frame = block({ id: "f", kind: "frame", title: "Plan" });
  const place = "1 of 1 on the board";
  for (const each of ALPHA_KINDS) {
    const base = each.make("Alpha");
    assertEquals(
      entryOf({ ...base, parent: "f" }, [frame]).description,
      "1 of 1 in Plan",
      each.kind,
    );
    assertEquals(entryOf(base).description, place, each.kind);
    assertEquals(entryOf({ ...base, locked: true }).description, `${place}, Locked`, each.kind);
    assertEquals(
      entryOf({ ...base, lockedBy: { kind: "person", name: "Ana" } }).description,
      `${place}, Locked by Ana`,
      each.kind,
    );
    assertEquals(
      entryOf({ ...base, lockedBy: { kind: "agent", name: "Claude" } }).description,
      `${place}, Locked by Claude`,
      each.kind,
    );
    assertEquals(
      entryOf({ ...base, collapsed: true }).description,
      `${place}, Collapsed`,
      each.kind,
    );
    const found = mirrorOf([base], ["x"], undefined, undefined, { matches: ["x"] }).entries[0];
    assertEquals(found?.description, `${place}, Search match 1 of 1`, each.kind);
    // Every state at once says each exactly once, in the order place, who holds it, collapsed, match.
    const every = mirrorOf(
      [{ ...base, locked: true, collapsed: true, lockedBy: { kind: "person", name: "Ana" } }],
      ["x"],
      undefined,
      undefined,
      { matches: ["x"] },
    ).entries[0]?.description ?? "";
    assertEquals(every, `${place}, Locked by Ana, Collapsed, Search match 1 of 1`, each.kind);
    for (const part of ["Locked", "Collapsed", "Search match", "Ana"]) {
      assertEquals(times(every, part), 1, `${each.kind} says ${part} once`);
    }
  }
});

/**
 * Every character the mirror strips, each between two letters.
 */
const STRIPPED: readonly number[] = [
  ...Array.from({ length: 0x1f }, (_, at) => at + 1).filter((code) =>
    ![0x09, 0x0a, 0x0b, 0x0c, 0x0d].includes(code)
  ),
  0x7f,
  0x85,
  0x9f,
  0xad,
  0x180e,
  0x200b,
  0x200e,
  0x200f,
  0x202a,
  0x202b,
  0x202c,
  0x202d,
  0x202e,
  0x2060,
  0x2061,
  0x2062,
  0x2063,
  0x2064,
  0x2066,
  0x2067,
  0x2068,
  0x2069,
  0xfeff,
];

Deno.test("every stripped character is taken out, and line breaks become spaces", () => {
  for (const code of STRIPPED) {
    const char = String.fromCharCode(code);
    // The byte order mark is white space to the first pass, so it reads as a space, not as nothing.
    const joined = code === 0xfeff ? "a b" : "ab";
    assertEquals(plainText(`a${char}b`), joined, `U+${code.toString(16)}`);
    for (const each of ALPHA_KINDS) {
      const name = entryOf(each.make(`ab${char}cd`)).name;
      const whole = code === 0xfeff ? "ab cd" : "abcd";
      // A diagram's title is read from its front matter, where a hidden character reads as a space.
      const kept = each.kind === "mermaid" ? /ab.?cd/.test(name) : name.includes(whole);
      assert(kept, `${each.kind} U+${code.toString(16)} ${name}`);
    }
  }
  assertEquals(plainText("a\nb\r\nc\td\u000be"), "a b c d e");
  assertEquals(plainText("  a   b  "), "a b");
});

Deno.test("hostile names read as plain text and are cut at the caps, for every alpha kind", () => {
  const cut = `${"a".repeat(TEXT_CAP - 1)}…`;
  for (const each of ALPHA_KINDS) {
    const noun = each.sentence.split(",")[0] ?? "";
    for (const words of ["<script>alert(1)</script>", "\u0430dmin", ...PROTOTYPE_WORDS]) {
      const name = entryOf(each.make(words)).name;
      assert(name.startsWith(`${noun}, `), `${each.kind} ${name}`);
      // A diagram's title is read by its front matter, which drops nothing but the quotes.
      assert(name.includes(words), `${each.kind} keeps ${words} as text: ${name}`);
    }
    const long = entryOf(each.make("a".repeat(10_000))).name;
    assert(long.startsWith(`${noun}, `), `${each.kind} keeps its noun: ${long.slice(0, 30)}`);
    // The text is cut at the cap with its ellipsis; a kind that puts words before it in the same
    // text (a shape's outline, a diagram's title) spends some of the cap on them.
    if (each.kind === "mermaid") {
      // A diagram's title has its own cap, 120 letters, set where the source is read.
      assert(long.includes("a".repeat(MAX_MERMAID_TITLE)), long);
      assert(!long.includes("a".repeat(MAX_MERMAID_TITLE + 1)), long);
      continue;
    }
    const run = long.match(/a+…/)?.[0] ?? "";
    assert(
      [...run].length <= TEXT_CAP && [...run].length >= TEXT_CAP - 20,
      `${each.kind} cuts the name at ${TEXT_CAP} letters: ${[...run].length}`,
    );
    if (each.kind === "sticky") assert(long.includes(cut), long);
    assert([...long].length <= NAME_CAP, `${each.kind} ${[...long].length}`);
    const empty = entryOf(each.make(" \n "));
    assert(empty.name.startsWith(`${noun}`), `${each.kind} still says what it is`);
  }
});

Deno.test("the whole sentence is cut at the name cap with its ellipsis", () => {
  const long = "a".repeat(10_000);
  const link = block({
    id: "x",
    kind: "boardLink",
    link: { state: "ok", name: long, project: long, preview: null },
  });
  const name = entryOf(link).name;
  assertEquals([...name].length, NAME_CAP);
  assert(name.startsWith("Board link, "), name);
  assert(name.endsWith("…"), name);
});

Deno.test("hostile text reaches no sentence through any other field", () => {
  const hostile = `ab${BIDI}c${ZERO_WIDTH}d<script>x</script>`;
  const clean = "abcd<script>x</script>";
  const long = "a".repeat(10_000);
  // An image's alt text.
  const image = entryOf(block({ id: "x", kind: "image", title: "Site", text: hostile }));
  assertEquals(image.name, `Image, Site, alt text: ${clean}`);
  const imageLong = entryOf(block({ id: "x", kind: "image", title: "Site", text: long })).name;
  assert(imageLong.endsWith("…") && [...imageLong].length <= NAME_CAP, imageLong.slice(-20));
  // A board link's project.
  const link = entryOf(
    block({
      id: "x",
      kind: "boardLink",
      link: { state: "ok", name: "Plan", project: hostile, preview: null },
    }),
  );
  assertEquals(link.name, `Board link, Plan, in ${clean}`);
  // A link card's address: a host made of marks, a long host and a script address.
  for (
    const href of [`https://exa${BIDI}mple.com/`, `https://${long}.com/`, "javascript:alert(1)"]
  ) {
    const card = entryOf(block({ id: "x", kind: "linkCard", title: "Card", href })).name;
    assert(card.startsWith("Link card, Card"), card);
    assert(!card.includes(BIDI) && !card.includes("javascript"), card);
    assert([...card].length <= NAME_CAP, card);
  }
  // The frame a block sits in, said as "in {frame}".
  const frame = block({ id: "f", kind: "frame", title: hostile });
  const inFrame = entryOf(block({ id: "x", kind: "sticky", text: "Hi", parent: "f" }), [frame]);
  assertEquals(inFrame.description, `1 of 1 in ${clean}`);
  const inLongFrame = entryOf(
    block({ id: "x", kind: "sticky", text: "Hi", parent: "f" }),
    [{ ...frame, title: long }],
  );
  assertEquals(inLongFrame.description, `1 of 1 in ${"a".repeat(TEXT_CAP - 1)}…`);
  // Whoever holds the block.
  const held = entryOf(
    block({ id: "x", kind: "sticky", text: "Hi", lockedBy: { kind: "person", name: hostile } }),
  );
  assertEquals(held.description, `1 of 1 on the board, Locked by ${clean}`);
  const heldLong = entryOf(
    block({ id: "x", kind: "sticky", text: "Hi", lockedBy: { kind: "agent", name: long } }),
  ).description;
  assert(heldLong.startsWith("1 of 1 on the board, Locked by a"), heldLong.slice(0, 40));
  assert(heldLong.endsWith("…") && [...heldLong].length <= TEXT_CAP + 40, heldLong.slice(-20));
});

Deno.test("a board of ten thousand blocks of every alpha kind builds its mirror for one window", () => {
  const many = Array.from({ length: 10_000 }, (_, at) => {
    const made = ALPHA_KINDS[at % ALPHA_KINDS.length]?.make(`n${at}`);
    return { ...(made ?? block({ id: "none", kind: "sticky" })), id: `b${at}`, z: `b${at}` };
  });
  let asked = 0;
  const spy: AccessibleWords = () => ({
    accessibleName: () => (asked++, ""),
    accessibleSummary: () => (asked++, ""),
  });
  const counted = mirrorOf(many, ["b5000", "b1", "b9999"], spy);
  assert(counted.entries.length <= MIRROR_LIMIT, `${counted.entries.length} entries`);
  assert(asked > 0 && asked <= MIRROR_LIMIT * 2, `${asked} questions`);
  // The count above is the guard that cannot flake. The time is not asserted: the issue's 2 ms
  // budget for this build is not met today (about 3 ms on the reviewer's machine) and is not a row
  // in benchmarks/budgets.json, so this test does not claim it.
  assertEquals(mirrorOf(many, ["b5000", "b1", "b9999"]).entries.length, counted.entries.length);
});

Deno.test("an image is announced by its file name and alt text, and says when its picture failed (#3457)", () => {
  const picture = (state: "ready" | "failed") => ({
    state,
    bitmap: null,
    url: "",
    color: 0x336699,
  });
  const withAlt = block({
    id: "x",
    kind: "image",
    title: "harbor.png",
    text: "A harbor at dusk",
    picture: picture("ready"),
  });
  assertEquals(entryOf(withAlt).name, "Image, harbor.png, alt text: A harbor at dusk");
  const withoutAlt = block({
    id: "x",
    kind: "image",
    title: "harbor.png",
    picture: picture("ready"),
  });
  assertEquals(entryOf(withoutAlt).name, "Image, harbor.png, no alt text");
  const failed = block({ id: "x", kind: "image", title: "harbor.png", picture: picture("failed") });
  assertEquals(entryOf(failed).name, "Image, harbor.png, no alt text, picture can't be shown");
});
