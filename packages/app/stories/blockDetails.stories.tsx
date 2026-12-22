/**
 * @module
 * The Info submenu (#227), run in both themes: a sticky an agent made and a person last edited
 * names both with the times, a block written before stamps says Unknown, and a selection of two
 * says how many there are of each kind. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  detailsCountKinds,
  detailsNameMakerAndEditor,
  detailsSayUnknownBeforeStamps,
} from "../../../storybook/harness/blockDetailsPlays.ts";

/**
 * The Info board at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Info",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "block-info", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A block made by an agent and last edited by a person.
 */
export const MakerAndEditor: Story<BoardStoryArgs> = {
  name: "Made by an agent, edited by a person",
  // Two captures of one build differed: its last picture depends on how fast the machine draws.
  tags: ["unsteady-picture"],
  play: detailsNameMakerAndEditor,
};

/**
 * A block written before stamps.
 */
export const BeforeStamps: Story<BoardStoryArgs> = {
  name: "Written before stamps",
  play: detailsSayUnknownBeforeStamps,
};

/**
 * Two blocks selected.
 */
export const Several: Story<BoardStoryArgs> = {
  name: "Several blocks",
  play: detailsCountKinds,
};
