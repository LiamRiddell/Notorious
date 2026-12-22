/**
 * @module
 * Bold, italic, underline and strikethrough over the whole text of the selected blocks (#170,
 * ADR-0121), as Ctrl+B, Ctrl+I, Ctrl+U and Ctrl+Shift+X do with blocks selected and no edit open:
 * on over every sticky, text block and shape that takes the mark, unless every one of them is
 * marked all through already, then off. Notes, frames and locked blocks are left out without a
 * word, as the reference whiteboard leaves a note out of a mixed selection. All of it is one change
 * and one undo step. In an edit, the keys work on the field being edited, and in a note, whose text
 * is Markdown, they write its Markdown instead (#203). A text color or a highlight (#211) is set
 * the same way with the color chosen, or taken away with null: in an edit over the selection or at
 * the caret, with blocks selected over the whole text of each text block and shape. Shared by the
 * board controller, the toolbar's text sections and the story harness, so a story formats exactly
 * as the app does.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Ctrl+B, blocks selected"] --> TAKE["The blocks that take bold, unlocked, with text"]
 *   TAKE -->|"all bold all through"| OFF["board.blocks.format, value false"]
 *   TAKE -->|"otherwise"| ON["board.blocks.format, value true"]
 *   COLOR["app.text.color, blocks selected"] --> TAKES["The blocks that take the mark"]
 *   TAKES -->|"the color, or null"| SET["board.blocks.format"]
 * ```
 */
import type { SceneBlock } from "@notorious/canvas";
import { blockDefinition, type InlineMark, type ListStyle } from "@notorious/model/blocks";
import type { MarkdownFormat } from "@notorious/commands";
import type { CommandCall } from "./edits.ts";

/**
 * Whether a block's kind takes `mark` and the block holds text it can go over.
 */
function takesMark(block: SceneBlock, mark: InlineMark): boolean {
  const marks = blockDefinition(block.kind)?.fields.richText?.marks ?? [];
  return marks.includes(mark) && !block.locked && block.text.length > 0;
}

/**
 * How much of a block's text `mark` covers: all of it, some of it, or none.
 */
function coverageOf(block: SceneBlock, mark: InlineMark): "all" | "some" | "none" {
  let covered = 0;
  let touched = false;
  let whole = true;
  const runs = (block.marks ?? []).filter((each) => each.mark === mark)
    .toSorted((left, right) => left.from - right.from);
  for (const run of runs) {
    if (run.to <= run.from) continue;
    touched = true;
    if (run.from > covered) whole = false;
    covered = Math.max(covered, run.to);
  }
  if (!touched) return "none";
  return whole && covered >= block.text.length ? "all" : "some";
}

/**
 * Whether `mark` covers all of a block's text.
 */
function markedThrough(block: SceneBlock, mark: InlineMark): boolean {
  return coverageOf(block, mark) === "all";
}

/**
 * What a toolbar toggle for `mark` shows over the selected blocks (#203): on when it covers the
 * whole text of every block that takes it, off when it covers none of any, mixed otherwise;
 * off when no selected block takes it. Each block's runs are read once.
 */
export function wholeTextState(blocks: readonly SceneBlock[], mark: InlineMark): boolean | "mixed" {
  let all = true;
  let none = true;
  for (const block of blocks) {
    if (!takesMark(block, mark)) continue;
    const coverage = coverageOf(block, mark);
    if (coverage !== "all") all = false;
    if (coverage !== "none") none = false;
    if (!all && !none) return "mixed";
  }
  if (none) return false;
  return all ? true : "mixed";
}

/**
 * The call that turns `mark` on or off over the whole text of each block of `blocks` that takes
 * it, `board.blocks.format`; null when no block does.
 */
export function formatSelectionCall(
  blocks: readonly SceneBlock[],
  mark: InlineMark,
): CommandCall | null {
  const marked = blocks.filter((block) => takesMark(block, mark));
  if (marked.length === 0) return null;
  const off = marked.every((block) => markedThrough(block, mark));
  const ids = marked.map((block) => block.id);
  return { command: "board.blocks.format", input: { ids, mark, value: !off } };
}

/**
 * What formatting the selection reads and runs.
 */
export interface FormatPorts {
  selection(): readonly string[];
  block(id: string): SceneBlock | undefined;
  run(calls: readonly CommandCall[]): Promise<boolean>;
}

/**
 * Turns `mark` on or off over the whole text of the selected blocks, as one change; nothing when
 * no selected block takes it.
 */
export async function formatSelection(ports: FormatPorts, mark: InlineMark): Promise<void> {
  const blocks = ports.selection().flatMap((id) => ports.block(id) ?? []);
  const call = formatSelectionCall(blocks, mark);
  if (call !== null) await ports.run([call]);
}

/**
 * The value `mark` holds over the whole of a block's text: the one value when runs of a single
 * value cover all of it, `none` when no run of it touches the text, `mixed` otherwise.
 */
function wholeValueOf(block: SceneBlock, mark: InlineMark): string {
  const values = new Set<string>();
  for (const run of block.marks ?? []) {
    if (run.mark === mark && run.to > run.from) values.add(String(run.value ?? ""));
  }
  if (values.size === 0) return "none";
  const [only] = values;
  return values.size === 1 && only !== undefined && markedThrough(block, mark) ? only : "mixed";
}

/**
 * What a toolbar color control for `mark` shows over the selected blocks (#211): the color every
 * block that takes it holds over its whole text, `none` when none holds it anywhere or no block
 * takes it, `mixed` otherwise. Each block's runs are read once.
 */
export function wholeTextColor(blocks: readonly SceneBlock[], mark: InlineMark): string {
  let shown: string | undefined;
  for (const block of blocks) {
    if (!takesMark(block, mark)) continue;
    const value = wholeValueOf(block, mark);
    if (shown !== undefined && shown !== value) return "mixed";
    shown = value;
  }
  return shown ?? "none";
}

/**
 * The ids of the blocks of `blocks` whose whole text `mark` can go over: of a kind that takes it,
 * unlocked, with text (#211).
 */
export function colorTargets(blocks: readonly SceneBlock[], mark: InlineMark): string[] {
  return blocks.filter((block) => takesMark(block, mark)).map((block) => block.id);
}

/**
 * The call that sets `mark` to `value` over the whole text of each block of `blocks` that takes
 * it, or takes it away with null, `board.blocks.format` (#211); null when no block does.
 */
export function colorSelectionCall(
  blocks: readonly SceneBlock[],
  mark: InlineMark,
  value: string | null,
): CommandCall | null {
  const ids = colorTargets(blocks, mark);
  if (ids.length === 0) return null;
  return { command: "board.blocks.format", input: { ids, mark, value } };
}

/**
 * Sets `mark` to `value` over the whole text of the selected blocks, or takes it away, as one
 * change; nothing when no selected block takes it.
 */
export async function colorSelection(
  ports: FormatPorts,
  mark: InlineMark,
  value: string | null,
): Promise<void> {
  const blocks = ports.selection().flatMap((id) => ports.block(id) ?? []);
  const call = colorSelectionCall(blocks, mark, value);
  if (call !== null) await ports.run([call]);
}

/**
 * A color or a highlight chosen in an open edit (#211): set over the selection or at the caret
 * where the field takes it, nothing in a field that does not (a sticky's, a note's). False with
 * no edit open, so the caller colors the selected blocks instead.
 */
export function colorInEdit(
  edits: EditFormatting,
  mark: InlineMark,
  value: string | null,
): boolean {
  if (edits.phase === "idle") return false;
  edits.setMark(mark, value);
  return true;
}

/**
 * The marks a note's Markdown writes for a mark key: bold, italic and strikethrough; underline,
 * which Markdown has none of, writes nothing.
 */
const MARKDOWN_OF: ReadonlyMap<unknown, MarkdownFormat> = new Map<unknown, MarkdownFormat>([
  ["bold", "bold"],
  ["italic", "italic"],
  ["strike", "strike"],
]);

/**
 * What formatting needs of the board's edit: whether one is open, and its mark, list and
 * Markdown verbs, each false when the field that has the keyboard takes none.
 */
export interface EditFormatting {
  readonly phase: string;
  toggleMark(mark: InlineMark): boolean;
  /**
   * Sets a mark that holds a value (a color, a highlight) to `value`, or takes it away with null,
   * over the selection or at the caret (#211); false when the field takes no such mark.
   */
  setMark(mark: InlineMark, value: string | null): boolean;
  toggleList(list: ListStyle): boolean;
  markdown(format: MarkdownFormat): boolean;
}

/**
 * A mark key or toolbar toggle in an open edit (#170, #203): the mark over the selection or at
 * the caret where the field takes it, else the mark's Markdown in a note's text. False with no
 * edit open, so the caller formats the selected blocks instead.
 */
export function formatInEdit(edits: EditFormatting, mark: InlineMark): boolean {
  if (edits.phase === "idle") return false;
  if (edits.toggleMark(mark)) return true;
  const markdown = MARKDOWN_OF.get(mark);
  if (markdown !== undefined) edits.markdown(markdown);
  // An edit is open: whatever the field took, the selected blocks are left as they are.
  return true;
}

/**
 * A list key or toolbar toggle in an open edit (#170, #203): the text block's list lines, else
 * the list's Markdown markers in a note's text; nothing in a sticky or a shape.
 */
export function listInEdit(edits: EditFormatting, list: ListStyle): boolean {
  if (edits.toggleList(list)) return true;
  // A checklist in a note is its Markdown task line, `- [ ] `; a done item is only ever pressed.
  return list === "bullet" || list === "ordered" || list === "check" ? edits.markdown(list) : false;
}
