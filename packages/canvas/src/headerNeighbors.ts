/**
 * @module
 * Headers that would collide, resolved (design specification §3.2, Neighbors): after the names of
 * the blocks on screen are worked out, the headers are taken in paint order, lowest first.
 *
 * 1. A full header whose name pill would overlap another header's pill, or cover another block's
 *    body by more than `BODY_TOUCH_PIXELS`, becomes a chip.
 * 2. A chip that would overlap another chip is hidden, unless it is selected or hovered.
 * 3. A selected or hovered block's header always shows, in its widest form, over its neighbors.
 *
 * It runs over the headers already capped at `MAXIMUM_HEADERS`, as one sort and one sweep for the
 * pills and another for the chips, and allocates only for the headers it changes.
 *
 * ```mermaid
 * flowchart LR
 *   IN["Drawn labels, paint order"] --> BOX["Screen boxes: full width, or 32"]
 *   BOX --> SWEEP1["Sort by start, sweep:<br/>full pills that overlap"]
 *   SWEEP1 --> CHIP["Lower full header: chip<br/>(a body in the way: chip)"]
 *   CHIP --> SWEEP2["Sweep the chips"]
 *   SWEEP2 --> HIDE["Lower chip: hidden"]
 *   HIDE --> OUT["Labels in order, forms changed"]
 * ```
 */
import type { Camera, Rect } from "./camera.ts";
import { HEADER_GAP_PIXELS, HEADER_HEIGHT_PIXELS } from "./blockHeaders.ts";
import { fullHeaderWidth } from "./headerWidths.ts";
import type { DrawnLabel } from "./drawnLabels.ts";

/**
 * Where a header sits on screen, in pixels, and its place in paint order.
 */
interface HeaderBox {
  readonly index: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly keep: boolean;
}

/**
 * A chip's side, in screen pixels.
 */
const CHIP_PIXELS = HEADER_HEIGHT_PIXELS;

/**
 * The band a header takes above its block, in screen pixels.
 */
const BAND_PIXELS = HEADER_HEIGHT_PIXELS + HEADER_GAP_PIXELS;

/**
 * How far a pill may reach over the edge of another block's body, in screen pixels, and still show
 * its name. A heading set just above a row of frames, as agents and people both lay boards out,
 * touches the names by a pixel or two at the zoom that fits the board: the edge of a block is
 * empty, and a frame that loses its name for it says less than the overlap hides.
 */
const BODY_TOUCH_PIXELS = 8;

/**
 * The boxes of the headers of `labels` on screen at `camera`, each as wide as `widthOf` says.
 */
function boxesOf(
  labels: readonly DrawnLabel[],
  camera: Camera,
  keep: ReadonlySet<string>,
  widthOf: (label: DrawnLabel, index: number) => number,
): HeaderBox[] {
  const boxes: HeaderBox[] = [];
  labels.forEach((label, index) => {
    if (label.form === "band") return;
    const left = (label.rect.x - camera.x) * camera.zoom;
    const top = (label.rect.y - camera.y) * camera.zoom - BAND_PIXELS;
    boxes.push({ index, left, top, right: left + widthOf(label, index), keep: keep.has(label.id) });
  });
  return boxes;
}

/**
 * The full pill's width of `label` on screen: its title and fixed parts, never wider than its
 * block, and never narrower than a chip.
 */
function pillWidth(label: DrawnLabel, zoom: number): number {
  const block = Math.max(label.rect.w * zoom, CHIP_PIXELS);
  return Math.min(fullHeaderWidth(label.text, label.summary), block);
}

/**
 * For each box, the boxes it overlaps, found by sorting by start and sweeping: an overlap needs
 * the later box to start before the earlier ends and the two to share some of their height.
 */
function overlaps(boxes: readonly HeaderBox[]): Map<HeaderBox, HeaderBox[]> {
  const found = new Map<HeaderBox, HeaderBox[]>();
  const sorted = [...boxes].sort((one, other) => one.left - other.left);
  const note = (box: HeaderBox, other: HeaderBox) => {
    const list = found.get(box);
    if (list === undefined) found.set(box, [other]);
    else list.push(other);
  };
  for (let at = 0; at < sorted.length; at++) {
    const one = sorted[at];
    if (one === undefined) continue;
    for (let next = at + 1; next < sorted.length; next++) {
      const other = sorted[next];
      if (other === undefined || other.left >= one.right) break;
      if (Math.abs(other.top - one.top) >= HEADER_HEIGHT_PIXELS) continue;
      note(one, other);
      note(other, one);
    }
  }
  return found;
}

/**
 * Whether box `one` yields to box `other`: `other` is a selected or hovered block's header, or is
 * painted over `one` (paint order is the labels' order, lowest first). A kept header yields to no
 * one.
 */
function yields(one: HeaderBox, other: HeaderBox): boolean {
  return !one.keep && (other.keep || other.index > one.index);
}

/**
 * Whether another block's body is under a header's pill, asked with the label and the pill's
 * rectangle in board units.
 */
export type BodyMeets = (label: DrawnLabel, pill: Rect) => boolean;

/**
 * The board rectangle of the pill of `label` in `box`, as the body test reads it: the pill less
 * `BODY_TOUCH_PIXELS` on every side, so a body that only touches it does not count.
 */
function pillRect(label: DrawnLabel, box: HeaderBox, camera: Camera): Rect {
  const inset = BODY_TOUCH_PIXELS / camera.zoom;
  return {
    x: label.rect.x + inset,
    y: label.rect.y - BAND_PIXELS / camera.zoom + inset,
    w: (box.right - box.left) / camera.zoom - 2 * inset,
    h: HEADER_HEIGHT_PIXELS / camera.zoom - 2 * inset,
  };
}

/**
 * The indices of the full headers that become chips: they overlap a later-painted or kept header's
 * pill, or another block's body.
 */
function becomingChips(
  labels: readonly DrawnLabel[],
  camera: Camera,
  keep: ReadonlySet<string>,
  bodyMeets: BodyMeets | undefined,
): Set<number> {
  const chips = new Set<number>();
  const boxes = boxesOf(
    labels,
    camera,
    keep,
    (label) => label.form === "chip" ? CHIP_PIXELS : pillWidth(label, camera.zoom),
  );
  const near = overlaps(boxes);
  for (const box of boxes) {
    const label = labels[box.index];
    if (label === undefined || label.form !== "full" || box.keep) continue;
    const hit = near.get(box)?.some((other) => yields(box, other)) === true;
    if (hit || bodyMeets?.(label, pillRect(label, box, camera)) === true) chips.add(box.index);
  }
  return chips;
}

/**
 * The indices of the chips (those of `becoming` and the labels that already were chips) that
 * overlap a chip painted over them or a kept chip and are not kept themselves: they are hidden.
 */
function hiddenChips(
  labels: readonly DrawnLabel[],
  camera: Camera,
  keep: ReadonlySet<string>,
  becoming: ReadonlySet<number>,
): Set<number> {
  // Only chips are compared with one another: a chip beside a full header is no collision.
  const boxes = boxesOf(labels, camera, keep, () => CHIP_PIXELS).filter((box) => {
    const label = labels[box.index];
    return label !== undefined && (label.form === "chip" || becoming.has(box.index));
  });
  const near = overlaps(boxes);
  const hidden = new Set<number>();
  for (const box of boxes) {
    if (box.keep) continue;
    if (near.get(box)?.some((other) => yields(box, other)) === true) hidden.add(box.index);
  }
  return hidden;
}

/**
 * `labels` with their collisions resolved at `camera`: a full header that would overlap a
 * later-painted header's pill or another block's body becomes a chip, and a chip that would
 * overlap a later-painted chip is left out; the headers of `keep` (the selected and the hovered)
 * keep their form and win every overlap. Plain bands pass untouched. A label whose form does not
 * change is the same object, and with no collision the same array comes back.
 */
export function resolveNeighbors(
  labels: readonly DrawnLabel[],
  camera: Camera,
  keep: ReadonlySet<string>,
  bodyMeets?: BodyMeets,
): readonly DrawnLabel[] {
  if (!(camera.zoom > 0) || (labels.length < 2 && bodyMeets === undefined)) return labels;
  const chips = becomingChips(labels, camera, keep, bodyMeets);
  const hidden = hiddenChips(labels, camera, keep, chips);
  if (chips.size === 0 && hidden.size === 0) return labels;
  const out: DrawnLabel[] = [];
  labels.forEach((label, index) => {
    if (hidden.has(index)) return;
    out.push(chips.has(index) ? { ...label, form: "chip" } : label);
  });
  return out;
}
