/**
 * @module
 * Switching boards with the one kit card layer the board screen keeps (#472), in both themes:
 * no card of the board left is ever mounted over the next board, whether the board left was
 * fully drawn, left and come back to at once, or still loading. Story files import only the
 * harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardSwitchStory } from "../../../storybook/harness/boardSwitchStory.tsx";
import {
  switchingShowsNoOtherBoard,
  switchingWhileLoadingShowsNoOtherBoard,
} from "../../../storybook/harness/boardSwitchPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two boards at 100%, so the kit's cards draw them, and a button that switches between them.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Board/Switching boards",
  render: () => <BoardSwitchStory />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * From a board fully drawn to another, then away and straight back.
 */
export const SwitchDrawn: Story<Record<string, never>> = {
  name: "From a drawn board, and back at once",
  play: switchingShowsNoOtherBoard,
};

/**
 * Away from a board whose scene is still being made.
 */
export const SwitchLoading: Story<Record<string, never>> = {
  name: "While the first board loads",
  // Its board's grid is drawn at one of two places from run to run, the cards at the same place
  // every time, so its picture is not compared (#1413, #1386, ADR-0020).
  tags: ["unsteady-picture"],
  play: switchingWhileLoadingShowsNoOtherBoard,
};
