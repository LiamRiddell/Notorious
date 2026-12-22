/// <reference lib="dom" />
/**
 * @module
 * The plays of the panels' long lists (#1446): the Activity log of 10,000 entries draws a
 * screenful, opens at its newest row and names each row with its place in the whole log; entries
 * arriving while the reader is scrolled up never move what the reader is looking at, and while
 * the reader is at the end the newest is followed; the row with the keyboard stays drawn and
 * focused wherever it is scrolled to, and Up, Down, Home and End reach any row; scrolled near its
 * top, the log reads its earlier pages and keeps the reader's place. The same holds for the
 * History graph of hundreds of points, a thread of 200 messages and 2,000 comment threads.
 */
import { expectEqual, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { ACTIVITY_STORY } from "./activityLogStory.tsx";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { fitsWithin } from "./ringGeometry.ts";

/**
 * The most rows a long list may draw: a screenful and the rows past each edge, with room.
 */
const MOST_DRAWN = 60;

/**
 * The element `selector` names, or a failed check.
 */
function found<Kind extends Element = HTMLElement>(selector: string): Kind {
  const element = document.querySelector<Kind>(selector);
  if (element === null) throw new StoryCheckError(`expected ${selector} on the page`);
  return element;
}

/**
 * The windowed list named `name`.
 */
function list(name: string): HTMLElement {
  return found(`[data-virtual-rows='${name}'] [role='list']`);
}

/**
 * How many rows the list named `name` holds, drawn or not.
 */
function rowCount(name: string): number {
  return Number(found(`[data-virtual-rows='${name}']`).dataset["rows"]);
}

/**
 * The rows the list named `name` draws, in their order on the page.
 */
function drawn(name: string): HTMLElement[] {
  return [...list(name).querySelectorAll<HTMLElement>(":scope > [role='listitem']")];
}

/**
 * The element that scrolls the list named `name`: the panel body, or the list's own box.
 */
function scroller(name: string): HTMLElement {
  const own = found(`[data-virtual-rows='${name}']`);
  if (own.scrollHeight > own.clientHeight + 1) return own;
  return found(`[data-virtual-rows='${name}']`).closest<HTMLElement>(".nui-side-panel__body") ??
    own;
}

/**
 * A row's place in its list, from 1.
 */
function placeOf(row: Element | null): number {
  return Number(row?.closest("[role='listitem']")?.getAttribute("aria-posinset"));
}

/**
 * The first row whose top is in view of `box`.
 */
function firstInView(name: string, box: HTMLElement): HTMLElement {
  const top = box.getBoundingClientRect().top;
  const row = drawn(name).find((item) => item.getBoundingClientRect().top >= top);
  if (row === undefined) throw new StoryCheckError("expected a row in view");
  return row;
}

/**
 * The row under the middle of `box`, where the reader is reading.
 */
function middleInView(name: string, box: HTMLElement): HTMLElement {
  const area = box.getBoundingClientRect();
  const middle = area.top + area.height / 2;
  const distance = (item: HTMLElement) => {
    const rect = item.getBoundingClientRect();
    return rect.top <= middle && rect.bottom > middle
      ? 0
      : Math.min(Math.abs(rect.top - middle), Math.abs(rect.bottom - middle));
  };
  const rows = drawn(name).sort((one, other) => distance(one) - distance(other));
  const row = rows[0];
  if (row === undefined) throw new StoryCheckError("expected a row in the middle of the view");
  return row;
}

/**
 * Whether `box` is scrolled to its end.
 */
function atEnd(box: HTMLElement): boolean {
  return box.scrollTop + box.clientHeight >= box.scrollHeight - 24;
}

/**
 * A key pressed on the element with the keyboard; whether the page took it.
 */
function press(name: string): boolean {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
  document.activeElement?.dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * Checks a long list draws a screenful of rows, each named with its place, in order.
 */
async function expectScreenful(name: string, least: number): Promise<HTMLElement[]> {
  // The panel may still be opening, so the list is looked for without requiring it yet.
  await waitUntil(
    () =>
      document.querySelector(`[data-virtual-rows='${name}'] [role='list'] > [role='listitem']`) !==
        null,
    `the ${name} rows`,
  );
  await animationFrames(3);
  const rows = drawn(name);
  const size = rowCount(name);
  expectTrue(size >= least, `the ${name} list holds ${least} rows or more, not ${size}`);
  expectTrue(rows.length <= MOST_DRAWN, `a screenful of ${name} rows, not ${rows.length}`);
  expectTrue(
    rows.every((row) => row.getAttribute("aria-setsize") === String(size)),
    "each row says how many there are",
  );
  expectTrue(
    rows.every((row, at) => at === 0 || placeOf(row) > placeOf(rows[at - 1] ?? null)),
    "the rows are in the list's order on the page",
  );
  return rows;
}

/**
 * Waits for the log named `name` to open at its end, where a log opens: its own first scroll to
 * the newest row runs a little after the rows are drawn, and a play that scrolled before it would
 * be thrown back to the end by it.
 */
async function openedAtItsEnd(name: string): Promise<HTMLElement> {
  await waitUntil(() => atEnd(scroller(name)), "the log open at its end");
  await scrollSettled(scroller(name));
  return scroller(name);
}

/**
 * Waits until `box` has stayed where it is, and as tall, for five frames. A long list measures
 * its rows as they come into view and corrects its height and its place a few frames after a
 * scroll, so a play that acts or measures before then acts on a list that is about to move.
 */
async function scrollSettled(box: HTMLElement): Promise<void> {
  let still = 0;
  let last = "";
  await waitUntil(() => {
    const now = `${box.scrollTop} of ${box.scrollHeight}`;
    still = now === last ? still + 1 : 0;
    last = now;
    return still >= 5;
  }, "the scroll to settle");
}

/**
 * The log of 10,000 entries draws a screenful, opens at its newest row, and names each row with
 * its place among them all.
 */
export async function longLogDrawsAScreenful(): Promise<void> {
  const rows = await expectScreenful("activity", 10_000);
  await waitUntil(() => atEnd(scroller("activity")), "the log open at its end");
  expectEqual(placeOf(rows.at(-1) ?? null), rowCount("activity"), "the newest row is drawn");
  expectTrue(
    !(found("[data-board-side-panel]").innerHTML.includes("<script")),
    "a script-shaped note is text",
  );
}

/**
 * Entries arriving while the reader is scrolled up keep the row in view where it was, though the
 * oldest leave the log; at the end, the newest is followed.
 */
export async function arrivalsKeepThePlace(): Promise<void> {
  await expectScreenful("activity", 10_000);
  const box = await openedAtItsEnd("activity");
  box.scrollTop = box.scrollHeight / 2;
  await scrollSettled(box);
  const anchor = middleInView("activity", box);
  const key = anchor.dataset["rowKey"] ?? "";
  const top = anchor.getBoundingClientRect().top;
  const place = placeOf(anchor);
  const feed = ACTIVITY_STORY.current;
  feed?.add(40);
  feed?.flush();
  // The forty oldest leave the log above the reader's row, so its place in the list moves up.
  const row = () => list("activity").querySelector<HTMLElement>(`[data-row-key='${key}']`);
  await waitUntil(() => placeOf(row()) < place, "the entries drawn");
  await animationFrames(2);
  expectNear(row()?.getBoundingClientRect().top ?? -1, top, 1, "the row in view, in place");
  box.scrollTop = box.scrollHeight;
  await animationFrames(4);
  feed?.add(3);
  feed?.flush();
  // The newest entry drawn, in view at the end: its row is the last and the log shows its end.
  const newest = `entry-${feed?.state.entries[0]?.id ?? 0}`;
  const newestRow = () => list("activity").querySelector<HTMLElement>(`[data-row-key='${newest}']`);
  await waitUntil(() => newestRow() !== null, "the newest entry drawn");
  await waitUntil(() => atEnd(box), "the log following its newest row");
  await animationFrames(4);
  expectTrue(atEnd(box), `the log still at its end, at ${box.scrollTop} of ${box.scrollHeight}`);
  expectEqual(placeOf(newestRow()), rowCount("activity"), "the newest is the last row");
  const bottom = box.getBoundingClientRect().bottom;
  expectTrue(
    (newestRow()?.getBoundingClientRect().bottom ?? 0) <= bottom + 1,
    "the newest in view",
  );
}

/**
 * The row with the keyboard stays drawn and focused when scrolled far away; Up moves to the row
 * above, End to the newest and Home to the oldest, each drawn and focused.
 */
export async function keyboardKeptAcrossScroll(): Promise<void> {
  await expectScreenful("activity", 10_000);
  const box = await openedAtItsEnd("activity");
  const row = firstInView("activity", box);
  const control = row.querySelector<HTMLElement>("button") ?? row;
  control.focus();
  const place = placeOf(control);
  box.scrollTop = 0;
  await animationFrames(4);
  expectTrue(control.isConnected, "the focused row is still drawn");
  expectEqual(document.activeElement, control, "the keyboard stays on it");
  expectTrue(press("ArrowUp"), "Up is taken");
  await waitUntil(() => placeOf(document.activeElement) === place - 1, "Up to the row above");
  expectTrue(press("End"), "End is taken");
  await waitUntil(
    () => placeOf(document.activeElement) === rowCount("activity"),
    "End to the newest row",
  );
  expectTrue(press("Home"), "Home is taken");
  await waitUntil(() => placeOf(document.activeElement) === 1, "Home to the oldest row");
}

/**
 * Scrolled to its top, the log reads its earlier pages, says so while it reads, and keeps the
 * row the reader was on where it was.
 */
export async function earlierPagesRead(): Promise<void> {
  await expectScreenful("activity", 500);
  const box = await openedAtItsEnd("activity");
  const before = rowCount("activity");
  box.scrollTop = 0;
  // The reader's row is read as soon as the first rows are drawn, before the page arrives when the
  // renderer shows that, and then watched at every frame through the arrival and the frames after it,
  // so the row keeps its place all the way and not only at the end of it (#3734).
  await waitUntil(
    () => drawn("activity").some((item) => placeOf(item) === 1),
    "the first rows drawn",
  );
  const anchor = middleInView("activity", box);
  const key = anchor.dataset["rowKey"] ?? "";
  const top = anchor.getBoundingClientRect().top;
  const rowTop = () =>
    list("activity").querySelector<HTMLElement>(`[data-row-key='${key}']`)
      ?.getBoundingClientRect().top ?? Number.NaN;
  let farthest = 0;
  const watch = () => {
    farthest = Math.max(farthest, Math.abs(rowTop() - top));
  };
  await waitUntil(() => {
    watch();
    return rowCount("activity") > before;
  }, "an earlier page read");
  for (let frame = 0; frame < 24; frame++) {
    await animationFrames(1);
    watch();
  }
  await scrollSettled(box);
  expectNear(rowTop(), top, 1, "the reader's row in place");
  expectTrue(
    farthest <= 1,
    `the reader's row never left its place by more than 1 px, not ${farthest}`,
  );
  // Up to the first entry, then nothing more is read.
  for (let page = 0; page < 4 && ACTIVITY_STORY.current?.state.earlier !== "none"; page++) {
    box.scrollTop = 0;
    await waitUntil(
      () => ACTIVITY_STORY.current?.state.earlier !== "reading",
      "the page read",
    );
    await animationFrames(2);
  }
  expectEqual(ACTIVITY_STORY.current?.state.entries.length, 1_000, "every entry read");
  // Read to its first entry, the log stays where the reader left it, never thrown to its end.
  box.scrollTop = 0;
  await animationFrames(8);
  expectTrue(box.scrollTop < 50, `the log stays at its top, not at ${box.scrollTop}`);
  expectEqual(ACTIVITY_STORY.current?.state.earlier, "none", "nothing earlier left");
}

/**
 * A thread of 200 messages draws a screenful, opens at its newest message, and names each with
 * its place.
 */
export async function longThread(): Promise<void> {
  const rows = await expectScreenful("thread", 200);
  await waitUntil(() => atEnd(scroller("thread")), "the thread open at its end");
  expectEqual(placeOf(rows.at(-1) ?? null), 200, "the newest message is drawn");
}

/**
 * The Comments panel with 2,000 threads draws a screenful; End reaches the last thread and Home
 * the first, each focused.
 */
export async function manyCommentThreads(): Promise<void> {
  await expectScreenful("comments", 2_000);
  const first = drawn("comments")[0]?.querySelector<HTMLElement>("button");
  first?.focus();
  expectTrue(press("End"), "End is taken");
  await waitUntil(
    () => placeOf(document.activeElement) === rowCount("comments"),
    "End to the last thread",
  );
  expectTrue(press("Home"), "Home is taken");
  await waitUntil(() => placeOf(document.activeElement) === 1, "Home to the first thread");
  // The ring is measured once the scroll to the first thread has finished, not part way.
  await scrollSettled(scroller("comments"));
  expectRingWhole(document.activeElement);
}

/**
 * The row that holds the keyboard draws the kit's inside ring (#3419, pitfall P13): an outline in
 * its own box, inset by the gap and the width, and that box lies inside every ancestor that clips,
 * so the list's scroll box cuts none of its four sides.
 */
function expectRingWhole(row: Element | null): void {
  expectTrue(row instanceof HTMLElement && row.matches(":focus-visible"), "the row has the ring");
  if (!(row instanceof HTMLElement)) return;
  const style = getComputedStyle(row);
  expectTrue(
    style.outlineStyle === "solid" && parseFloat(style.outlineWidth) > 0 &&
      parseFloat(style.outlineOffset) < 0,
    `the row draws the kit's ring inside its box (${style.outline}, offset ${style.outlineOffset})`,
  );
  const box = row.getBoundingClientRect();
  for (let parent = row.parentElement; parent !== null; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflow === "visible") continue;
    expectTrue(
      fitsWithin(box, parent.getBoundingClientRect()),
      `the ring is not cut by ${parent.tagName.toLowerCase()}`,
    );
  }
}

/**
 * The point the History graph's keyboard is on, by its place in the whole history.
 */
function activePoint(): number {
  const graph = found("[role='listbox']");
  const id = graph.getAttribute("aria-activedescendant") ?? "";
  return Number(document.getElementById(id)?.getAttribute("aria-posinset"));
}

/**
 * Hundreds of points draw a screenful named with their places; End reaches the oldest point and
 * the line counting what is left out, and Home the newest.
 */
export async function manyPointsWindowed(): Promise<void> {
  await waitUntil(() => document.querySelector("[role='option']") !== null, "the points");
  await animationFrames(3);
  const options = [...document.querySelectorAll<HTMLElement>("[role='option']")];
  expectTrue(options.length <= MOST_DRAWN, `a screenful of points, not ${options.length}`);
  const size = Number(options[0]?.getAttribute("aria-setsize"));
  expectTrue(size >= 400, `every point counted, not ${size}`);
  expectEqual(options[0]?.getAttribute("aria-posinset"), "1", "the newest point first");
  const graph = found("[role='listbox']");
  graph.focus();
  expectTrue(press("End"), "End is taken");
  await waitUntil(() => activePoint() === size, "End to the oldest point");
  await waitUntil(
    () => (graph.textContent ?? "").includes("earlier changes are not shown"),
    "the line counting what is left out",
  );
  press("Home");
  await waitUntil(() => activePoint() === 1, "Home to the newest point");
}
