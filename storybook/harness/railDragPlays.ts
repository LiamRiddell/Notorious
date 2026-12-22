/// <reference lib="dom" />
/**
 * @module
 * Dragging a block kind from the tool rail onto the board (#534, ADR-0214): a sticky dragged from
 * its slot lands where it is let go, in one `app.board.add`; a pink sticky dragged from the
 * flyout lands pink; a drag let go over the rail, and one stopped with Escape, add nothing; and a
 * press that does not travel still picks the tool.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import type { Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, waitUntil } from "./editSteps.ts";
import { animationFrames, clientPoint, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { openFlyout, railButton, railReady } from "./railPlays.ts";
import { runsSince } from "./toolbarPlays.ts";
import { expectAddedInView } from "./placementChecks.ts";

/**
 * Presses on `from`, moves the pointer in steps to `to` (page points), and lets go there, unless
 * `escape` is pressed first.
 */
async function dragFrom(
  from: Element,
  to: { clientX: number; clientY: number },
  escape = false,
) {
  // Press at the middle of the element, with the pointer fields every event shares.
  const box = from.getBoundingClientRect();
  const start = {
    clientX: box.left + box.width / 2,
    clientY: box.top + box.height / 2,
  };
  const fields = {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerId: 1,
    isPrimary: true,
  };
  from.dispatchEvent(
    new PointerEvent("pointerdown", {
      ...fields,
      ...start,
      button: 0,
      buttons: 1,
    }),
  );
  // Move in ten even steps to the target, a frame apart.
  for (let step = 1; step <= 10; step++) {
    const at = {
      clientX: start.clientX + (to.clientX - start.clientX) * step / 10,
      clientY: start.clientY + (to.clientY - start.clientY) * step / 10,
    };
    globalThis.dispatchEvent(
      new PointerEvent("pointermove", { ...fields, ...at, buttons: 1 }),
    );
    await animationFrames(1);
  }
  // An Escape mid-drag cancels it before the pointer is let go.
  if (escape) await pressKey("Escape");
  globalThis.dispatchEvent(
    new PointerEvent("pointerup", { ...fields, ...to, button: 0, buttons: 0 }),
  );
  await animationFrames(2);
}

/**
 * The page point of a point on the canvas.
 */
function onPage(
  state: HarnessState,
  at: Point,
): { clientX: number; clientY: number } {
  return clientPoint(state.canvas, at);
}

/**
 * A sticky dropped from the rail waits selected, not editing (its kind creates by selecting, the
 * interaction model's T7), so a drop never traps the person in an editor.
 */
async function waitsSelected(state: HarnessState, id: string): Promise<void> {
  await waitUntil(() => state.selection().includes(id), "the new sticky selected");
  expectEqual(state.edit().phase, "idle", "a sticky waits selected, not editing");
}

/**
 * Typing right after a drop types into the new block, never arms a tool (design specification 4.22,
 * acceptance 4): `h` is the Hand tool's key, and on the new sticky it is the first letter of its
 * text, which Escape keeps.
 */
async function typingFillsTheNewBlock(state: HarnessState, id: string): Promise<void> {
  await pressKey("h");
  const editor = await editorOf(id);
  await pressOn(editor, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the new sticky at rest");
  expectEqual(state.block(id)?.text, "h", "the key typed into the new sticky");
  expectEqual(state.tool(), "select", "the Hand tool was not armed by the key");
}

/**
 * A sticky dragged from its slot lands under the pointer, as a click with the sticky tool there
 * places one, in one change; a pink one from the
 * flyout lands pink; a drag let go over the rail or stopped with Escape adds nothing.
 */
export async function dragStickiesFromTheRail(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const before = state.blocks().length;
  const at = expectDefined(state.emptyPoint(), "a point on the empty board");
  const from = state.log().length;
  await dragFrom(railButton(STICKY.kind), onPage(state, at));
  await waitUntil(
    () => state.blocks().length === before + 1,
    "a sticky dropped on the board",
  );
  const added = expectDefined(state.blocks().at(-1), "the sticky dropped");
  expectEqual(added.kind, STICKY.kind, "a sticky");
  expectAddedInView(state, added.id, "the sticky dropped from the rail");
  expectSameList(runsSince(state, from), ["board.block.add"], "one change");
  const camera = state.camera();
  const dropped = {
    x: camera.x + at.x / camera.zoom,
    y: camera.y + at.y / camera.zoom,
  };
  // It lands as a click with the sticky tool there places it: under the pointer.
  expectTrue(
    dropped.x >= added.x && dropped.x <= added.x + added.w &&
      dropped.y >= added.y &&
      dropped.y <= added.y + added.h,
    `under where it was let go (${JSON.stringify(dropped)})`,
  );
  await waitsSelected(state, added.id);
  await typingFillsTheNewBlock(state, added.id);
  await pinkFromTheFlyout(state);
  await droppedNowhere(state);
}

/**
 * A pink sticky dragged from the sticky flyout lands pink.
 */
async function pinkFromTheFlyout(state: HarnessState): Promise<void> {
  railButton(STICKY.kind).click();
  await waitUntil(() => openFlyout() !== null, "the sticky flyout");
  const menu = expectDefined(openFlyout() ?? undefined, "the sticky flyout");
  const pink = expectDefined(
    [...menu.querySelectorAll<HTMLElement>("[data-flyout-item]")].find((item) =>
      item.dataset["id"]?.startsWith("pink") === true
    ),
    "a pink sticky in the flyout",
  );
  const before = state.blocks().length;
  const at = expectDefined(
    state.emptyPoint(),
    "another point on the empty board",
  );
  await dragFrom(pink, onPage(state, at));
  await waitUntil(
    () => state.blocks().length === before + 1,
    "a pink sticky dropped",
  );
  const added = expectDefined(state.blocks().at(-1), "the pink sticky");
  expectEqual(added.style["fill"], "pink", "pink, as dragged");
  expectAddedInView(state, added.id, "the pink sticky dropped from the flyout");
  await waitsSelected(state, added.id);
}

/**
 * A drag let go back over the rail, and one stopped with Escape, add nothing.
 */
async function droppedNowhere(state: HarnessState): Promise<void> {
  const before = state.blocks().length;
  const slot = railButton(STICKY.kind).getBoundingClientRect();
  await dragFrom(railButton(STICKY.kind), {
    clientX: slot.left + slot.width / 2,
    clientY: slot.top + slot.height * 3,
  });
  const at = expectDefined(state.emptyPoint(), "a point on the empty board");
  await dragFrom(railButton(STICKY.kind), onPage(state, at), true);
  await animationFrames(3);
  expectEqual(
    state.blocks().length,
    before,
    "nothing added over the rail or after Escape",
  );
  // The ghost leaves by its own motion, so it is gone a moment later.
  await waitUntil(
    () => document.querySelector("[data-rail-ghost]") === null,
    "no ghost left behind",
  );
}
