/**
 * @module
 * Selecting by area with the scene's input (`sceneInput.ts`): the marquee, which takes what it
 * touches or, after a long press, what lies 90 percent inside it (#162), and the lasso, which
 * takes what its loop holds whole (#169), groups and entered groups included (ADR-0126, #189).
 */
import { containsPoint } from "@notorious/common";
import { type AreaMode, LassoLoop, MAX_LASSO_POINTS } from "@notorious/model/blocks";
import type { Point } from "./camera.ts";
import { marqueeHits, marqueeRect } from "./selectionGeometry.ts";
import { NO_DECORATIONS } from "./inputDecorations.ts";
import { boardPoint, type InputContext } from "./inputContext.ts";
import type { LassoGesture, MarqueeGesture, PressGesture } from "./inputGestures.ts";

/**
 * How far, in screen pixels, the pointer travels before a lasso's loop takes another point, so
 * a slow hand does not fill the loop with points that change nothing.
 */
export const LASSO_STEP = 2;

/**
 * The selection a lasso leaves from `current` and what its loop took (#169): with Alt what it
 * took leaves the selection, with Shift it joins, and with neither it is the selection.
 */
export function lassoChanged(
  current: readonly string[],
  taken: readonly string[],
  shift: boolean,
  alt: boolean,
): string[] {
  if (alt) {
    const away = new Set(taken);
    return current.filter((id) => !away.has(id));
  }
  return shift ? [...new Set([...current, ...taken])] : [...new Set(taken)];
}

/**
 * Starts a marquee from a press that traveled: Shift or Ctrl adds to the selection, and a marquee
 * started inside the entered group stays in it (#189); `longPressed` for a long press's precise
 * one (#162), and every marquee is precise while Precise selection is on (#2965).
 */
export function startMarquee(
  context: InputContext,
  gesture: PressGesture,
  longPressed = false,
): void {
  const host = context.host;
  const precise = longPressed || context.state.preciseSelection;
  const before = host.selection();
  const connectorsBefore = host.connectorSelection();
  const additive = context.state.modifiers.shift || context.state.modifiers.command;
  // Read before the selection clears: a marquee started inside the entered group stays in it.
  const entered = host.entered?.() ?? null;
  const box = entered === null ? undefined : host.rect(entered);
  const within = box !== undefined && containsPoint(box, gesture.anchor) ? entered : null;
  if (!additive && before.length > 0) host.showSelection([]);
  if (!additive && connectorsBefore.length > 0) host.selectConnectors([], false);
  context.set({
    kind: "marquee",
    anchor: gesture.anchor,
    base: additive ? before : [],
    before,
    connectorBase: additive ? connectorsBefore : [],
    connectorsBefore,
    precise,
    within,
    takesLocked: context.state.modifiers.shift,
  });
}

/**
 * Selects what the marquee covers: cards it touches and frames it holds completely, or, for a
 * long press's precise marquee, blocks at least 90 percent inside (#162), added to
 * the selection that was there when Shift or Ctrl was held at the start.
 */
export function updateMarquee(context: InputContext, gesture: MarqueeGesture, screen: Point): void {
  const host = context.host;
  const marquee = marqueeRect(gesture.anchor, boardPoint(context, screen));
  const mode: AreaMode = gesture.precise ? "precise" : "touch";
  // A block locked in place is swept up only by a marquee that started with Shift (L4); any
  // other leaves it to a click (#136). A member taken takes its outermost group instead, once (ADR-0126); inside an entered group,
  // only what sits in it, one level down (#189).
  const taken = marqueeTaken(
    context,
    marqueeHits(marquee, host.candidates(marquee), mode),
    gesture,
  );
  const hits = [...new Set(taken)].filter((id) => gesture.takesLocked || !host.locked(id));
  const next = gesture.base.length === 0 ? hits : [...new Set([...gesture.base, ...hits])];
  const current = host.selection();
  const same = current.length === next.length && current.every((id, at) => next[at] === id);
  if (!same) host.showSelection(next);
  // A connector is taken when its whole path is inside (#44), or, precise, its two ends (#162).
  const lines = host.connectorsIn(marquee, mode);
  const nextLines = gesture.connectorBase.length === 0
    ? lines
    : [...new Set([...gesture.connectorBase, ...lines])];
  const shown = host.connectorSelection();
  if (shown.length !== nextLines.length || shown.some((id, at) => nextLines[at] !== id)) {
    host.selectConnectors(nextLines, false);
  }
  host.decorate({
    ...NO_DECORATIONS,
    marquee,
    gesture: "marquee",
    ...(gesture.precise ? { preciseMarquee: true } : {}),
  });
}

/**
 * What a marquee takes for the blocks `hits` it covers: each block's outermost group, or, for a
 * marquee started inside an entered group, the member or inner group directly in that group,
 * leaving out what lies outside it. A block outside the group walks to the same place whether or
 * not the walk stops at the group, which is how it is told apart.
 */
export function marqueeTaken(
  context: InputContext,
  hits: readonly string[],
  gesture: MarqueeGesture,
): string[] {
  const host = context.host;
  const within = gesture.within;
  return hits.flatMap((id) => {
    const top = host.selectable?.(id) ?? id;
    if (within === null) return [top];
    const inner = host.selectable?.(id, within) ?? id;
    return inner === top ? [] : [inner];
  });
}

/**
 * A marquee released: the selection it drew is the app's; the app hears of the connectors
 * only when the marquee changed which are selected.
 */
export function commitMarquee(context: InputContext, gesture: MarqueeGesture): void {
  const host = context.host;
  host.select(host.selection());
  const lines = host.connectorSelection();
  const before = gesture.connectorsBefore;
  if (lines.length !== before.length || lines.some((id, at) => before[at] !== id)) {
    host.selectConnectors(lines);
  }
}

/**
 * Takes the pointer at `screen` into the lasso's loop once its board point lies LASSO_STEP
 * screen pixels from the last point taken, up to MAX_LASSO_POINTS, and draws the loop so far.
 * The distance is measured on the board at the zoom of the moment, so the board point under a
 * resting pointer joins the loop as edge auto-pan or a zoom moves the view under it (#1308).
 */
export function updateLasso(context: InputContext, gesture: LassoGesture, screen: Point): void {
  const at = boardPoint(context, screen);
  const last = gesture.points.at(-1) ?? at;
  const travel = Math.hypot(at.x - last.x, at.y - last.y) * context.host.camera().zoom;
  if (travel >= LASSO_STEP && gesture.points.length < MAX_LASSO_POINTS) {
    gesture.points.push(at);
  }
  context.host.decorate({ ...NO_DECORATIONS, lasso: gesture.points, gesture: "marquee" });
}

/**
 * A lasso let go (#169): what its loop holds whole becomes the selection, joins it with Shift,
 * or leaves it with Alt; a loop that holds nothing (a click, a stroke with no area) changes
 * nothing. The blocks and the lines are told apart, as a marquee's are.
 */
export function commitLasso(context: InputContext, gesture: LassoGesture): void {
  const host = context.host;
  const loop = LassoLoop.of(gesture.points);
  if (loop === undefined) return;
  const taken = host.lassoTaken?.(loop) ?? { blocks: [], connectors: [] };
  const { shift, alt } = context.state.modifiers;
  host.select(lassoChanged(host.selection(), taken.blocks, shift, alt));
  // The app hears of the lines only when the loop changed which are selected.
  const before = host.connectorSelection();
  const lines = lassoChanged(before, taken.connectors, shift, alt);
  if (lines.length !== before.length || lines.some((id, at) => before[at] !== id)) {
    host.selectConnectors(lines);
  }
}
