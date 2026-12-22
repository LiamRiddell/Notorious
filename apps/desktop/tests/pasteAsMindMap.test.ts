/**
 * @module
 * Paste as mind map through the board actor with every core plugin joined (#1833): the note a
 * pasted list made is replaced by the list's map in one change, one undo brings the note back with
 * every block deletable, a map written as Markdown and pasted back is the same outline with the
 * words exact (emoji and right to left text), and a hostile list is refused by name with the note
 * kept.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { mindMapsBody } from "@notorious/model";
import { mindMapPasteCalls, parseOutline, pastedOutline } from "@notorious/commands";
import { type Seeded, seeded } from "./everyKindBoard.ts";

const NL = String.fromCharCode(10);
const LIST = ["- Topic", "  - A", "    - A1", "  - B"].join(NL);
const AT = { x: 900, y: 900 };

/**
 * Pastes `text` as a note (`board.clipboard.paste` as the page does), answering the note's id.
 */
function pasteNote(seed: Seeded, text: string): string {
  const answer = seed.run([{ command: "board.clipboard.paste", input: { text, at: AT } }]);
  assert(answer?.type === "done", "the paste");
  const note = answer.created?.[0];
  assert(note !== undefined, "a note made");
  return note;
}

/**
 * The words of every block on the board that is a node of a map, in the order the board lists them.
 */
function words(seed: Seeded): string[] {
  return [...seed.board.blocks().values()]
    .filter((block) => block.kind === "shape")
    .map((block) => block.text);
}

Deno.test("paste as mind map: the note is replaced by the map in one change and one undo brings it back", () => {
  const seed = seeded("sticky");
  const note = pasteNote(seed, LIST);
  assertEquals(pastedOutline(LIST), 4);
  const before = seed.state();
  const answer = seed.run(mindMapPasteCalls([note], LIST, { at: AT }));
  assert(answer?.type === "done", "the replacement is one change");
  assertEquals(answer.created?.length, 4, "the root and three nodes, the root first");
  assertEquals(seed.board.block(note), undefined, "the note is gone");
  assertEquals(words(seed).sort(), ["A", "A1", "B", "Topic"]);
  const root = seed.board.block(answer.created?.[0] ?? "");
  assertEquals(root?.style.mapRoot, true);
  // The root sits where the note was: centered on the point of the paste.
  assertEquals([root?.x, root?.y], [AT.x - 80, AT.y - 28]);
  assert(seed.undo(), "one undo");
  assertEquals(seed.state(), before, "the note is back and the map is gone");
  assert(seed.board.block(note) !== undefined);
  seed.actor.close();
});

Deno.test("paste as mind map: a map written as Markdown and pasted back is the same outline, words exact", () => {
  const seed = seeded("sticky");
  const outline = [
    "- \u{1F680} Launch caf\u00E9",
    "  - \u05E9\u05DC\u05D5\u05DD \u05E2\u05D5\u05DC\u05DD",
    "  - \u0430dmin",
    "    - a<b>&amp;",
  ].join(NL);
  assert(seed.run([{ command: "board.mindmap.add", input: { outline, x: 3000, y: 0 } }]) !== null);
  const written = mindMapsBody(
    [...seed.board.blocks().values()],
    [...seed.board.connectors().values()],
  );
  // The list under the heading is what is pasted back.
  const list = written.split(NL).filter((line) => line.trimStart().startsWith("- ")).join(NL);
  assertEquals(pastedOutline(list), 4);
  assertEquals(
    parseOutline(list).map((item) => item.text),
    parseOutline(outline).map((i) => i.text),
  );
  const note = pasteNote(seed, list);
  const answer = seed.run(mindMapPasteCalls([note], list, { at: { x: 0, y: 5000 } }));
  assert(answer?.type === "done", "the paste as a map");
  const again = (answer.created ?? []).map((id) => seed.board.block(id)?.text);
  assertEquals(again, [
    "\u{1F680} Launch caf\u00E9",
    "\u05E9\u05DC\u05D5\u05DD \u05E2\u05D5\u05DC\u05DD",
    "\u0430dmin",
    "a<b>&amp;",
  ]);
  seed.actor.close();
});

Deno.test("hostile: a list the command refuses keeps the note and changes nothing", () => {
  const seed = seeded("sticky");
  const note = pasteNote(seed, LIST);
  const before = seed.state();
  const hostile = [
    "",
    ["- Topic", "- Second root"].join(NL),
    ["- Topic", ...Array.from({ length: 2_001 }, () => "  - leaf")].join(NL),
    Array.from({ length: 33 }, (_, at) => `${"  ".repeat(at)}- deep`).join(NL),
  ];
  for (const outline of hostile) {
    const answer = seed.run(mindMapPasteCalls([note], outline, { at: AT }));
    assertEquals(answer, null, outline.slice(0, 30));
    assertEquals(seed.state(), before, "nothing changed");
  }
  seed.actor.close();
});

Deno.test("hostile: prototype and script-shaped words become plain text and a second paste is its own change", () => {
  const seed = seeded("sticky");
  const outline = ["- __proto__", "  - constructor", "  - <script>alert(1)</script>"].join(NL);
  const note = pasteNote(seed, outline);
  const answer = seed.run(mindMapPasteCalls([note], outline, { at: AT }));
  assert(answer?.type === "done");
  assertEquals(
    (answer.created ?? []).map((id) => seed.board.block(id)?.text),
    ["__proto__", "constructor", "<script>alert(1)</script>"],
  );
  // Pasting the same list again is a new map, never a merge into the first.
  const second = pasteNote(seed, outline);
  const again = seed.run(mindMapPasteCalls([second], outline, { at: { x: 0, y: 6000 } }));
  assert(again?.type === "done");
  assertEquals(new Set([...(answer.created ?? []), ...(again.created ?? [])]).size, 6);
  seed.actor.close();
});
