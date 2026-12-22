/**
 * @module
 * One name as the name label layer draws it (`nameLabels.ts`): the block, where it is, its text, its
 * form and everything a header says besides, and the cull's `shownLabel`, which works one out
 * from a block and hands back the same object while nothing about it changed, so a pan or a zoom
 * allocates nothing for the names it draws again.
 */
import type { HeaderTone } from "@notorious/model/blocks";
import type { NameLabel, SceneBlock } from "./blocks/drawing.ts";
import {
  type DrawnAction,
  drawnActions,
  NO_ACTIONS,
  NO_BUTTONS,
  NO_SHARED,
  sameActions,
} from "./headerActions.ts";
import type { Rect } from "./camera.ts";
import { steadyForm } from "./headerHysteresis.ts";
import { type HeaderMarks, markOf, NO_MARKS } from "./headerMarks.ts";

/**
 * How a name is drawn: a plain band of text as wide as its block (a frame's), or a block
 * header's name pill, whole with its title or as the chip with its icon alone.
 */
export type LabelForm = "band" | "full" | "chip";

/**
 * One name as the layer draws it: its block, where the block is on the board, and its text.
 */
export interface DrawnLabel {
  readonly id: string;
  /**
   * The block's own rectangle, in board units: the name sits above its top edge.
   */
  readonly rect: Rect;
  readonly band: number;
  readonly inset: number;
  readonly text: string;
  /**
   * Whether the text is the placeholder of a block with no name, drawn in the subtle color.
   */
  readonly placeholder: boolean;
  /**
   * The kit icon of a block header, or null for a plain band.
   */
  readonly icon: string | null;
  /**
   * The tone of a header's icon, or null for the neutral one.
   */
  readonly tone: HeaderTone | null;
  /**
   * The letter a header draws in place of its icon, or empty for the icon.
   */
  readonly mark: string;
  readonly form: LabelForm;
  /**
   * A header's action pill buttons, shown while its block is highlighted, and whether the block
   * is folded now, which way its chevron points.
   */
  readonly actions: readonly DrawnAction[];
  readonly collapsed: boolean;
  /**
   * Whether the block is locked in place: its header draws a lock after the title and offers no
   * chevron (§3.3).
   */
  readonly locked: boolean;
  /**
   * Who else holds the block and whether the find bar matched it: the pill's edge and the mark
   * after the title (§3.3).
   */
  readonly marks: HeaderMarks;
  /**
   * The summary after a full header's title ("Total 1,240.00"), or empty for none: its slot, with
   * its gap, is drawn only when it is not (§3.4).
   */
  readonly summary: string;
  /**
   * The block's width on screen, in pixels, rounded down to a `ROOM_STEP`: the most room a
   * header's title has. A zoom changes it only when it crosses a step, so the pills are laid out
   * again a few times a doubling of the zoom rather than every frame, and never wider than the
   * block.
   */
  readonly room: number;
}

/**
 * The step a header's room is rounded down to, in screen pixels.
 */
export const ROOM_STEP = 16;

/**
 * The labels last drawn, by block: a cull that finds a block's label unchanged hands back the
 * same object, so a pan or zoom allocates nothing for the names it draws again (cleared past
 * `MAX_KEPT_LABELS`, a board's worth).
 */
const LAST_LABELS = new Map<string, DrawnLabel>();

/**
 * The most labels kept for reuse before the store is cleared.
 */
const MAX_KEPT_LABELS = 50_000;

/**
 * The name a labeled block shows at `zoom`, or null when it shows none: while it is edited
 * (its editor draws the name, a header's pill included), when it is narrower on screen than the
 * label's `minimumWidth`, or when its rectangle or the zoom is not a number it can be drawn at. A
 * header takes the form its block's width on screen gives it.
 */
export function shownLabel(
  id: string,
  label: NameLabel,
  block: SceneBlock,
  rect: Rect,
  zoom: number,
  editing: boolean,
  marks: HeaderMarks = NO_MARKS,
  total?: string,
): DrawnLabel | null {
  if (editing || !Number.isFinite(zoom) || zoom <= 0) return null;
  const placed = Number.isFinite(rect.x) && Number.isFinite(rect.y) && Number.isFinite(rect.w);
  if (!placed) return null;
  // A header's form holds back from growing until its width is a step past the threshold (§3.2).
  const form: LabelForm | null = label.icon === undefined
    ? (rect.w * zoom >= label.minimumWidth ? "band" : null)
    : steadyForm(id, rect.w * zoom, label.minimumWidth);
  if (form === null) return null;
  const { text, placeholder } = label.text(block);
  const icon = label.icon ?? null;
  const tone = label.tone ?? null;
  const actions = form === "band"
    ? NO_ACTIONS
    : drawnActions(label.actions ?? NO_SHARED, label.buttons?.(block) ?? NO_BUTTONS, block);
  const { band, inset } = label;
  const collapsed = block.collapsed;
  const locked = block.locked === true;
  const mark = markOf(label.mark?.(block) ?? "");
  const summary = form === "band" ? "" : label.summary?.(block, total) ?? "";
  const room = Math.floor((rect.w * zoom) / ROOM_STEP) * ROOM_STEP;
  // The label drawn last for the block, handed back when every field is the same.
  const last = LAST_LABELS.get(id);
  const same = last !== undefined && last.rect.x === rect.x && last.rect.y === rect.y &&
    last.rect.w === rect.w && last.text === text && last.placeholder === placeholder &&
    last.form === form && last.room === room && last.collapsed === collapsed &&
    last.mark === mark && last.band === band && last.inset === inset && last.icon === icon &&
    last.tone === tone && last.locked === locked && last.marks === marks &&
    last.summary === summary && sameActions(last.actions, actions);
  if (same) return last;
  if (LAST_LABELS.size >= MAX_KEPT_LABELS) LAST_LABELS.clear();
  const drawn = {
    id,
    rect,
    band,
    inset,
    text,
    placeholder,
    icon,
    tone,
    mark,
    form,
    actions,
    collapsed,
    locked,
    marks,
    summary,
    room,
  };
  LAST_LABELS.set(id, drawn);
  return drawn;
}

/**
 * Whether two drawn labels look the same: the same place, size and text.
 */
export function sameLabel(one: DrawnLabel, other: DrawnLabel): boolean {
  return one.rect.x === other.rect.x && one.rect.y === other.rect.y &&
    one.rect.w === other.rect.w && one.band === other.band && one.inset === other.inset &&
    one.text === other.text && one.placeholder === other.placeholder &&
    one.icon === other.icon && one.tone === other.tone && one.mark === other.mark &&
    one.form === other.form &&
    one.room === other.room &&
    sameActions(one.actions, other.actions) &&
    one.collapsed === other.collapsed && one.locked === other.locked && one.marks === other.marks &&
    one.summary === other.summary;
}
