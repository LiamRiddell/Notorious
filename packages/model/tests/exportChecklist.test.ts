/**
 * @module
 * A note's checklist through every export (#1742, note.md section 19 item 7): a task line, open
 * (`- [ ]`) or checked (`- [x]`), keeps its marker and its place in the Markdown file, in the JSON
 * Canvas node's text and in the CSV text cell, so a board exported and read elsewhere still has its
 * checklist. Hostile: markup and prototype words in a task, an indented task, and CRLF line ends.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { exportBoard } from "../module.ts";
import { jsonCanvasProblem } from "./jsonCanvasSpecification.ts";
import { block, boardOf } from "./kindSamples.ts";

/**
 * The lines of a checklist, open and checked, one nested.
 */
const TASKS = ["- [ ] Book seats", "- [x] Pay", "  - [ ] Nested one", "  - [x] Nested two"];

/**
 * A board of one note whose text is \`lines\` under a first line of prose.
 */
function noteBoard(lines: readonly string[], separator = "\n") {
  return boardOf([
    block({ id: "n1", kind: "note", title: "Plan", text: ["Plan", ...lines].join(separator) }),
  ]);
}

Deno.test("export: a note's task lines keep their markers in the Markdown file", () => {
  const [file] = exportBoard(noteBoard(TASKS), "markdown");
  const text = file?.text ?? "";
  for (const line of TASKS) assert(text.includes(`${line}\n`), `${line} kept in the Markdown`);
  // Open and checked stay told apart, in their order.
  assert(text.indexOf("- [ ] Book seats") < text.indexOf("- [x] Pay"));
});

Deno.test("export: a note's task lines keep their markers in the JSON Canvas node and the CSV cell", () => {
  const [canvas] = exportBoard(noteBoard(TASKS), "canvas");
  assertEquals(jsonCanvasProblem(canvas?.text ?? ""), null);
  const node = JSON.parse(canvas?.text ?? "{}").nodes[0];
  for (const line of TASKS) assert(node.text.includes(line), `${line} kept in the node`);
  const [csv] = exportBoard(noteBoard(TASKS), "csv");
  for (const line of TASKS) assert((csv?.text ?? "").includes(line), `${line} kept in the CSV`);
});

Deno.test("export: hostile: a task of markup, prototype words or CRLF is written as text, markers kept", () => {
  const hostile = [
    "- [ ] <script>alert(1)</script>",
    ...PROTOTYPE_WORDS.map((word) => `- [x] ${word}`),
  ];
  for (const format of ["markdown", "canvas", "csv"] as const) {
    const [file] = exportBoard(noteBoard(hostile), format);
    const written = format === "canvas"
      ? String(JSON.parse(file?.text ?? "{}").nodes[0].text)
      : file?.text ?? "";
    for (const line of hostile) assert(written.includes(line), `${line} kept in ${format}`);
  }
  const [crlf] = exportBoard(noteBoard(["- [ ] a", "- [x] b"], "\r\n"), "markdown");
  assert((crlf?.text ?? "").includes("- [ ] a") && (crlf?.text ?? "").includes("- [x] b"));
});
