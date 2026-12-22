/// <reference lib="dom" />
/**
 * @module
 * The checks of the chat's Code Mode progress line stories (#3561): a line appears while a run is
 * running, its count and last line follow the core's feed, the count and last line sit in a part
 * that is never announced, and the line goes when the run leaves the feed. Each play reads only
 * what a person or a screen reader meets; the feed is the story's stand-in, set in the app's state
 * as the core's snapshot sets it.
 */
import { useAppStore } from "../../packages/app/src/store/appStore.ts";
import type { AppSnapshot } from "../../packages/app/src/types.ts";
import { expectEqual, expectTrue } from "./assertions.ts";
import { settledIn, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import type { PlayContext } from "./storyTypes.ts";

type Context = PlayContext<ChatStoryArgs>;

/**
 * Tells the page the runs the core's feed holds now.
 */
function feed(lines: number, lastLine: string, running = true): void {
  const kept = useAppStore.getState().app;
  expectTrue(kept !== null, "the story has an app snapshot");
  const runs: NonNullable<AppSnapshot["codeModeRuns"]> = running
    ? [{ id: 1, agent: "Rae", phase: "running", lines, lastLine }]
    : [];
  if (kept !== null) useAppStore.setState({ app: { ...kept, codeModeRuns: runs } });
}

/**
 * The progress line on the page, or null.
 */
function line(context: Context): HTMLElement | null {
  return context.canvasElement.querySelector<HTMLElement>("[data-chat-line='code-run']");
}

/**
 * A running run draws its line with the sentence, the count and the last line; the detail is in a
 * part that is not announced, and a new line of output changes it in place.
 */
export async function lineShowsTheRun(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  expectEqual(line(context), null, "no line before a run");
  feed(3, "moved 12 blocks");
  expectTrue(await until(() => line(context) !== null), "the line appears");
  const shown = line(context);
  expectTrue(shown?.textContent?.includes("Rae is running a script") === true, "it names the run");
  expectTrue(shown?.textContent?.includes("3 lines of output") === true, "it counts the output");
  expectTrue(shown?.textContent?.includes("moved 12 blocks") === true, "it shows the last line");
  expectEqual(
    shown?.querySelector("[aria-live='off'] [data-code-run-last]")?.textContent,
    "moved 12 blocks",
    "the last line is in the part that is never announced",
  );
  feed(4, "moved 13 blocks");
  expectTrue(
    await until(() => line(context)?.textContent?.includes("moved 13 blocks") === true),
    "the line follows the script",
  );
}

/**
 * The run leaves the feed (ended, stopped, or its agent disconnected): the line goes.
 */
export async function lineGoesWithTheRun(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  feed(1, "first");
  expectTrue(await until(() => line(context) !== null), "the line appears");
  feed(0, "", false);
  expectTrue(await until(() => line(context) === null), "the line goes with the run");
}
