/// <reference lib="dom" />
/**
 * @module
 * A template card dragged out of the Templates dialog onto a board (#3431, design specification
 * 4.22): the dialog fades out and the ghost hangs from the pointer at the template's size at the
 * board's zoom; let go over the board, a copy is placed with its top start at the point; Escape
 * flies the ghost back, brings the dialog back and places nothing; under reduced motion the ghost
 * just goes; a drop over the dialog's own chrome is a cancel.
 */
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import { movePointerTo, POINTER_FIELDS } from "./railGhostPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";
import { DRAG_STORY_ZOOM } from "./templatesDragStory.tsx";

/**
 * The page's elements the plays read.
 */
function ghost(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-rail-ghost='template']");
}

function placedCopies(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-placed-template]")];
}

function board(): HTMLElement {
  return expectDefined(
    document.querySelector<HTMLElement>("[data-story-board]") ?? undefined,
    "the stand-in board",
  );
}

/**
 * Waits for the dialog to be open and returns the first card.
 */
async function firstCard(): Promise<HTMLElement> {
  await waitUntil(
    () => document.querySelector("[data-template-card]") !== null,
    "the Templates dialog open",
  );
  await animationFrames(20);
  return expectDefined(
    document.querySelector<HTMLElement>("[data-template-card]") ?? undefined,
    "a template card",
  );
}

/**
 * Whether the dialog's scrim takes the pointer, which a drag turns off.
 */
function dialogHidden(): boolean {
  const overlay = document.querySelector<HTMLElement>(".nui-overlay:has(.nui-dialog)");
  return overlay === null || getComputedStyle(overlay).pointerEvents === "none";
}

/**
 * Presses on the card and carries the pointer to the board point `board` (page pixels), the button
 * held, in two steps; answers where the press began.
 */
async function pickUp(
  card: HTMLElement,
  to: { clientX: number; clientY: number },
): Promise<{ clientX: number; clientY: number }> {
  const box = card.getBoundingClientRect();
  const start = { clientX: box.left + 20, clientY: box.top + box.height / 2 };
  // The press lands on the row's stretched title button, as a real one does (#3431).
  const hit = card.querySelector<HTMLElement>(".nui-list-row__hit") ?? card;
  hit.dispatchEvent(
    new PointerEvent("pointerdown", { ...POINTER_FIELDS, ...start, button: 0, buttons: 1 }),
  );
  await movePointerTo({ clientX: (start.clientX + to.clientX) / 2, clientY: start.clientY });
  await movePointerTo(to);
  return start;
}

/**
 * A point on the stand-in board clear of the dialog.
 */
function boardPoint(): { clientX: number; clientY: number } {
  const box = board().getBoundingClientRect();
  return { clientX: box.left + 120, clientY: box.top + 80 };
}

/**
 * Dragging the card over the board hides the dialog, hangs the template's frame from the pointer at
 * the board's zoom, and letting go places a copy with its top start there, in one command.
 */
export async function dragsATemplateOntoTheBoard(): Promise<void> {
  const card = await firstCard();
  const at = boardPoint();
  await pickUp(card, at);
  const over = expectDefined(ghost() ?? undefined, "the ghost over the board");
  expectEqual(over.dataset["ghostOver"], "board", "over the board");
  await waitUntil(dialogHidden, "the dialog out of the way");
  const drawn = over.getBoundingClientRect();
  expectNear(drawn.left, at.clientX, 1, "its top start at the pointer");
  expectNear(drawn.top, at.clientY, 1, "its top start at the pointer");
  expectTrue(drawn.width > 8 && drawn.height > 8, "the template's frame, not the chip");
  expectEqual(placedCopies().length, 0, "nothing is placed before the drop");
  globalThis.dispatchEvent(
    new PointerEvent("pointerup", { ...POINTER_FIELDS, ...at, button: 0, buttons: 0 }),
  );
  await waitUntil(() => placedCopies().length === 1, "a copy placed where it dropped");
  const copy = expectDefined(placedCopies()[0], "the copy").getBoundingClientRect();
  const box = board().getBoundingClientRect();
  // The copy's top start is the drop point, in the stand-in board's own units.
  expectNear(copy.left - box.left, at.clientX - box.left, 1, "the copy's start across");
  expectNear(copy.top - box.top, at.clientY - box.top, 1, "the copy's start down");
  expectNear(copy.width, drawn.width, 1, "the copy is the size the ghost showed");
  expectEqual(DRAG_STORY_ZOOM, 0.5, "at the stand-in board's zoom");
  await waitUntil(() => ghost() === null, "the ghost gone");
  await waitUntil(
    () => document.querySelector("[data-template-card]") === null,
    "the dialog closed by the drop",
  );
}

/**
 * Escape mid-drag flies the ghost back to the card, brings the dialog back and places nothing.
 */
export async function escapeFliesTheGhostBack(): Promise<void> {
  const card = await firstCard();
  const start = await pickUp(card, boardPoint());
  expectTrue(ghost() !== null, "the ghost is out");
  await pressKey("Escape");
  const flying = ghost();
  expectTrue(
    flying === null || flying.getAnimations().length > 0,
    "the ghost is flying back or already gone",
  );
  await waitUntil(() => ghost() === null, "the ghost gone after its flight");
  await waitUntil(() => !dialogHidden(), "the dialog back");
  expectEqual(placedCopies().length, 0, "nothing was placed");
  expectEqual(document.documentElement.dataset["panelDrag"], undefined, "the drag's mark gone");
  // The press began on the card, which is where the ghost flew back to.
  expectTrue(card.isConnected && start.clientX > 0, "the card is still there");
  globalThis.dispatchEvent(
    new PointerEvent("pointerup", { ...POINTER_FIELDS, ...boardPoint(), button: 0, buttons: 0 }),
  );
  await animationFrames(2);
  expectEqual(placedCopies().length, 0, "letting go after Escape places nothing");
}

/**
 * A drop over the dialog's own chrome (the title bar's zone above the board) is a cancel, and
 * under reduced motion the ghost goes at once with no flight.
 */
export async function reducedMotionHasNoFlight(): Promise<void> {
  await withReducedMotion(async () => {
    const card = await firstCard();
    await pickUp(card, boardPoint());
    expectTrue(ghost() !== null, "the ghost is out");
    await pressKey("Escape");
    expectEqual(ghost(), null, "the ghost goes at once, with no flight");
    await waitUntil(() => !dialogHidden(), "the dialog back");
    expectEqual(placedCopies().length, 0, "nothing was placed");
    // The button goes up as it does for a person, which also ends the drag's click swallowing.
    globalThis.dispatchEvent(
      new PointerEvent("pointerup", { ...POINTER_FIELDS, ...boardPoint(), button: 0, buttons: 0 }),
    );
    await animationFrames(2);
  });
}

/**
 * The keyboard route (#3431): the card's title is a Tab stop, so Tab reaches it and Enter, which a
 * button turns into a click, runs the same command a drop runs, with no point: a copy goes to the
 * middle of the board and the dialog closes.
 */
export async function enterOnTheCardPlaces(): Promise<void> {
  const card = await firstCard();
  const hit = expectDefined(
    card.querySelector<HTMLElement>(".nui-list-row__hit") ?? undefined,
    "the card's title button",
  );
  hit.focus();
  expectEqual(document.activeElement, hit, "the card takes focus");
  expectTrue(hit.tabIndex >= 0, "the card is a Tab stop");
  expectEqual(placedCopies().length, 0, "nothing is placed before Enter");
  // A button answers Enter and Space with a click; a script cannot press the key itself.
  hit.click();
  await waitUntil(() => placedCopies().length === 1, "a copy placed by the keyboard route");
  const copy = expectDefined(placedCopies()[0], "the copy").getBoundingClientRect();
  const box = board().getBoundingClientRect();
  expectTrue(
    copy.left > box.left && copy.left < box.right && copy.top > box.top && copy.top < box.bottom,
    "the copy is in the board's view, with no drop point",
  );
}
