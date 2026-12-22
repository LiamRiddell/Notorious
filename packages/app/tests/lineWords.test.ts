/**
 * @module
 * What is said of a line selected alone (#1830, boardMirror.ts `lineWords`): where it runs by the
 * name of the block at each end, its label when it has one, a free end as a point on the board, and
 * a block the board lost as a point too; script-shaped and oversized text is only words.
 */
import "#every-plugin-page";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { lineWords } from "../src/boardMirror.ts";

/**
 * The blocks of a small board, by id: a note named Review, a sticky holding Ship, and one with no
 * words at all.
 */
const BLOCKS = new Map([
  ["review", { kind: "note", title: "Review", text: "" }],
  ["ship", { kind: "sticky", title: "", text: "Ship\nmore" }],
  ["blank", { kind: "sticky", title: "", text: "" }],
]);

const lookup = (id: string) => (BLOCKS.has(id) ? BLOCKS.get(id) : undefined);

Deno.test("line words: where a line runs by its blocks' names, and its label", () => {
  assertEquals(
    lineWords({ from: "review", to: "ship", label: "" }, lookup),
    "Line from Review to Ship",
  );
  assertEquals(
    lineWords({ from: "review", to: "ship", label: "yes" }, lookup),
    "Line from Review to Ship, label: yes",
  );
  // A block with no words is named by its kind.
  assertEquals(
    lineWords({ from: "blank", to: "review", label: "" }, lookup),
    "Line from Sticky to Review",
  );
});

Deno.test("line words: a free end, a lost block and hostile text are words, never a failure", () => {
  // A free end and a block the board lost are points; any text is only words.
  assertEquals(
    lineWords({ from: { x: 1, y: 2 }, to: "ship", label: "" }, lookup),
    "Line from a point on the board to Ship",
  );
  assertEquals(
    lineWords({ from: "gone", to: "review", label: "" }, lookup),
    "Line from a point on the board to Review",
  );
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(
      lineWords({ from: word, to: word, label: word }, () => undefined),
      `Line from a point on the board to a point on the board, label: ${word}`,
    );
  }
  const script = "<script>alert(1)</script>";
  assertEquals(
    lineWords({ from: "review", to: "ship", label: script }, lookup),
    `Line from Review to Ship, label: ${script}`,
  );
  const long = "x".repeat(100_000);
  const said = lineWords({ from: "review", to: "ship", label: long }, lookup);
  assertEquals(said.startsWith("Line from Review to Ship, label: x"), true);
  assertEquals(
    lineWords({ from: "review", to: "ship", label: Number.NaN }, lookup),
    "Line from Review to Ship",
  );
});
