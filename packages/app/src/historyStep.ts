/**
 * @module
 * What the person is told after an undo or a redo (#196): the board's refusal in a sentence,
 * whose later changes the step left alone ("Kept Cy's later change"), and that the step changed
 * blocks off screen, with Show. Whether any of those blocks is on screen is worked out here from
 * their rectangles and the camera, without reading the page's layout.
 *
 * ```mermaid
 * flowchart LR
 *   ANSWER["The board's answer"] -->|"refused"| SAY["Can't undo: Cy removed that block"]
 *   ANSWER -->|"done, touched"| SELECT["Select what it changed"]
 *   SELECT -->|"none on screen"| SHOW["Undid a change to 3 items, off screen: Show"]
 *   ANSWER -->|"done, kept"| KEPT["Kept Cy's later change"]
 * ```
 */
import type { BoardMessage } from "./boardMessage.ts";
import { type BoardScene, boundsOf, type Camera, revealShift } from "@notorious/canvas";
import { DURATION, motionPolicy } from "@notorious/ui/motion";

/**
 * An undo or redo the board did: its change, the blocks it changed that are still on the board
 * (null from an older core, which names none), and who made the later changes it kept.
 */
export interface SteppedBlocks {
  readonly step: "undo" | "redo";
  readonly seq: number | null;
  readonly touched: readonly string[] | null;
  readonly kept: readonly (string | null)[];
  readonly label: string | null;
}

/**
 * A rectangle on the board, in board units.
 */
export interface BoardRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * What showing a step needs from the board: each block as drawn, the camera and the screen,
 * and the ways to select, to reveal and to say something with one action.
 */
export interface StepHost {
  rectOf(id: string): BoardRect | undefined;
  readonly camera: Camera;
  readonly viewport: { readonly width: number; readonly height: number };
  select(ids: readonly string[]): void;
  /**
   * Glides the camera, at its zoom, until the blocks show (§4.11.1).
   */
  reveal(ids: readonly string[]): void;
  /**
   * Flashes the blocks' selection line once (§4.11.1); none under reduced motion.
   */
  flash?(ids: readonly string[]): void;
  say(text: BoardMessage, action?: { readonly label: string; run(): void }): void;
  /**
   * The step's toast: how many blocks it changed, and who else's later changes it kept.
   */
  stepped?(step: "undo" | "redo", touched: number, kept: string | null): void;
}

/**
 * The camera that shows `rects` by panning the least, at the same zoom, or null when they show
 * already or cannot be placed.
 */
export function revealCamera(
  rects: readonly BoardRect[],
  camera: Camera,
  viewport: { readonly width: number; readonly height: number },
): Camera | null {
  const bounds = boundsOf(
    rects.filter((rect) => [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)),
  );
  if (bounds === undefined || !(camera.zoom > 0)) return null;
  const dx = revealShift(
    (bounds.x - camera.x) * camera.zoom,
    bounds.w * camera.zoom,
    viewport.width,
  );
  const dy = revealShift(
    (bounds.y - camera.y) * camera.zoom,
    bounds.h * camera.zoom,
    viewport.height,
  );
  if (dx === 0 && dy === 0) return null;
  // As the scene's panBy: the camera moves by the shift, in board units.
  return { x: camera.x + dx / camera.zoom, y: camera.y + dy / camera.zoom, zoom: camera.zoom };
}

/**
 * A step's host over a scene: each block at the size it is drawn, Show revealing the blocks by
 * panning the least.
 */
export function sceneStepHost(
  scene: Pick<BoardScene, "block" | "drawnSize" | "camera" | "viewport" | "glideTo" | "flash">,
  select: (ids: readonly string[]) => void,
  say: StepHost["say"],
  stepped?: StepHost["stepped"],
): StepHost {
  const rectOf = (id: string): BoardRect | undefined => {
    const block = scene.block(id);
    if (block === undefined) return undefined;
    const drawn = scene.drawnSize(id);
    return { x: block.x, y: block.y, w: drawn?.w ?? block.w, h: drawn?.h ?? block.h };
  };
  return {
    ...(stepped === undefined ? {} : { stepped }),
    rectOf,
    camera: scene.camera,
    viewport: scene.viewport,
    select,
    flash: (ids) => flashChanged(scene, ids),
    // An offscreen step glides there over `duration-slow` (the scene's own glide), at its zoom.
    reveal: (ids) => {
      const to = revealCamera(ids.flatMap((id) => rectOf(id) ?? []), scene.camera, scene.viewport);
      if (to !== null) scene.glideTo(to);
    },
    say,
  };
}

/**
 * Flashes the selection line of the blocks a step or an agent's step changed, once over the
 * flash's duration token (`duration-flash`), as a link's go-to does; with reduced motion nothing is
 * shown at all, so the flash is never a flicker the person asked not to see (§4.11.1, ADR-0412).
 */
export function flashChanged(
  scene: Pick<BoardScene, "flash">,
  ids: readonly string[] | undefined,
  policy: Pick<typeof motionPolicy, "reduced"> = motionPolicy,
): void {
  if (ids === undefined || ids.length === 0 || policy.reduced()) return;
  scene.flash(ids);
}

/**
 * The most blocks one scene remembers having flashed for an agent, so a hostile board of many
 * blocks edited by an agent cannot grow the memory without end.
 */
export const MAXIMUM_REMEMBERED_FLASHES = 2000;

/**
 * When each scene last flashed each block for an agent's edit.
 */
const AGENT_FLASHES = new WeakMap<object, Map<string, number>>();

/**
 * The blocks of `ids` not flashed within `window` milliseconds of `now`, remembering them as
 * flashed now: an agent typing into one note flashes it once a second, not on every patch.
 */
export function freshFlashes(
  recent: Map<string, number>,
  ids: readonly string[],
  now: number,
  window: number = DURATION["duration-flash"],
): string[] {
  if (recent.size > MAXIMUM_REMEMBERED_FLASHES) recent.clear();
  const fresh: string[] = [];
  for (const id of ids) {
    const before = recent.get(id);
    // A clock that ran backward (a new page, a test) never hides a block for good.
    if (before !== undefined && now >= before && now - before < window) continue;
    recent.set(id, now);
    fresh.push(id);
  }
  return fresh;
}

/**
 * Flashes the blocks an agent changed once, as an undo's are (#1715), skipping a block already
 * flashed for an agent within the flash's duration and flashing nothing under reduced motion.
 */
export function flashAgentEdit(
  scene: Pick<BoardScene, "flash">,
  ids: readonly string[] | undefined,
  now: number = performance.now(),
  policy: Pick<typeof motionPolicy, "reduced"> = motionPolicy,
): void {
  if (ids === undefined || ids.length === 0 || policy.reduced()) return;
  const recent = AGENT_FLASHES.get(scene) ?? new Map<string, number>();
  AGENT_FLASHES.set(scene, recent);
  const fresh = freshFlashes(recent, ids, now);
  if (fresh.length > 0) scene.flash(fresh);
}

/**
 * Shows an undo or redo the board did (#196): selects the blocks it changed that are on the
 * board, leaving the camera where it is; when none of them is on screen, says so with Show,
 * which reveals them; and names whose later changes it kept. `touched` null (an older core)
 * leaves the selection as it is.
 */
export function showStep(
  host: StepHost,
  step: "undo" | "redo",
  touched: readonly string[] | null,
  kept: readonly (string | null)[],
): void {
  const keptLine = keptText(kept);
  const here = touched?.filter((id) => host.rectOf(id) !== undefined) ?? [];
  if (touched !== null) host.select(here);
  const rects = here.flatMap((id) => host.rectOf(id) ?? []);
  // An offscreen change is brought into view; one on screen leaves the camera where it is.
  if (here.length > 0 && !anyOnScreen(rects, host.camera, host.viewport)) host.reveal(here);
  // The toast names the step (undoToast.ts); a host without one says only the kept line.
  if (here.length > 0) host.flash?.(here);
  if (host.stepped !== undefined) host.stepped(step, touched?.length ?? 0, keptLine);
  else if (keptLine !== null) host.say(keptLine);
}

/**
 * The board's reason for refusing a step, as a sentence: its first letter in upper case.
 */
export function refusalText(message: string): string {
  const first = message.codePointAt(0);
  if (first === undefined) return message;
  const letter = String.fromCodePoint(first);
  return letter.toUpperCase() + message.slice(letter.length);
}

/**
 * Who made the later changes a step left alone, as the person reads it, or null when it left
 * none. A writer the board no longer knows is "someone else".
 */
export function keptText(kept: readonly (string | null)[]): string | null {
  if (kept.length === 0) return null;
  const owners = [...new Set(kept.map((name) => `${name ?? "someone else"}'s`))];
  const last = owners.pop() ?? "";
  const list = owners.length === 0 ? last : `${owners.join(", ")} and ${last}`;
  return `Kept ${list} later ${owners.length === 0 ? "change" : "changes"}`;
}

/**
 * Says a step changed `count` blocks none of which is on screen.
 */
export function offScreenText(step: "undo" | "redo", count: number): string {
  const done = step === "undo" ? "Undid" : "Redid";
  return `${done} a change to ${count} ${count === 1 ? "item" : "items"}, off screen`;
}

/**
 * Whether any rectangle shows on a screen of `viewport` pixels through `camera`; a rectangle
 * that is not finite never shows.
 */
export function anyOnScreen(
  rects: readonly BoardRect[],
  camera: Camera,
  viewport: { readonly width: number; readonly height: number },
): boolean {
  return rects.some((rect) => {
    if (![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return false;
    const left = (rect.x - camera.x) * camera.zoom;
    const top = (rect.y - camera.y) * camera.zoom;
    const right = left + rect.w * camera.zoom;
    const bottom = top + rect.h * camera.zoom;
    return right > 0 && bottom > 0 && left < viewport.width && top < viewport.height;
  });
}
