/// <reference lib="dom" />
/**
 * @module
 * Waits for every context toolbar on the page to be at rest (#578): not waiting to come back
 * after a gesture (`data-settling`, written by the presenter) and not fading in. Storybook's
 * preview runs it after every story's play, before the accessibility check, so the check never
 * measures a toolbar half faded in, whichever story left it moving; a play that checks the bar
 * itself waits the same way (`toolbarAtRest`). It reads only the page, so the preview can load it
 * without the harness.
 */

/**
 * How long a toolbar may take to come to rest before the check goes ahead anyway, so a story
 * whose toolbar never settles is reported by the check rather than hung: well past the 150 ms
 * wait and the 100 ms fade, even on a loaded machine.
 */
export const SETTLE_LIMIT_MS = 3_000;

/**
 * How long a board may take to draw the text it owes before the picture is taken anyway. The scene
 * builds text a frame's worth at a time (ADR-0463), and a board of thousands of cards on the
 * browser's software renderer takes many seconds to draw what is in view, far past SETTLE_LIMIT_MS.
 */
export const DRAWING_LIMIT_MS = 30_000;

/**
 * Whether every context toolbar on the page is at rest now.
 */
export function toolbarsAtRest(root: ParentNode = document): boolean {
  return [...root.querySelectorAll("[data-context-toolbar]")].every((element) =>
    element.getAttribute("data-settling") !== "true" &&
    element.getAnimations().every((animation) => animation.playState !== "running")
  );
}

/**
 * Waits for the next frame.
 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Waits until every context toolbar is at rest and stays so over two frames (a selection that
 * changed shows the bar on the next frame, fading in), or until SETTLE_LIMIT_MS has passed.
 */
export async function settleToolbars(limit = SETTLE_LIMIT_MS): Promise<void> {
  const deadline = performance.now() + limit;
  while (performance.now() < deadline) {
    if (toolbarsAtRest()) {
      await nextFrame();
      await nextFrame();
      if (toolbarsAtRest()) return;
    } else {
      await nextFrame();
    }
  }
}

/**
 * Calls one of the story harness's readings by name, or answers undefined when no harness is on
 * the page or it has no such reading. It reads only the page, as the rest of this module does.
 */
function harnessReading(name: string): unknown {
  const harness: unknown = Reflect.get(globalThis, "notoriousStoryHarness");
  const read = typeof harness === "object" && harness !== null
    ? Reflect.get(harness, name)
    : undefined;
  return typeof read === "function" ? Reflect.apply(read, harness, []) : undefined;
}

/**
 * The board's camera and how many frames have drawn it, as one comparable key; empty when no
 * harness is on the page. The scene draws a frame only when something asks for one (a glide, a
 * picture or text it still owes, #1386), so a key that holds still means the board is drawn.
 */
function boardKey(): string {
  const camera = harnessReading("camera");
  if (typeof camera !== "object" || camera === null) return "";
  const place = ["x", "y", "zoom"].map((field) => String(Reflect.get(camera, field)));
  return [...place, String(harnessReading("boardFrames"))].join(",");
}

/**
 * Whether every animation on the page that ends has ended: a card's highlight fading, a hover
 * fill, a surface entering. One that runs forever (the working mark's breath) never ends and is
 * left out.
 */
export function animationsAtRest(root: Document = document): boolean {
  return root.getAnimations().every((animation) =>
    animation.playState !== "running" ||
    animation.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY
  );
}

/**
 * Whether the board still owes something it draws over time: text the scene builds a frame's worth
 * at a time, or pointed content (a table's rows) still arriving, which shows as skeletons.
 */
function drawingOwed(): boolean {
  return harnessReading("textPending") === true || harnessReading("contentPending") === true;
}

/**
 * The limit `settleDrawing` waits to: `limit` when it is a number of milliseconds from 0 up, else the default.
 * A limit that is NaN would end the wait at once with the board half drawn, and an infinite one would never end.
 */
export function drawingLimitOf(limit: number): number {
  return Number.isFinite(limit) && limit >= 0 ? limit : DRAWING_LIMIT_MS;
}

/**
 * Waits until the board owes no text (`textPending`) and no pointed content (`contentPending`), then two
 * frames for the cards to draw it, or until `limit` milliseconds have passed: the scene builds text a
 * frame's worth at a time and content arrives load by load, and a board that still owes some is pictured
 * with empty rows or gray bars where it will be. Answers at once on a page with no board.
 */
export async function settleDrawing(limit = DRAWING_LIMIT_MS): Promise<void> {
  const deadline = performance.now() + drawingLimitOf(limit);
  let waited = false;
  while (drawingOwed() && performance.now() < deadline) {
    waited = true;
    await nextFrame();
  }
  // What arrived is drawn into the cards a frame or two later.
  if (waited) {
    await nextFrame();
    await nextFrame();
  }
}

/**
 * Waits until the board's camera has kept still and the scene has drawn no frame for six frames
 * (a glide, a fit or a follow that a play started has landed), then until the scene owes no text
 * (`settleDrawing`), then until every animation that ends has ended, or until
 * SETTLE_LIMIT_MS has passed, then until every context toolbar is at rest (#1386): a story's last
 * picture is then taken of the place its play ended, not of wherever the board had reached on a
 * busy machine.
 */
export async function settleBoard(
  limit = SETTLE_LIMIT_MS,
  drawingLimit = DRAWING_LIMIT_MS,
): Promise<void> {
  const deadline = performance.now() + limit;
  let key = boardKey();
  let still = 0;
  while (key !== "" && still < 6 && performance.now() < deadline) {
    await nextFrame();
    const now = boardKey();
    still = now === key ? still + 1 : 0;
    key = now;
  }
  await settleDrawing(drawingLimit);
  // The text wait is its own budget; the animations and toolbars keep theirs from here.
  const restDeadline = performance.now() + limit;
  while (!animationsAtRest() && performance.now() < restDeadline) await nextFrame();
  await settleToolbars(Math.max(0, restDeadline - performance.now()));
}
