/// <reference lib="dom" />
/**
 * @module
 * The shortcuts sheet in a short window with the chat's ask bar at the foot of the board (#4001):
 * the sheet rests above the bar and not under it, shows at least five lines of rows,
 * and lists no key for a tool that is not on the rail (Table, Y; Mermaid, Shift+M). Run on the
 * chat story, whose board registers the bar's rectangle with the board's insets.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectTrue } from "./assertions.ts";
import { settledIn, until } from "./chatPlays.ts";
import { sheet, sheetAtRest } from "./shortcutsPlays.ts";
import type { PlayContext } from "./storyTypes.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";

/**
 * The lines of rows the open sheet shows at once, from its list's height and its first row's.
 */
function visibleLines(): number {
  const list = sheet()?.querySelector("ul");
  const row = list?.querySelector("[data-shortcut-row]");
  if (list === null || list === undefined || row === null || row === undefined) return 0;
  return list.clientHeight / row.getBoundingClientRect().height;
}

/**
 * Opens the sheet over the resting bar, then checks where it rests and what it lists.
 */
export async function sheetRestsAboveTheAskBar(context: PlayContext<ChatStoryArgs>): Promise<void> {
  expectTrue(await settledIn(context, "bar"), "the bar rests");
  useBoardStore.getState().setShortcutsOpen(true);
  expectTrue(await until(() => sheet() !== null), "the sheet opened");
  await sheetAtRest();
  const bar = context.canvasElement.querySelector(
    "[data-docked-panel='chat'], [data-region='chat']",
  );
  expectTrue(bar !== null, "the ask bar is drawn");
  // The sheet rises clear of the bar: its foot is above the bar's top.
  const foot = sheet()?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY;
  const barTop = bar?.getBoundingClientRect().top ?? 0;
  expectTrue(foot <= barTop, `the sheet's foot ${foot} is above the bar's top ${barTop}`);
  expectTrue(visibleLines() >= 5, `five lines of rows show, not ${visibleLines()}`);
  const text = sheet()?.textContent ?? "";
  const named = /.{0,30}(Table|Mermaid).{0,30}/.exec(text)?.[0];
  expectTrue(named === undefined, `no row names Table or Mermaid, but found "${named}"`);
  expectTrue(!/\bShift M\b/.test(text), "no row lists Shift M");
}
