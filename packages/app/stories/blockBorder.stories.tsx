/**
 * @module
 * Borders (#216), run in both themes on the borders board: each style, solid, dashed and dotted,
 * at each width stop from 1 to 24, on notes, with a dotted frame and shape under them, read back
 * at 10% to 400%; and a note given a dotted 4 unit red border from its Border item, undone and
 * redone. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  bordersCrispAtEveryZoom,
  dottedRedBorderUndoRedo,
} from "../../../storybook/harness/borderPlays.ts";

/**
 * The borders board with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Border",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "borders", count: 0, zoom: 0.4, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every style at every width, left as the board shows it at 40%.
 */
export const EveryStyleAndWidth: Story<BoardStoryArgs> = {
  name: "Every style and width",
};

/**
 * Each style read back from the canvas at 10%, 20% and 34%, and from the kit's cards at 100% and
 * 400%.
 */
export const CrispAtEveryZoom: Story<BoardStoryArgs> = {
  name: "Crisp at every zoom",
  play: bordersCrispAtEveryZoom,
};

/**
 * A note given a dotted 4 unit red border, undone and redone.
 */
export const DottedRedBorder: Story<BoardStoryArgs> = {
  name: "Dotted red border, undone and redone",
  play: dottedRedBorderUndoRedo,
};
