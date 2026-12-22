/// <reference lib="dom" />
/**
 * @module
 * The docked chat in a window that leaves it less room than its width (a window 774 wide leaves
 * 294 after the screen's least width, 480). A story cannot resize the window, so the play shrinks
 * the room the dock grants the end strip, as the dock does when the window narrows, and holds the
 * column to it: the column ends no wider than the strip, and the board's card, zoom card and tool
 * rail end before the column starts, never under it.
 */
import { SIZE } from "@notorious/ui";
import { useWindowDockStore } from "../../packages/app/src/windowDock.ts";
import { expectNear, expectTrue } from "./assertions.ts";
import { expectBoardKeepsToTheRoom, host, settledIn, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import type { PlayContext } from "./storyTypes.ts";

/**
 * The room the play leaves the strip: less than the column's default width and above the least
 * the screen keeps beside it.
 */
const NARROW_ROOM: number = SIZE["inspector-width"] - 100;

/**
 * With the strip's room cut, the docked column is drawn at the room and no wider, and the board's
 * regions end before it starts.
 */
export async function dockedColumnFitsTheRoom(context: PlayContext<ChatStoryArgs>): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the chat is docked");
  // The store is module global: the room it held is put back whatever the checks find.
  const kept = useWindowDockStore.getState().room;
  const keptWidth = Math.round(host(context)?.getBoundingClientRect().width ?? 0);
  useWindowDockStore.getState().setRoom(NARROW_ROOM);
  try {
    await checkFits(context);
  } finally {
    useWindowDockStore.getState().setRoom(kept);
  }
  await settleBesideColumn(context, keptWidth);
  // The refit after the room is back leaves the board in the room, at rest, whichever way it went.
  await expectBoardKeepsToTheRoom(context);
}

/**
 * Waits for the column to be back at its width and for every region that sits beside it (the
 * board's panels among them) to end before it starts, once the room is put back, so the story's own
 * checks read the layout at rest and not the one the narrow room left.
 */
async function settleBesideColumn(
  context: PlayContext<ChatStoryArgs>,
  width: number,
): Promise<void> {
  const document = context.canvasElement.ownerDocument;
  const regions = ["board", "view", "tools", "toolbar", "panel"];
  expectTrue(
    await until(() => {
      const column = host(context)?.getBoundingClientRect();
      // The column is back to the width it had before the room was cut.
      if (Math.round(column?.width ?? 0) !== width) return false;
      const left = column?.left ?? 0;
      return regions.every((region) =>
        [...document.querySelectorAll(`[data-region='${region}']`)].every((element) =>
          element.getBoundingClientRect().right <= left + 1
        )
      );
    }),
    "the regions end before the column starts once the room is back",
  );
}

/**
 * The checks of `dockedColumnFitsTheRoom`, with the room already cut.
 */
async function checkFits(context: PlayContext<ChatStoryArgs>): Promise<void> {
  expectTrue(
    await until(() => Math.round(host(context)?.getBoundingClientRect().width ?? 0) <= NARROW_ROOM),
    "the column is drawn no wider than the room the window grants",
  );
  const column = host(context)?.getBoundingClientRect();
  expectNear(column?.width ?? 0, NARROW_ROOM, 1, "the column takes the whole room");
  const document = context.canvasElement.ownerDocument;
  for (const region of ["board", "view", "tools", "toolbar"]) {
    const box = document.querySelector(`[data-region='${region}']`)?.getBoundingClientRect();
    expectTrue(box !== undefined, `the ${region} region is drawn`);
    expectTrue(
      await until(() =>
        (document.querySelector(`[data-region='${region}']`)?.getBoundingClientRect().right ??
          Infinity) <= (column?.left ?? 0) + 1
      ),
      `the ${region} region ends before the column starts`,
    );
  }
}

/**
 * The least width the play leaves the title bar: the mark, Search at its narrowest and the gaps
 * between them, in a window that gave the column almost all of its width.
 */
const NARROW_BAR = 360;

/**
 * The title bar beside the docked column (ADR-0631): the column stands the window's full height,
 * and the bar's end edge is the column's start edge, at the column's own width and again when the
 * window's room cuts the column. The mark and Search stay whole inside what the bar keeps, also
 * when the bar is only `NARROW_BAR` wide, and none of the bar is under the column.
 */
export async function titleBarBesideTheColumn(context: PlayContext<ChatStoryArgs>): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the chat is docked");
  const document = context.canvasElement.ownerDocument;
  // The bar and the column share an edge once the dock settles, so the check is waited for.
  const bar = () => context.canvasElement.querySelector("[data-titlebar]")?.getBoundingClientRect();
  const beside = () => {
    const column = host(context)?.getBoundingClientRect();
    const box = bar();
    if (column === undefined || box === undefined) return false;
    return Math.abs(box.right - column.left) <= 1;
  };
  expectTrue(await until(beside), "the title bar ends at the column's edge");
  expectNear(
    host(context)?.getBoundingClientRect().top ?? Number.NaN,
    0,
    1,
    "the column keeps the top",
  );
  // Give the strip almost the whole window, as a narrow window leaves the bar, then read the
  // bar's parts against what it keeps; the claim is put back and the layout waited for.
  const claimed = useWindowDockStore.getState().laidOut;
  useWindowDockStore.getState().setLaidOut(document.documentElement.clientWidth - NARROW_BAR);
  try {
    expectTrue(await until(() => Math.abs((bar()?.width ?? 0) - NARROW_BAR) <= 1), "a narrow bar");
    const box = bar();
    const search = document.querySelector("[data-measure='title-bar-search']")
      ?.getBoundingClientRect();
    const mark = document.getElementById("titlebar-menu")?.getBoundingClientRect();
    expectTrue(box !== undefined && search !== undefined && mark !== undefined, "parts are drawn");
    if (box === undefined || search === undefined || mark === undefined) return;
    expectTrue(search.left >= box.left && search.right <= box.right, "Search is inside the bar");
    expectTrue(mark.left >= box.left && mark.right <= box.right, "the mark is inside the bar");
    expectTrue(search.left >= mark.right, "Search does not run under the mark");
  } finally {
    useWindowDockStore.getState().setLaidOut(claimed);
  }
  expectTrue(await until(beside), "the title bar is back at the column's edge");
}
