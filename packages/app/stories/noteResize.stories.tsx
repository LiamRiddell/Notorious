/**
 * @module
 * The note's height stories (#46, #3281, ADR-0087): its bottom right corner handle (a note shows
 * its four corners alone) adds room and stops at its content, a double click on the corner stores
 * nothing, and the menu row Fit height to content stores the height the card measured in one undo
 * step and is dimmed on a locked note, in both themes.
 */
import {
  cornerHandleSetsTheHeight,
  menuRowFitsTheHeight,
  menuRowIsDimmedOnALockedNote,
  scenePlansTheFit,
} from "../../../storybook/harness/noteHeightPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One note at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Note/Resize",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The bottom right corner down, up past the content, then down again and double clicked.
 */
export const BottomHandle: Story<BoardStoryArgs> = {
  name: "Corner handle sets the height",
  play: () => cornerHandleSetsTheHeight("kind-note"),
};

/**
 * Fit height to content from the note's menu: the stored height is the measured one, and one undo
 * gives the taller height back.
 */
export const FitHeightFromTheMenu: Story<BoardStoryArgs> = {
  name: "Menu row fits the height",
  args: { contextUi: true },
  play: () => menuRowFitsTheHeight("kind-note"),
};

/**
 * A locked note's Fit height to content row is dimmed "Locked" and stores nothing.
 */
export const FitHeightOnALockedNote: Story<BoardStoryArgs> = {
  name: "Menu row dimmed on a locked note",
  args: { contextUi: true },
  play: () => menuRowIsDimmedOnALockedNote("kind-note"),
};

/**
 * The scene's plan for two notes, one folded: the open note fitted, the folded one counted, no
 * block, a held note and a read only board fitting nothing, and one undo giving the height back.
 */
export const ScenePlansTheFit: Story<BoardStoryArgs> = {
  name: "Scene plans the fit",
  args: { fixture: "two-notes", contextUi: true },
  play: () => scenePlansTheFit(),
};
