/**
 * @module
 * Groups (#188, ADR-0126): three stickies selected and grouped by Ctrl+G or by Group in the
 * right-click menu become one group round them, selected; a click on any of them selects the
 * group, a drag moves the three together, and Ctrl+Shift+G or Ungroup takes it apart. A double
 * click enters the group to drag or edit one member, and Escape steps out (#189). Every story
 * runs in both themes (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { groupBarRestylesItsMembers } from "../../../storybook/harness/groupBarPlays.ts";
import {
  ctrlClickPicksAMember,
  enterAGroup,
  groupBoxDashedOnHover,
  groupFromTheMenu,
  groupMenuHasItsRows,
  groupWithTheKeys,
} from "../../../storybook/harness/groupPlays.ts";
import {
  groupEnteredShowsADashedBox,
  groupEntersAndLeavesByKeyboard,
  groupHeldByAPersonAndAnAgent,
  groupHoverFadesIn,
  groupHoverIsInstantUnderReducedMotion,
  groupLockedLooksLocked,
  groupPressedSelectsTheWholeGroup,
  groupSelectedShowsItsBox,
} from "../../../storybook/harness/groupStatePlays.ts";
import { groupHeaderAtThreeZooms } from "../../../storybook/harness/headerSizePlays.ts";
import { groupHeaderOnlyWhenSelected } from "../../../storybook/harness/restingHeaderPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The stickies of every color, three plain ones on the third row, with the menus drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Group",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Ctrl+G and Ctrl+Shift+G with the selection.
 */
export const WithTheKeys: Story<BoardStoryArgs> = {
  name: "With the keys",
  play: groupWithTheKeys,
};

/**
 * Group and Ungroup in the selection's right-click menu.
 */
export const FromTheMenu: Story<BoardStoryArgs> = {
  name: "From the menu",
  play: groupFromTheMenu,
};

/**
 * A double click into the group, a member dragged and edited alone, Escape out and Enter in at the first member.
 */
export const IntoTheGroup: Story<BoardStoryArgs> = {
  name: "Into the group",
  play: enterAGroup,
};

/**
 * Ctrl and a click picks one block inside the group without ungrouping it.
 */
export const CtrlClick: Story<BoardStoryArgs> = {
  name: "Ctrl and a click picks a member",
  play: ctrlClickPicksAMember,
};

/**
 * A group draws no header at rest; selected, its header reads "Group", and goes with the
 * selection (ADR-0455).
 */
export const HeaderWhenSelected: Story<BoardStoryArgs> = {
  name: "Header only when selected",
  play: groupHeaderOnlyWhenSelected,
};

/**
 * Hovering a member of a group draws the group's box dashed; the empty board takes it away (G3).
 */
export const DashedOnHover: Story<BoardStoryArgs> = {
  name: "Dashed box on hover",
  play: groupBoxDashedOnHover,
};

/**
 * The group's right-click menu opens with Ungroup, Select members and Enter group, and Enter group
 * enters at the first member (#1822).
 */
export const MenuRows: Story<BoardStoryArgs> = {
  name: "Menu rows",
  play: groupMenuHasItsRows,
};

/**
 * A selected group: one line round its members with its four corner handles (#1822).
 */
export const Selected: Story<BoardStoryArgs> = {
  name: "Selected",
  play: groupSelectedShowsItsBox,
};

/**
 * Inside the group, its box stays dashed until Escape steps out (#189, #1822).
 */
export const Entered: Story<BoardStoryArgs> = {
  name: "Entered",
  play: groupEnteredShowsADashedBox,
};

/**
 * A group locked in place: a muted line, no handles and the padlock badge (#1822).
 */
export const Locked: Story<BoardStoryArgs> = {
  name: "Locked",
  play: groupLockedLooksLocked,
};

/**
 * A group held by a person, then by an agent: each outlined in its own color with its name
 * (#1822).
 */
export const Held: Story<BoardStoryArgs> = {
  name: "Held by a person and an agent",
  play: groupHeldByAPersonAndAnAgent,
};

/**
 * Hovering a member fades the group's dashed box in over `duration-fast` and never dims it while
 * the pointer stays (#1822).
 */
export const HoverFades: Story<BoardStoryArgs> = {
  name: "Hover fades in",
  play: groupHoverFadesIn,
};

/**
 * Under reduced motion the dashed box is drawn at once (#1822).
 */
export const HoverReducedMotion: Story<BoardStoryArgs> = {
  name: "Hover under reduced motion",
  play: groupHoverIsInstantUnderReducedMotion,
};

/**
 * The group's header, shown while it is selected, at 25%, 100% and 400%: 32 pixels high, 14 pixel
 * type, 8 above the group.
 */
export const HeaderAtThreeZooms: Story<BoardStoryArgs> = {
  name: "Header at 25%, 100% and 400%",
  play: groupHeaderAtThreeZooms,
};

/**
 * A group's bar is its members' bar: the color chosen on it styles the three members in one
 * command and one undo step (#1822).
 */
export const BarRestylesMembers: Story<BoardStoryArgs> = {
  name: "The bar restyles the members",
  play: groupBarRestylesItsMembers,
};

/**
 * A press on a member, button still down, has selected the whole group (#1822).
 */
export const Pressed: Story<BoardStoryArgs> = {
  name: "Pressed",
  play: groupPressedSelectsTheWholeGroup,
};

/**
 * From the keyboard, Enter steps into a selected group and Escape steps out (#1822).
 */
export const Focus: Story<BoardStoryArgs> = {
  name: "Focus: Enter in, Escape out",
  args: { chrome: true },
  play: groupEntersAndLeavesByKeyboard,
};
