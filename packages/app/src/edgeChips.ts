/**
 * @module
 * Where the chips that point to off-screen collaborators sit (#161, ADR-0228). A person or agent
 * whose pointer is outside the part of the board on screen gets a chip on the canvas edge, where
 * the line from the middle of the view to their pointer crosses it, kept EDGE_INSET pixels in
 * so the chip is whole. Chips that would overlap merge into one that counts them. The rules
 * are plain arithmetic on the camera and the window, so the scene's frame rate is not touched.
 */
import type { Camera } from "@notorious/canvas";
import { boardToScreen } from "@notorious/canvas";
import type { PresenceEntry } from "./types.ts";
import type { PageCall } from "./toolSlots.ts";

/**
 * How far in from the canvas edge a chip's middle sits, in pixels: half the 20 px chip, plus the
 * 8 px of air round it.
 */
export const EDGE_INSET = 18;

/**
 * Chips whose middles are closer than this, in pixels, merge into one.
 */
export const MERGE_DISTANCE = 24;

/**
 * The most pointers considered in one pass; a board with more people than this still answers in
 * the same time, and the rest are left out.
 */
export const MAX_CHIP_PEERS = 500;

/**
 * Someone a chip points to.
 */
export interface ChipMember {
  readonly session: string;
  readonly name: string;
  readonly kind: PresenceEntry["kind"];
  /**
   * Where their pointer is on the board.
   */
  readonly cursor: { readonly x: number; readonly y: number };
}

/**
 * One chip on the edge: where its middle sits in screen pixels, the direction it points in
 * radians (0 is right, a quarter turn is down), and who it stands for, the first of them
 * nearest the order presence lists them in.
 */
export interface EdgeChip {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly members: readonly ChipMember[];
}

/**
 * Whether `value` is a number a place can be made from.
 */
function usable(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) < 1e12;
}

/**
 * The chip for one pointer at screen point `at` in a window `width` by `height`, or null when the
 * pointer is in view or the window or the point cannot be worked with.
 */
export function chipFor(
  at: { readonly x: number; readonly y: number },
  width: number,
  height: number,
): Omit<EdgeChip, "members"> | null {
  if (!usable(at.x) || !usable(at.y) || !(width > 0) || !(height > 0)) return null;
  if (at.x >= 0 && at.x <= width && at.y >= 0 && at.y <= height) return null;
  const middleX = width / 2;
  const middleY = height / 2;
  const dx = at.x - middleX;
  const dy = at.y - middleY;
  // A window narrower than twice the inset puts the chip on its middle line.
  const reachX = Math.max(0, middleX - EDGE_INSET);
  const reachY = Math.max(0, middleY - EDGE_INSET);
  const along = Math.min(
    dx === 0 ? Number.POSITIVE_INFINITY : reachX / Math.abs(dx),
    dy === 0 ? Number.POSITIVE_INFINITY : reachY / Math.abs(dy),
  );
  return { x: middleX + dx * along, y: middleY + dy * along, angle: Math.atan2(dy, dx) };
}

/**
 * The chips for everyone in `others` whose pointer is off screen, merged where they would
 * overlap. `hidden` names sessions that get none (idle collaborators). Agents with no pointer
 * and people with none get no chip.
 */
export function edgeChips(
  others: readonly PresenceEntry[],
  camera: Camera,
  width: number,
  height: number,
  hidden: ReadonlySet<string> = new Set(),
): EdgeChip[] {
  const chips: { x: number; y: number; angle: number; members: ChipMember[] }[] = [];
  for (const entry of others.slice(0, MAX_CHIP_PEERS)) {
    const cursor = entry.cursor;
    if (cursor === null || hidden.has(entry.session)) continue;
    const placed = chipFor(boardToScreen(camera, cursor), width, height);
    if (placed === null) continue;
    const member: ChipMember = {
      session: entry.session,
      name: entry.name,
      kind: entry.kind,
      cursor: { x: cursor.x, y: cursor.y },
    };
    const near = chips.find((chip) =>
      Math.hypot(chip.x - placed.x, chip.y - placed.y) < MERGE_DISTANCE
    );
    if (near === undefined) chips.push({ ...placed, members: [member] });
    else near.members.push(member);
  }
  return chips;
}

/**
 * What a chip's tooltip and label say: the one name, or the names of all it stands for.
 */
export function chipLabel(chip: EdgeChip): string {
  const names = chip.members.map((member) => member.name.trim() === "" ? "Someone" : member.name);
  return names.length === 1 ? `Go to ${names[0]}` : `Go to ${names.join(", ")}`;
}

/**
 * What a press on a chip whose first member is `first` runs: a glide to their pointer, or with
 * Shift held and following offered (the presence plugin on, #1605) following them. With the
 * plugin off, Shift+click glides as a plain click does, so the chip never runs a command the page
 * does not have.
 */
export function chipCall(
  first: ChipMember,
  shift: boolean,
  followOffered: boolean,
): PageCall {
  return shift && followOffered
    ? { command: "app.view.follow", input: { session: first.session } }
    : { command: "app.view.center_on", input: first.cursor };
}
