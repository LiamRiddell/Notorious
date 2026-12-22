/**
 * @module
 * A note's Markdown as the canvas's middle drawing and an image of the board draw it (#1742,
 * ADR-0463): each line the card draws as prose is read by the model's one parser, its markers taken
 * out, its bold, italic, strike, code and link as the marks the canvas already draws, its list
 * items as list lines, its checklist boxes as ballot box characters, so the lines below 35% match
 * the card's above it, row for row. A line Solve answered or that reads as a sum is left as typed.
 * The block's own text is never changed; this is the copy that is drawn.
 */
import {
  type LineFormat,
  markdownRuns,
  parseMarkdownLine,
  readsAsExpression,
  type TextMark,
} from "@notorious/model/blocks";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { LineResult } from "./noteLayout.ts";

/**
 * The characters a checklist box is drawn as: open and checked.
 */
const OPEN_BOX = "\u2610 ";
const CHECKED_BOX = "\u2611 ";

/**
 * The most lines read; a note's card draws no more.
 */
const MAX_VIEW_LINES = 400;

/**
 * The marks of one line's runs, from `start` in the text drawn: code is a gray highlight, the
 * canvas having no code mark.
 */
function marksOf(line: string, start: number): { text: string; marks: TextMark[] } {
  const marks: TextMark[] = [];
  let text = "";
  for (const run of markdownRuns(line)) {
    const from = start + text.length;
    text += run.text;
    const to = start + text.length;
    if (to <= from) continue;
    if (run.bold) marks.push({ from, to, mark: "bold" });
    if (run.italic) marks.push({ from, to, mark: "italic" });
    if (run.strike) marks.push({ from, to, mark: "strike" });
    if (run.code) marks.push({ from, to, mark: "highlight", value: "gray" });
    if (run.href !== null) marks.push({ from, to, mark: "link", value: run.href });
  }
  return { text, marks };
}

/**
 * Note `block` as it is drawn: its text with the Markdown markers out and the marks and list lines
 * that stand for them, line for line (a line never joins another, so Solve's results keep their
 * lines), given `results` for the lines Solve answered.
 */
export function noteMarkdownView(block: SceneBlock, results: readonly LineResult[]): SceneBlock {
  const answered = new Set(results.map((result) => result.line));
  const source = block.text.split("\n").slice(0, MAX_VIEW_LINES);
  const marks: TextMark[] = [];
  const formats: LineFormat[] = [];
  let text = "";
  source.forEach((line, index) => {
    if (index > 0) text += "\n";
    if (answered.has(index) || readsAsExpression(line)) {
      text += line;
      return;
    }
    const parsed = parseMarkdownLine(line);
    if (parsed.kind === "bullet" || parsed.kind === "ordered") {
      formats.push({
        line: index,
        list: parsed.kind === "bullet" ? "bullet" : "ordered",
        indent: parsed.indent,
      });
    }
    const box = parsed.kind === "check" ? (parsed.checked === true ? CHECKED_BOX : OPEN_BOX) : "";
    const start = text.length + box.length;
    const read = marksOf(line.slice(parsed.start), start);
    text += box + read.text;
    marks.push(...read.marks);
    // A heading is bold, a checked item struck, as the card sets them.
    if (parsed.kind === "heading" && read.text !== "") {
      marks.push({ from: start, to: start + read.text.length, mark: "bold" });
    }
    if (parsed.kind === "check" && parsed.checked === true && read.text !== "") {
      marks.push({ from: start, to: start + read.text.length, mark: "strike" });
    }
  });
  return { ...block, text, marks, lines: formats };
}
