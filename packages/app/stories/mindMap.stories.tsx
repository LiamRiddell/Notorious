/**
 * @module
 * The mind map stories (#166, ADR-0230): a tree typed without the mouse from one rounded shape,
 * Tab adding a child and Enter a sibling, Enter in a root taking a new line, and a root pill placed
 * from the rail growing a child from each of its plus circles (#1902). Every story runs
 * in both themes (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  enterInARootTakesALine,
  heldMapRootShowsDotsNotPluses,
  plusCirclesGrowEachWay,
  typeAMindMap,
} from "../../../storybook/harness/mindMapPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The mind map stories: the root "Launch" at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Mind map",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "mind-map", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Typing in the root, Tab for a child, Enter for its sibling: a root with two children.
 */
export const TypeAMindMap: Story<BoardStoryArgs> = {
  name: "Tab adds a child, Enter a sibling",
  play: typeAMindMap,
};

/**
 * Enter in a shape no line comes into takes a new line, as before.
 */
export const EnterInARoot: Story<BoardStoryArgs> = {
  name: "Enter in a root takes a new line",
  play: enterInARootTakesALine,
};

/**
 * A root pill as the rail's Mind map tile places it: its four plus circles each add a child that
 * way, one undo step each (#1902).
 */
export const PlusCircles: Story<BoardStoryArgs> = {
  name: "A root's plus circles add a child each way",
  args: { fixture: "mind-map-root", count: 0, zoom: 1 },
  play: plusCirclesGrowEachWay,
};

/**
 * A stored map's root while mind maps are held back for quality (ADR-0549): its ordinary dots
 * show, no plus circle does, and a dot adds an ordinary connected block.
 */
export const HeldRootShowsDots: Story<BoardStoryArgs> = {
  name: "A held map's root shows dots, not plus circles",
  args: { fixture: "mind-map-root", count: 0, zoom: 1 },
  play: heldMapRootShowsDotsNotPluses,
};
