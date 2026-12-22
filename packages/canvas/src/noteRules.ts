/**
 * @module
 * The rules of a note's quote and divider lines on the canvas (#1742, #1839, note.md section 3): a
 * divider line is a 1 pixel `border` rule across the middle of its 24 row, and a quote line has a
 * 2 pixel `border-strong` rule down its row at the card's side padding, as the kit's note rows draw
 * them (`.nui-note-text[data-row]`). The text of those lines is drawn by the note's Markdown view
 * (`noteMarkdownView.ts`) with its markers taken out; these rules are what the markers stood for, so
 * the middle drawing and the close card agree row for row and the 35% swap moves none. The rules go
 * in the card's own Graphics (one rect each), so they cost no texture, and only for the rows that
 * fit in the card.
 */
import { parseMarkdownLine } from "@notorious/model/blocks";
import type { SceneTheme } from "./sceneTheme.ts";
import { linePlacement } from "./blockSprite/lineLayout.ts";
import { type SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { BodyInset, ShapePen, TextStyle } from "./blocks/drawing.ts";

/**
 * The width of a quote's rule, the kit's `stroke-emphasis`, and of a divider's, its hairline.
 */
const QUOTE_RULE_WIDTH = 2;
const DIVIDER_RULE_WIDTH = 1;

/**
 * One rule to draw, in board units from the card's corner.
 */
export interface NoteRule {
  readonly kind: "quote" | "divider";
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The rules of `block`'s quote and divider lines among the rows that fit, placed as the note's lines
 * are (`linePlacement` with the note's body inset and `body`'s type size and alignment). A line a
 * sum reads as, or a blank one, has none.
 */
export function noteRules(
  block: SceneBlock,
  body: TextStyle,
  inset: BodyInset,
): NoteRule[] {
  if (block.collapsed || block.text === "") return [];
  const placed = linePlacement(block, body, [], false, inset);
  const rules: NoteRule[] = [];
  for (let index = 0; index < placed.lines.count; index++) {
    const line = placed.lines.line(index)?.text ?? "";
    const kind = parseMarkdownLine(line).kind;
    if (kind !== "quote" && kind !== "divider") continue;
    const y = placed.top + index * placed.lineHeight;
    rules.push(
      kind === "quote" ? { kind, x: placed.inset, y, w: QUOTE_RULE_WIDTH, h: placed.lineHeight } : {
        kind,
        x: placed.inset,
        y: y + Math.floor((placed.lineHeight - DIVIDER_RULE_WIDTH) / 2),
        w: Math.max(0, block.w - placed.inset * 2),
        h: DIVIDER_RULE_WIDTH,
      },
    );
  }
  return rules;
}

/**
 * Draws the rules of `block`'s quote and divider lines into `card`: a divider in `theme.border`, a
 * quote in the strong border color the kit draws a quote's rule in.
 */
export function drawNoteRules(
  card: ShapePen,
  block: SceneBlock,
  body: TextStyle,
  inset: BodyInset,
  theme: SceneTheme,
): void {
  for (const rule of noteRules(block, body, inset)) {
    const color = rule.kind === "quote" ? theme.frameBorder : theme.border;
    card.rect(rule.x, rule.y, rule.w, rule.h).fill({ color, alpha: 1 });
  }
}
