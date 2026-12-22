/// <reference lib="dom" />
/**
 * @module
 * The files card (#1739, design specification 4.22): files dragged over the board put a wash over
 * the visible board and a card at its middle saying what each will become; the card changes its
 * words with the files, goes when the drag leaves or ends, and is never shown for text or a link.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { frameMiddle, sendDrag } from "./dropPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The files card's element, or null while there is none.
 */
function card(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-drop-card]");
}

/**
 * Whether the card is on screen: made, and not faded out.
 */
function shown(): boolean {
  const element = card();
  return element !== null && Number(getComputedStyle(element).opacity) > 0.5;
}

/**
 * A drag carrying files of the given types, none of them with bytes (a browser gives a page only
 * their kinds and types before the drop).
 */
function dragOf(...types: string[]): DataTransfer {
  const data = new DataTransfer();
  types.forEach((type, at) =>
    data.items.add(new File([new Uint8Array([1])], `file-${at}`, { type }))
  );
  return data;
}

/**
 * Two pictures and a spreadsheet say so, the card changes with the files, and it goes when the files
 * leave; a link dragged over says nothing.
 */
export async function cardSaysWhatFilesBecome(): Promise<void> {
  const state = await settledHarness();
  const at = frameMiddle(state);
  sendDrag(state, "dragover", at, dragOf("image/png", "image/jpeg", "text/csv"));
  await waitUntil(shown, "the files card");
  expectEqual(
    expectDefined(card() ?? undefined, "the card").textContent,
    "Drop to add 2 pictures and 1 spreadsheet as stickies",
    "what the files become",
  );
  // Another drag changes the words in place.
  sendDrag(state, "dragover", at, dragOf("image/png", "application/x-msdownload"));
  await waitUntil(
    () => card()?.textContent === "Drop to add 1 picture and 1 file to check",
    "the words changed",
  );
  // The card covers the board and takes no pointer, so the drag goes on through it.
  expectEqual(
    getComputedStyle(expectDefined(card() ?? undefined, "the card")).pointerEvents,
    "none",
  );
  // Leaving the board takes it away.
  sendDrag(state, "dragleave", at, dragOf("image/png"));
  await waitUntil(() => !shown(), "the card gone after the drag left");
  // A link dragged over is not files: no card.
  const link = new DataTransfer();
  link.setData("text/uri-list", "https://example.com/plan");
  sendDrag(state, "dragover", at, link);
  await animationFrames(4);
  expectTrue(!shown(), "no card for a link");
  // The story ends with the files over the board, so its picture shows the wash and the card.
  sendDrag(state, "dragover", at, dragOf("image/png", "image/jpeg", "text/csv"));
  await waitUntil(shown, "the card again");
}
