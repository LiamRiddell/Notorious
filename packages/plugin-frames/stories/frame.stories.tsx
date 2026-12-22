/**
 * @module
 * The frame's stories: its card drawn by its view (the kit's Frame), its name drawn above it by
 * the board at one size on screen from 5% to 400% (none when the frame is too narrow, and a drag
 * on it moves the frame), selected with its instance mounted, and its name edited in its band at
 * 30%, 100% and 400%, at 400% with the frame's corner off screen so the name is pinned to the
 * frame's visible edge (#1116), a new frame drawn at the dragged size from the rail's frame tool, and an
 * A4 frame placed from the Frame flyout's presets (#86). See note.stories.tsx for the stories
 * every kind has.
 */
import { headerSizeAtThreeZooms } from "../../../storybook/harness/headerSizePlays.ts";
import { nameSizeAtFiveZooms } from "../../../storybook/harness/nameSizePlays.ts";
import {
  buttonFollowsThePointer,
  pillFollowsThePointer,
  pillTakesTheFocusRing,
  pinSlidesOrJumps,
} from "../../../storybook/harness/headerStatePlays.ts";
import { moveASubFlow } from "../../../storybook/harness/subFlowPlays.ts";
import {
  cardDrawnByItsView,
  selectingAFrameMountsItsKind,
} from "../../../storybook/harness/blockPlays.ts";
import { renameFrameInBand } from "../../../storybook/harness/editingPlays.ts";
import {
  cutNameShowsTooltip,
  dragFrameByName,
  frameNameIsScreenSized,
  narrowFrameShowsNoName,
  pinnedNameIsOnScreen,
  renameAtZoom,
  renameWithCornerOffScreen,
  renameWithF2,
} from "../../../storybook/harness/frameNamePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  drawAFrame,
  drawASquareFrame,
  placeAnA4Frame,
  placeASlideFrame,
} from "../../../storybook/harness/drawPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The frame's stories: its one block, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Frame",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "frame", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The frame's card: the kit's Frame with its name.
 */
export const Card: Story<BoardStoryArgs> = {
  name: "Card",
  play: () => cardDrawnByItsView("kind-frame", ["Week one"]),
};

/**
 * The frame selected: its instance mounts and its Rename, Zoom to frame, Export frame as image and
 * Copy link to frame rows head the menu (#1893).
 */
export const Selected: Story<BoardStoryArgs> = {
  name: "Selected",
  play: () =>
    selectingAFrameMountsItsKind("kind-frame", [
      "Rename",
      "Zoom to frame",
      "Export frame as image",
      "Copy link to frame",
    ]),
};

/**
 * The frame's name edited in its band: a new name and Enter rename it.
 */
export const Editing: Story<BoardStoryArgs> = {
  name: "Editing",
  play: () => renameFrameInBand("kind-frame", "Week two"),
};

/**
 * At 5% the 420 unit frame is 21 pixels wide, too narrow to show its name.
 */
export const NameAtFivePercent: Story<BoardStoryArgs> = {
  name: "Name at 5%",
  args: { zoom: 0.05 },
  play: () => narrowFrameShowsNoName("kind-frame"),
};

/**
 * At 10% the name is 24 pixels high, and a drag on it moves the frame.
 */
export const NameAtTenPercent: Story<BoardStoryArgs> = {
  name: "Name at 10%, dragged by it",
  args: { zoom: 0.1 },
  play: async () => {
    await frameNameIsScreenSized("kind-frame", "Week one");
    await dragFrameByName("kind-frame");
  },
};

/**
 * At 30%, where the scene draws the frame, the name is still 24 pixels high.
 */
export const NameAtThirtyPercent: Story<BoardStoryArgs> = {
  name: "Name at 30%",
  args: { zoom: 0.3 },
  play: () => frameNameIsScreenSized("kind-frame", "Week one"),
};

/**
 * At 100%, where the kit draws the frame, the board draws its name.
 */
export const NameAtHundredPercent: Story<BoardStoryArgs> = {
  name: "Name at 100%",
  args: { zoom: 1 },
  play: () => frameNameIsScreenSized("kind-frame", "Week one"),
};

/**
 * At 400% the frame's corner is off screen, so its name is pinned to the frame's visible edge:
 * still 24 pixels high, not four times as high, and whole on the canvas (#1116).
 */
export const NameAtFourHundredPercent: Story<BoardStoryArgs> = {
  name: "Name at 400%",
  args: { zoom: 4 },
  play: () => pinnedNameIsOnScreen("kind-frame", "Week one"),
};

/**
 * Renaming at 30%: the editor is the name's size on screen, and the view stays.
 */
export const RenamingAtThirtyPercent: Story<BoardStoryArgs> = {
  name: "Renaming at 30%",
  args: { zoom: 0.3 },
  play: () => renameAtZoom("kind-frame", "Sprint 1"),
};

/**
 * Renaming at 400%: the editor is still 24 pixels high.
 */
export const RenamingAtFourHundredPercent: Story<BoardStoryArgs> = {
  name: "Renaming at 400%",
  args: { zoom: 4 },
  play: () => renameAtZoom("kind-frame", "Sprint 1"),
};

/**
 * Renaming at 400% with the frame's corner off screen: the field slides onto the visible part of
 * the frame, whole on the canvas with its caret in view, and Escape keeps what was typed (#1116).
 */
export const RenamingWithCornerOffScreen: Story<BoardStoryArgs> = {
  name: "Renaming with the corner off screen",
  args: { zoom: 4 },
  play: () => renameWithCornerOffScreen("kind-frame", "Sprint 1"),
};

/**
 * The frame tool picked on the rail draws a frame at the size dragged, 200 by 100 pixels (#58).
 */
export const DrawAFrame: Story<BoardStoryArgs> = {
  name: "Draw a frame",
  args: { rail: true },
  play: drawAFrame,
};

/**
 * With Shift held, the frame drawn is a square of the longer side.
 */
export const DrawASquareFrame: Story<BoardStoryArgs> = {
  name: "Draw a square frame",
  args: { rail: true },
  play: drawASquareFrame,
};

/**
 * The Frame flyout's presets as tiles: A4 picked, a click places a 794 by 1123 frame with its
 * top left corner at the pointer and the preset stored (#86).
 */
export const PresetFlyout: Story<BoardStoryArgs> = {
  name: "Preset flyout",
  args: { rail: true, zoom: 0.25 },
  play: placeAnA4Frame,
};

/**
 * The Frame flyout's last tile, Slide: a click places a 1920 by 1080 frame with the 16:9 preset
 * stored, which joins the presentation order as every frame does (#1893).
 */
export const SlideFlyout: Story<BoardStoryArgs> = {
  name: "Slide preset",
  args: { rail: true, zoom: 0.25 },
  play: placeASlideFrame,
};

/**
 * F2 with the frame selected opens its name, as Enter does (#115).
 */
export const RenameWithF2: Story<BoardStoryArgs> = {
  name: "Rename with F2",
  play: () => renameWithF2("kind-frame", "Sprint 1"),
};

/**
 * A name cut short with an ellipsis shows its whole text as a tooltip over it (#115).
 */
export const CutNameTooltip: Story<BoardStoryArgs> = {
  name: "Cut name tooltip",
  play: () => cutNameShowsTooltip("kind-frame"),
};

/**
 * A sub flow: Checkout dragged by its name band carries Cart, Pay and the frame inside it with
 * its card, and the lines between them; Browse outside stays (#545).
 */
export const SubFlow: Story<BoardStoryArgs> = {
  name: "Sub flow",
  // Two captures of one build differed: its last picture depends on how fast the machine draws.
  tags: ["unsteady-picture"],
  args: { fixture: "sub-flow", zoom: 0.5 },
  play: moveASubFlow,
};

/**
 * The frame's header button under the pointer and pressed.
 */
export const HeaderButtonFollowsThePointer: Story<BoardStoryArgs> = {
  name: "A header button follows the pointer",
  play: () => buttonFollowsThePointer("kind-frame"),
};

/**
 * The keyboard on the board's stop rings the selected frame's name.
 */
export const NameFocusRing: Story<BoardStoryArgs> = {
  name: "Focus on the name",
  args: { chrome: true, contextUi: true },
  play: () => pillTakesTheFocusRing("kind-frame"),
};

/**
 * A frame's name that pins to the visible edge slides there over duration-fast.
 */
export const NamePinSlides: Story<BoardStoryArgs> = {
  name: "The pinned name slides",
  play: () => pinSlidesOrJumps("kind-frame", false),
};

/**
 * Under reduced motion the same pin jumps.
 */
export const NamePinJumps: Story<BoardStoryArgs> = {
  name: "The pinned name jumps under reduced motion",
  play: () => pinSlidesOrJumps("kind-frame", true),
};

/**
 * The frame's header at 25%, 100% and 400%: 32 pixels high, 14 pixel type, 8 above the frame.
 */
export const HeaderAtThreeZooms: Story<BoardStoryArgs> = {
  name: "Header at 25%, 100% and 400%",
  play: () => headerSizeAtThreeZooms("kind-frame"),
};

/**
 * The frame's name pill follows the pointer: rest, the frame hovered, the name hovered and pressed,
 * the release selecting it, and a press on the selected frame's name (design specification 3.3).
 */
export const NameFollowsThePointer: Story<BoardStoryArgs> = {
  name: "Hover and pressed on the name",
  args: { chrome: true, contextUi: true },
  play: () => pillFollowsThePointer("kind-frame", false),
};

/**
 * The frame's name at 25%, 34%, 36%, 100% and 400%: the same height and type size wherever it is
 * drawn, the same width at 100% and 400%, and drawn on both sides of the 35% swap or neither.
 */
export const NameHeldAtFiveZooms: Story<BoardStoryArgs> = {
  name: "Name held at 25%, 34%, 36%, 100% and 400%",
  play: () => nameSizeAtFiveZooms("kind-frame"),
};
