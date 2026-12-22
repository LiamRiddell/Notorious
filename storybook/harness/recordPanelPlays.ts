/// <reference lib="dom" />
/**
 * @module
 * The side panel's plays (#453), on the record panel story (recordPanelStory.tsx): Accept and
 * Discard run on an open thread and are absent on one decided elsewhere; the empty board says so;
 * a point of the graph opens that moment through its command; hundreds of points stay within the
 * kit's cap; a hostile name is drawn as text; the banner sits beside the panel, never over it
 * (#1185), and offers Back to now and a disabled Restore this version.
 */
import { expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { RECORD_PANEL_CALLS } from "./recordPanelStory.tsx";
import { animationFrames } from "./gestures.ts";
import { expectBannerBesidePanel } from "./bannerPlacement.ts";

/**
 * The text of the panel.
 */
function panelText(): string {
  return document.querySelector("[data-board-side-panel]")?.textContent ?? "";
}

/**
 * The button named `label` inside the story, or null.
 */
function button(label: string): HTMLButtonElement | null {
  return [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((one) => (one.textContent ?? "").trim() === label) ?? null;
}

/**
 * Accept and Discard on an open thread each run their decision.
 */
export async function threadDecisions(): Promise<void> {
  await animationFrames(2);
  expectTrue(
    panelText().includes("Waiting for you"),
    "the open thread says it waits",
  );
  button("Accept")?.click();
  button("Discard")?.click();
  await animationFrames(1);
  expectSameList(
    RECORD_PANEL_CALLS,
    ["accept t1", "discard t1"],
    "each decision runs",
  );
}

/**
 * A thread decided on another device shows where it stands and offers neither button.
 */
export async function threadDecidedElsewhere(): Promise<void> {
  await animationFrames(2);
  expectTrue(panelText().includes("Discarded"), "the standing shows");
  expectEqual(button("Accept"), null, "no Accept");
  expectEqual(button("Discard"), null, "no Discard");
}

/**
 * An empty board says so.
 */
export async function emptyBoard(): Promise<void> {
  await animationFrames(2);
  const text = panelText();
  expectTrue(
    text.includes("Nothing has happened on this board yet.") ||
      text.includes("This board has no changes yet."),
    "the empty line shows",
  );
}

/**
 * A point of the graph, pressed, opens that moment through app.history.view.
 */
export async function pointOpens(): Promise<void> {
  await animationFrames(2);
  const options = document.querySelectorAll<HTMLElement>("[role='option']");
  expectTrue(options.length >= 4, "the points are listed");
  options[options.length - 1]?.click();
  await animationFrames(1);
  expectSameList(
    RECORD_PANEL_CALLS,
    ['app.history.view {"index":0}'],
    "the oldest point opens the first change",
  );
}

/**
 * Hundreds of points draw within the kit's cap; the line saying what is left out is the last
 * point, drawn once the graph is scrolled to its end (manyPointsWindowed, #1446).
 */
export async function manyPoints(): Promise<void> {
  await animationFrames(2);
  expectTrue(
    document.querySelectorAll("[role='option']").length <= 500,
    "no more than the cap is drawn",
  );
}

/**
 * A hostile name is text: no image or script was made from it.
 */
export async function hostileNameIsText(): Promise<void> {
  await animationFrames(2);
  const panel = document.querySelector("[data-board-side-panel]");
  expectEqual(
    panel?.querySelector("img[src='x'], script"),
    null,
    "no markup from a name",
  );
  expectTrue(!panelText().includes("‮"), "no direction override survives");
}

/**
 * The banner over a viewed moment sits beside the panel (#1185), says it is read only, offers
 * Back to now, and keeps Restore this version disabled until its command exists (#454).
 */
export async function bannerBackToNow(): Promise<void> {
  await animationFrames(2);
  await expectBannerBesidePanel("[data-board-side-panel]");
  const banner = document.querySelector("[data-past-banner]");
  expectTrue(
    (banner?.textContent ?? "").includes("read only"),
    "the banner says read only",
  );
  expectTrue(
    button("Restore this version")?.disabled === true,
    "Restore waits for its command",
  );
  button("Back to now")?.click();
  await animationFrames(1);
  expectSameList(
    RECORD_PANEL_CALLS,
    ["app.history.back {}"],
    "Back to now runs its command",
  );
}
