/**
 * @module
 * Dropping from other apps onto the board (#195, ADR-0117): files dragged over a frame tint it and
 * show where they land; text dropped there becomes a note inside it and a web address a link card;
 * and a picture
 * dropped there becomes an image inside it. Every story runs in both themes
 * (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { cardSaysWhatFilesBecome } from "../../../storybook/harness/dropCardPlays.ts";
import {
  filesOverAFrame,
  pictureDropped,
  textAndLinkDropped,
} from "../../../storybook/harness/dropPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The frames board at 50%, its empty frame on screen.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Drop from other apps",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", count: 0, zoom: 0.5 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Files dragged over the empty frame: it is tinted and an outline shows where they land.
 */
export const DragOver: Story<BoardStoryArgs> = {
  name: "Files over a frame",
  play: filesOverAFrame,
};

/**
 * Text dropped on the frame becomes a note inside it, and a web address a link card (#181).
 */
export const TextAndLink: Story<BoardStoryArgs> = {
  name: "Text and a link dropped",
  play: textAndLinkDropped,
};

/**
 * A picture dropped on the frame becomes an image inside it.
 */
export const Picture: Story<BoardStoryArgs> = {
  name: "A picture dropped",
  play: pictureDropped,
};

/**
 * Files dragged over the board put a card at its middle saying what each will become: "Drop to add
 * 2 pictures and 1 spreadsheet as stickies" (#1739).
 */
export const FilesCard: Story<BoardStoryArgs> = {
  name: "The files card",
  play: cardSaysWhatFilesBecome,
};
