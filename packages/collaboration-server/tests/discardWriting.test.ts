/**
 * A text put back line by line (`discardWriting.ts`, #3999): one nobody touched comes out as it went
 * in, whatever marks lie over its line breaks; what the block's type doesn't take is left off and
 * counted when the author had changed it; words that changed since keep the text; and a text as long
 * and as marked as a board takes is put back in time.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, present } from "#test-kit";
import { seededRandom } from "@notorious/model";
import { joinMarks, type RichTextRule } from "@notorious/model/blocks";
import { INLINE_MARKS, type LineFormat, LIST_STYLES, type TextMark } from "@notorious/protocol";
import { writtenBack, writtenCalls, type WrittenText } from "../src/discardWriting.ts";
import { PLAIN } from "../src/formatTrack.ts";

const EVERYTHING: RichTextRule = { marks: INLINE_MARKS, lists: true };
const FACE = String.fromCodePoint(0x1f600);

/**
 * A text with marks and lists at random places, marks over its line breaks and empty lines included.
 */
function randomText(random: () => number): WrittenText {
  const words = Array.from(
    { length: 1 + Math.floor(random() * 6) },
    () => ["", "a", `b ${FACE}`, "some words"][Math.floor(random() * 4)] ?? "",
  );
  const text = words.join("\n");
  // Up to four runs that may touch, overlap and end in the middle of an emoji's two halves.
  const marks: TextMark[] = [];
  for (let each = 0; each < 4 && text !== ""; each++) {
    const from = Math.floor(random() * text.length);
    const to = from + 1 + Math.floor(random() * (text.length - from));
    const mark = present(["bold", "italic", "strike"][Math.floor(random() * 3)], "a mark");
    marks.push({ from, to, mark: present(INLINE_MARKS.find((one) => one === mark), "a mark") });
  }
  const lines = words.flatMap((_, line) => {
    const list = LIST_STYLES[Math.floor(random() * 8)];
    return list === undefined ? [] : [{ line, list }];
  });
  if (marks.length === 0 && lines.length === 0) return { text, format: PLAIN };
  return {
    text,
    format: {
      ...(marks.length === 0 ? {} : { marks: joinMarks(marks) }),
      ...(lines.length === 0 ? {} : { lines }),
    },
  };
}

Deno.test("text put back: one nobody touched comes out as it went in, mark for mark", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const written = randomText(seededRandom(seed));
    const back = writtenBack(written, written, written, EVERYTHING);
    assertEquals(back, { written, kept: false }, `seed ${seed}`);
    assertEquals(writtenCalls("b", written, written), []);
  }
});

Deno.test("text put back: what was there before comes back when nobody changed it since", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const random = seededRandom(seed);
    const [before, wrote] = [randomText(random), randomText(random)];
    assertEquals(writtenBack(before, wrote, wrote, EVERYTHING), { written: before, kept: false });
  }
});

Deno.test("text put back: a type that takes no formatting gets the words, and counts what stays off", () => {
  const list = { text: "a\nb", format: { lines: [{ line: 0, list: "check" as const }] } };
  const plain = { text: "a\nb", format: PLAIN };
  // The author took the box off, and the type now takes none, so that can't go back.
  assertEquals(writtenBack(list, plain, plain), { written: plain, kept: true });
  // The author put the box on, and the switch of type took it off again.
  assertEquals(writtenBack(plain, list, plain), { written: plain, kept: false });
  const bold = { text: "a", format: { marks: [{ from: 0, to: 1, mark: "bold" as const }] } };
  assertEquals(writtenBack(bold, { text: "a", format: PLAIN }, { text: "a", format: PLAIN }), {
    written: { text: "a", format: PLAIN },
    kept: true,
  });
});

Deno.test("text put back: words that changed since, and a change on a line that goes, keep the text", () => {
  const [before, wrote] = [{ text: "a", format: PLAIN }, { text: "a\nb", format: PLAIN }];
  assertEquals(writtenBack(before, wrote, { text: "a\nc", format: PLAIN }, EVERYTHING), null);
  const ticked = { text: "a\nb", format: { lines: [{ line: 1, list: "checked" as const }] } };
  assertEquals(writtenBack(before, wrote, ticked, EVERYTHING), null);
  // Empty texts and hostile words are texts like any other.
  const empty = { text: "", format: PLAIN };
  assertEquals(writtenBack(empty, empty, empty), { written: empty, kept: false });
  const hostile = { text: "__proto__\nconstructor", format: PLAIN };
  assertEquals(writtenBack(hostile, wrote, wrote), { written: hostile, kept: false });
});

Deno.test("text put back: a long text with ten thousand marks is put back in time", () => {
  const words = Array.from(
    { length: 10_000 },
    (_, line) => `Task ${String(line).padStart(5, "0")}`,
  );
  const marks = words.map((_, line) => ({
    from: line * 11,
    to: line * 11 + 4,
    mark: "bold" as const,
  }));
  const lines: LineFormat[] = words.map((_, line) => ({ line, list: "check" }));
  const before = { text: words.join("\n"), format: { marks, lines } };
  const wrote = { text: before.text.replace("Task 05000", "Done 05000"), format: { marks, lines } };
  const now = {
    text: wrote.text,
    format: { marks, lines: lines.with(9_999, { line: 9_999, list: "checked" }) },
  };
  const started = performance.now();
  const back = writtenBack(before, wrote, now, EVERYTHING);
  assertFasterThan(performance.now() - started, 400, "putting back ten thousand lines");
  assert(back !== null && !back.kept);
  assertEquals(back.written, { text: before.text, format: now.format });
});
