/**
 * @module
 * Tags on stickies (#231, ADR-0123), run in both themes: stickies with none, one and eight tags;
 * the Tags popover open over a sticky; two stickies tagged from the popover and the tag renamed;
 * Filter keeping the stickies tagged Risk; and the stickies tagged Risk highlighted (#987). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  filterByTag,
  highlightByTag,
  tagsOnStickies,
  tagsPopoverOpen,
  tagTwoAndRename,
} from "../../../storybook/harness/tagPlays.ts";

/**
 * The tags board at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Sticky/Tags",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "tags", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Stickies with no tags, one and eight.
 */
export const Chips: Story<BoardStoryArgs> = {
  name: "No tags, one and eight",
  play: tagsOnStickies,
};

/**
 * The Tags popover over the sticky tagged Risk.
 */
export const PopoverOpen: Story<BoardStoryArgs> = {
  name: "Tags popover",
  play: tagsPopoverOpen,
};

/**
 * Two stickies tagged Launch, then the tag renamed Release.
 */
export const TagAndRename: Story<BoardStoryArgs> = {
  name: "Tag two, then rename",
  play: tagTwoAndRename,
};

/**
 * Filter keeping the stickies tagged Risk.
 */
export const Filter: Story<BoardStoryArgs> = {
  name: "Filter by tag",
  play: filterByTag,
};

/**
 * The stickies tagged Risk highlighted, every other block faint (#987).
 */
export const Highlight: Story<BoardStoryArgs> = {
  name: "Highlight by tag",
  play: highlightByTag,
};
