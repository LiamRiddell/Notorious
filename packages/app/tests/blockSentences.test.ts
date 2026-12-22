/**
 * @module
 * What a screen reader hears of a note, a link card and a board link (#1888): the kind's noun, its
 * name, then its facts and place, in every state the mirror says (locked, held by someone,
 * collapsed, a search match, in a frame). Hostile: names with direction marks, zero-width
 * characters and ten thousand letters, text of a million characters, prototype words, a card with
 * nothing in it.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock, SceneLink } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { MIRROR_TEXT, mirrorOf } from "../src/boardMirror.ts";
import { noteAccessibleSummary, noteLineCount } from "../src/blocks/note/view.ts";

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
  return { name: entry?.name, description: entry?.description, role: entry?.role };
}

/**
 * A board link's look of its target, as the page knows it.
 */
function looked(fields: Partial<SceneLink>): SceneLink {
  return { state: "ok", name: "", project: null, preview: null, ...fields };
}

const BIDI = String.fromCharCode(0x202e);
const ZERO_WIDTH = String.fromCharCode(0x200b);

const NOTE = block({
  id: "n",
  kind: "note",
  title: "Budget",
  text: "Flights 900\nHotel 600\n\nTotal: 1500",
});

Deno.test("note: its name, then its lines, then where it is", () => {
  const entry = entryOf(NOTE);
  assertEquals(entry.name, "Note, Budget, 3 lines");
  assertEquals(entry.description, "1 of 1 on the board");
  assertEquals(entry.role, "note");
});

Deno.test("note: with no title its first heading or first line names it", () => {
  assertEquals(
    entryOf(block({ id: "n", kind: "note", text: "# Packing\nSocks" })).name,
    "Note, Packing, 2 lines",
  );
  assertEquals(
    entryOf(block({ id: "n", kind: "note", text: "Socks\nShirts" })).name,
    "Note, Socks, 2 lines",
  );
});

Deno.test("note: one line, no line and a note of blank lines use their own words", () => {
  const named = (text: string) => entryOf(block({ id: "n", kind: "note", title: "A", text })).name;
  assertEquals(named("x"), "Note, A, 1 line");
  assertEquals(named(""), "Note, A, 0 lines");
  assertEquals(named("\n  \n\t\n"), "Note, A, 0 lines");
});

Deno.test("note: every state the mirror says follows its place", () => {
  const other = block({ id: "z", kind: "note", title: "Zed", x: 400 });
  const states: readonly [Partial<SceneBlock>, string][] = [
    [{ locked: true }, "1 of 2 on the board, Locked"],
    [{ collapsed: true }, "1 of 2 on the board, Collapsed"],
    [{ locked: true, collapsed: true }, "1 of 2 on the board, Locked, Collapsed"],
  ];
  for (const [fields, said] of states) {
    assertEquals(entryOf({ ...NOTE, ...fields }, [other]).description, said);
  }
  const found = mirrorOf([NOTE, other], ["n"], undefined, undefined, { matches: ["z", "n"] });
  assertStringIncludes(found.entries[0]?.description ?? "", "Search match 2 of 2");
});

Deno.test("note: in a frame it says where", () => {
  const frame = block({ id: "f", kind: "frame", title: "Planning", w: 600, h: 400 });
  assertEquals(entryOf({ ...NOTE, parent: "f" }, [frame]).description, "1 of 1 in Planning");
});

Deno.test("note: hostile titles are cut and cleaned, and a huge text is counted", () => {
  const marks = entryOf(
    block({ id: "n", kind: "note", title: `${BIDI}Budget${ZERO_WIDTH}`, text: "a" }),
  );
  assertEquals(marks.name?.startsWith("Note, "), true);
  assertEquals(marks.name?.includes(BIDI), false);
  assertEquals(marks.name?.includes(ZERO_WIDTH), false);
  const long = entryOf(block({ id: "n", kind: "note", title: "x".repeat(10_000), text: "a" }));
  assertEquals([...(long.name ?? "")].length <= MIRROR_TEXT + 30, true);
  assertEquals(noteLineCount("line\n".repeat(200_000)), 200_000);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(
      entryOf(block({ id: "n", kind: "note", title: word, text: word })).name,
      `Note, ${word}, 1 line`,
      word,
    );
  }
});

Deno.test("noteLineCount: counts lines with something on them, whatever breaks them", () => {
  assertEquals(noteLineCount(""), 0);
  assertEquals(noteLineCount("a"), 1);
  assertEquals(noteLineCount("a\r\nb\r\n"), 2);
  assertEquals(noteLineCount("\n\n\n"), 0);
  assertEquals(noteLineCount(" \t \n x"), 1);
  assertEquals(noteAccessibleSummary(block({ id: "n", kind: "note", text: "a\nb" })), "2 lines");
});

Deno.test("link card: its title and its site, in every state", () => {
  const card = block({
    id: "l",
    kind: "linkCard",
    title: "Trip itinerary",
    href: "https://example.com/trip",
  });
  const entry = entryOf(card);
  assertEquals(entry.name, "Link card, Trip itinerary, example.com");
  assertEquals(entry.role, "link card");
  assertEquals(entry.description, "1 of 1 on the board");
  assertEquals(entryOf({ ...card, locked: true }).description, "1 of 1 on the board, Locked");
  assertEquals(entryOf({ ...card, collapsed: true }).description, "1 of 1 on the board, Collapsed");
});

Deno.test("link card: no title says untitled, an email has no site, hostile text is plain", () => {
  assertEquals(
    entryOf(block({ id: "l", kind: "linkCard", href: "https://example.com" })).name,
    "Link card, Untitled link, example.com",
  );
  assertEquals(
    entryOf(block({ id: "l", kind: "linkCard", title: "Mail", href: "mailto:a@b.co" })).name,
    "Link card, Mail",
  );
  const hostile = entryOf(block({
    id: "l",
    kind: "linkCard",
    title: `${BIDI}<script>alert(1)</script>${ZERO_WIDTH}`,
    href: "https://example.com",
  }));
  assertEquals(hostile.name?.includes(BIDI), false);
  assertEquals(hostile.name?.includes(ZERO_WIDTH), false);
  const long = entryOf(block({ id: "l", kind: "linkCard", title: "y".repeat(10_000) }));
  assertEquals([...(long.name ?? "")].length <= MIRROR_TEXT + 12, true);
  assertEquals(
    entryOf(block({ id: "l", kind: "linkCard", href: "javascript:alert(1)" })).name,
    "Link card, Untitled link",
  );
});

Deno.test("board link: the board's name and where it stands, in every state", () => {
  const link = (fields: Partial<SceneBlock>) =>
    block({ id: "b", kind: "boardLink", title: "Card title", ...fields });
  const ok = looked({ name: "Budget", project: "Trip" });
  assertEquals(entryOf(link({ link: ok })).name, "Board link, Budget, in Trip");
  assertEquals(entryOf(link({ link: ok })).description, "1 of 1 on the board");
  const deleted = looked({
    state: "deleted",
    name: "Budget",
    caption: "This board was deleted",
  });
  assertEquals(
    entryOf(link({ link: deleted })).name,
    "Board link, Budget, This board was deleted",
  );
  assertEquals(
    entryOf(link({ link: ok, locked: true })).description,
    "1 of 1 on the board, Locked",
  );
  // With nothing known of the board its card's title names it, then "Untitled board".
  assertEquals(entryOf(link({})).name, "Board link, Card title");
  assertEquals(entryOf(link({ title: "" })).name, "Board link, Untitled board");
});

Deno.test("board link: hostile board names are plain text and cut", () => {
  const hostile = looked({ name: `${BIDI}Budget${ZERO_WIDTH}<b>x</b>` });
  const entry = entryOf(block({ id: "b", kind: "boardLink", link: hostile }));
  assertEquals(entry.name?.startsWith("Board link, "), true);
  assertEquals(entry.name?.includes(BIDI), false);
  assertEquals(entry.name?.includes(ZERO_WIDTH), false);
  const long = looked({ name: "z".repeat(10_000) });
  const cut = entryOf(block({ id: "b", kind: "boardLink", link: long })).name ?? "";
  assertEquals([...cut].length <= MIRROR_TEXT + 12, true);
  for (const word of PROTOTYPE_WORDS) {
    const named = looked({ name: word, project: word });
    assertEquals(
      entryOf(block({ id: "b", kind: "boardLink", link: named })).name,
      `Board link, ${word}, in ${word}`,
      word,
    );
  }
});
