/// <reference lib="dom" />
/**
 * @module
 * Dialogs whose body scrolls (#1187): the export dialog's PDF and picture options and the
 * Templates list run past a 1280 by 800 window, so the dialog's body scrolls above its footer.
 * The body says so with the menus' shadow at the edge that has more, and the shadows move no
 * field: the first one starts where the kit's padding puts it.
 */
import { expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectScrollCue } from "./menuEdgePlays.ts";

/**
 * The open dialog's body, once the dialog is drawn.
 */
async function openDialogBody(what: string): Promise<HTMLElement> {
  const find = () => document.querySelector<HTMLElement>(".nui-dialog__body");
  await waitUntil(() => find() !== null, `${what}: the dialog is open`);
  await animationFrames(2);
  const body = find();
  if (body === null) throw new StoryCheckError(`${what}: the dialog has no body`);
  // The dialog enters scaled up from `scale-menu-enter`; a rectangle read mid-enter is scaled
  // too, so wait for every finite animation in it to finish before measuring.
  const dialog = body.closest("[role='dialog']") ?? body;
  await waitUntil(
    () =>
      dialog.getAnimations({ subtree: true }).every((motion) =>
        motion.playState === "finished" ||
        motion.effect?.getComputedTiming().endTime === Infinity
      ),
    `${what}: the dialog finished entering`,
  );
  return body;
}

/**
 * Checks the body's first field starts where the body's top padding ends, so the shadow above it
 * takes no room.
 */
function expectFirstFieldInPlace(body: HTMLElement, what: string): void {
  const first = body.firstElementChild;
  expectTrue(first !== null, `${what}: the dialog body holds a field`);
  if (first === null) return;
  const padding = Number.parseFloat(getComputedStyle(body).paddingTop);
  const offset = first.getBoundingClientRect().top - body.getBoundingClientRect().top;
  expectTrue(
    Math.abs(offset - padding) < 0.5,
    `${what}: the first field is ${offset} pixels down, the body's padding is ${padding}`,
  );
}

/**
 * Checks a dialog whose body runs past the window shows it: the body scrolls, a shadow at its
 * foot says there is more below while at the top and one at its top once scrolled to the end, and
 * no field moved for them. Leaves the body at the top, as a person first sees it.
 */
export async function dialogBodyShowsMore(what: string): Promise<void> {
  const body = await openDialogBody(what);
  // A picture in the body may still be loading; the body scrolls once the dialog has its size.
  await waitUntil(
    () => body.scrollHeight > body.clientHeight + 1,
    `${what}: the dialog body scrolls in a ${innerWidth} by ${innerHeight} window`,
  );
  expectFirstFieldInPlace(body, what);
  await expectScrollCue(body, what);
  expectTrue(body.dataset["more"] === "below", `${what}: the body says it has more below`);
}
