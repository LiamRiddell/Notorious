/// <reference lib="dom" />
/**
 * @module
 * Play steps for the text block's remaining states (#1877, text.md section 18): the pointer over
 * it outlines it, a turned one draws turned, far out the board draws a bar and no kit card, at
 * 25% its lines are drawn by the board, and either side of the swap at 35% its text starts in
 * the same place, so crossing it moves no word.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, hoverOnCanvas } from "./gestures.ts";
import { selectAndSeeToolbar, toolbarControl, toolbarControls } from "./toolbarPlays.ts";

/**
 * The pointer over the text block outlines it with the hover line; over empty board it takes the
 * outline away.
 */
export async function hoverOutlinesTheText(id: string): Promise<void> {
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(id), "the text block on screen");
  await hoverOnCanvas(state.canvas, at);
  await waitUntil(() => state.overlay()?.hover !== null, "the hover line drawn");
  const hover = expectDefined(state.overlay()?.hover ?? undefined, "the hover line");
  expectTrue(hover.width > 0, "the hover line has a width");
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  await hoverOnCanvas(state.canvas, empty);
  await waitUntil(() => state.overlay()?.hover === null, "the hover line taken away");
}

/**
 * A turned text block is stored turned and its card is drawn turned about its middle, with the
 * hover line turned as far.
 */
export async function turnedTextDrawsTurned(id: string, degrees: number): Promise<void> {
  const state = await settledHarness();
  expectEqual(state.block(id)?.rotation, degrees, "the stored turn");
  await waitUntil(() => {
    const card = document.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"]`);
    return card === null || card.style.transform.includes(`rotate(${degrees}deg)`);
  }, "the text card turned, where the card layer draws it");
  const at = expectDefined(state.blockOnScreen(id), "the turned text on screen");
  await hoverOnCanvas(state.canvas, at);
  await waitUntil(() => state.overlay()?.hover?.turn === degrees, "the hover line turned with it");
}

/**
 * Whether the board draws the kit's cards at this zoom, as the story says: far out and at 25% the
 * GPU draws the text, and no card of the kit is mounted.
 */
export async function textDrawnWithoutKitCards(): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  expectTrue(!state.kitCardsDrawn(), "the GPU draws the text, not the kit's card");
}

/**
 * Either side of the swap at 35% the board and the kit's card each draw the text block: at 34% the
 * GPU draws it and no card is mounted, at 36% the kit's card is (`kit`), and in both the block's
 * words are on the board, drawn by one or the other, so crossing the swap changes no word.
 */
export async function textDrawnAtTheZoom(id: string, words: string, kit: boolean): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  expectEqual(state.kitCardsDrawn(), kit, "whether the kit's card draws the text at this zoom");
  expectEqual(state.block(id)?.text.includes(words), true, "the text block holds its words");
  if (kit) {
    const card = document.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"]`);
    expectTrue(card?.textContent?.includes(words) === true, "the kit's card shows the words");
  }
}

/**
 * A fixed width text block selected shows the bar's Auto width toggle off; pressing it makes the
 * block follow its text (`board.block.style`, one change), and pressing it again fixes the width
 * it has (#1743, text.md section 18 item 1).
 */
export async function autoWidthFromTheBar(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const wanted = expectDefined(
    toolbarControls().find((control) => control.endsWith("autoWidth")),
    "the bar's Auto width toggle",
  );
  expectEqual(state.block(id)?.style.widthMode, "fixed", "fixed to begin with");
  toolbarControl(wanted).click();
  await waitUntil(
    () => state.block(id)?.style.widthMode === "auto",
    "the block following its text",
  );
  await waitUntil(
    () => toolbarControl(wanted).getAttribute("aria-pressed") === "true",
    "the toggle on",
  );
  toolbarControl(wanted).click();
  await waitUntil(() => state.block(id)?.style.widthMode === "fixed", "the width fixed again");
}
