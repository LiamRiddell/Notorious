/**
 * @module
 * The image's stories (#176, ADR-0117): pictures shown close up from `blob:` addresses with alt
 * text and a caption, one on its way and one that is no picture; the scene drawing the pictures at
 * 25%; tiles far out; a click selecting one with its four corner handles; and Ctrl+Shift+K adding
 * the pictures the Open dialog chose; the toolbar's Alt text and Replace, crop mode, and its border and corners (#180). Every story runs
 * in both themes
 * (storybook/scripts/interactionTests.ts).
 */
import { keyboardCropKeepsAndCancels } from "../../../storybook/harness/cropKeyPlays.ts";
import { headerSizeAtThreeZooms } from "../../../storybook/harness/headerSizePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  everyImageShown,
  imageCornersOnly,
  imageNotDecodedSaysSo,
  imageNotLoadedSaysSo,
  imagesFarOut,
  picturesInTheScene,
  shortcutAddsPictures,
} from "../../../storybook/harness/imagePlays.ts";
import {
  cropWithHandle,
  escapeLeavesCrop,
  originalPreset,
  ratioPreset,
  squarePreset,
} from "../../../storybook/harness/imageCropPlays.ts";
import {
  altTextChangedBySomeoneElse,
  altTextFromToolbar,
  altTextImageRemoved,
  replaceFromToolbar,
  sizeFromToolbar,
  toolbarTooltipSaysWhy,
} from "../../../storybook/harness/imageEditPlays.ts";
import { bordersAndCorners } from "../../../storybook/harness/imageEdgePlays.ts";
import {
  altChipWhileSelected,
  circlePreset,
  renameWithF2,
} from "../../../storybook/harness/imageKindPlays.ts";
import { headerOnlyWhenSelected } from "../../../storybook/harness/restingHeaderPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The images board at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Image",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "pictures", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every image close up: three pictures, one on its way and one that is no picture.
 */
export const Pictures: Story<BoardStoryArgs> = {
  name: "Pictures",
  play: everyImageShown,
};

/**
 * The images at 25%, where the scene draws the pictures itself.
 */
export const InTheScene: Story<BoardStoryArgs> = {
  name: "Drawn by the scene",
  args: { zoom: 0.25 },
  play: picturesInTheScene,
};

/**
 * The images at 10%, where the scene draws each as a tile.
 */
export const FarOut: Story<BoardStoryArgs> = {
  name: "Far out",
  args: { zoom: 0.1 },
  play: imagesFarOut,
};

/**
 * A click selects an image with its four corner handles.
 */
export const Selected: Story<BoardStoryArgs> = {
  name: "Selected",
  play: imageCornersOnly,
};

/**
 * Ctrl+Shift+K adds the pictures the Open dialog chose, side by side, in one change.
 */
export const AddFromComputer: Story<BoardStoryArgs> = {
  name: "Ctrl+Shift+K adds pictures",
  play: shortcutAddsPictures,
};

/**
 * Alt text from the toolbar: the field opens under it, and Enter keeps the text as one change.
 */
export const AltText: Story<BoardStoryArgs> = {
  name: "Alt text from the toolbar",
  args: { contextUi: true },
  play: altTextFromToolbar,
};

/**
 * The toolbar's tooltip is the page's one: its name and why the control asks for attention after
 * the delay, gone on leaving and on a press, never a native title.
 */
export const ToolbarTooltip: Story<BoardStoryArgs> = {
  name: "Toolbar tooltip",
  args: { contextUi: true },
  play: toolbarTooltipSaysWhy,
};

/**
 * Someone else changes the alt text while the field is open: theirs is shown under the person's,
 * with Use theirs and Keep mine (#1327).
 */
export const AltTextChanged: Story<BoardStoryArgs> = {
  name: "Alt text changed by someone else",
  args: { contextUi: true },
  play: altTextChangedBySomeoneElse,
};

/**
 * The image removed while its alt text is typed: the field closes and the text is offered back.
 */
export const AltTextImageRemoved: Story<BoardStoryArgs> = {
  name: "Alt text with the image removed",
  args: { contextUi: true },
  play: altTextImageRemoved,
};

/**
 * Replace from the toolbar: the chosen picture takes the image's place at its width.
 */
export const Replace: Story<BoardStoryArgs> = {
  name: "Replace from the toolbar",
  args: { contextUi: true },
  play: replaceFromToolbar,
};

/**
 * A double click crops: the right handle 100 pixels left and Enter, then Ctrl+Z.
 */
export const Crop: Story<BoardStoryArgs> = {
  name: "Crop with a handle",
  play: cropWithHandle,
};

/**
 * Crop from the toolbar, then Escape leaves the image as it was.
 */
export const CropEscape: Story<BoardStoryArgs> = {
  name: "Crop, then Escape",
  args: { contextUi: true },
  play: escapeLeavesCrop,
};

/**
 * Crop by keyboard alone: Enter opens it, arrows slide it, Ctrl with arrows resize it, Enter keeps
 * it as one change and Escape in a second crop leaves the image as it was (#1826).
 */
export const CropByKeys: Story<BoardStoryArgs> = {
  name: "Crop by keyboard",
  play: keyboardCropKeepsAndCancels,
};

/**
 * The 1:1 preset keeps the largest square in the middle.
 */
export const CropSquare: Story<BoardStoryArgs> = {
  name: "Crop to a square",
  play: squarePreset,
};

/**
 * The 16:9 preset keeps the largest wide crop in the middle of the picture (#1896).
 */
export const CropWide: Story<BoardStoryArgs> = {
  name: "Crop to 16:9",
  play: () => ratioPreset("16:9", 16 / 9),
};

/**
 * The 3:4 preset keeps the largest tall crop in the middle of the picture (#1896).
 */
export const CropTall: Story<BoardStoryArgs> = {
  name: "Crop to 3:4",
  play: () => ratioPreset("3:4", 3 / 4),
};

/**
 * The 4:3 preset on a square picture keeps the largest wide crop in the middle (#1896).
 */
export const CropFourThree: Story<BoardStoryArgs> = {
  name: "Crop to 4:3",
  play: () => ratioPreset("4:3", 4 / 3, "image-bare"),
};

/**
 * Original keeps the whole picture in its own proportions (#1896).
 */
export const CropOriginal: Story<BoardStoryArgs> = {
  name: "Crop to the original",
  play: originalPreset,
};

/**
 * Corners from the toolbar, then a border: the picture rounded and ringed (#180).
 */
export const BorderAndCorners: Story<BoardStoryArgs> = {
  name: "Border and corners",
  args: { contextUi: true },
  play: bordersAndCorners,
};

/**
 * A picture draws no header at rest; selected, its header shows its caption with More, and goes
 * with the selection (ADR-0455).
 */
export const HeaderWhenSelected: Story<BoardStoryArgs> = {
  name: "Header only when selected",
  play: () => headerOnlyWhenSelected("image-captioned", "June 2026"),
};

/**
 * F2 opens the image's name in the header's place: a name typed is kept as plain text, and one
 * Ctrl+Z takes it back (#1898, ADR-0450).
 */
export const RenameWithF2: Story<BoardStoryArgs> = {
  name: "Rename with F2",
  play: renameWithF2,
};

/**
 * The Alt chip: inside a selected image's bottom start corner while it has no alt text, gone once
 * it has some (#1898).
 */
export const AltChip: Story<BoardStoryArgs> = {
  name: "Alt chip while selected",
  play: altChipWhileSelected,
};

/**
 * The Circle crop preset: the part kept is drawn round, and Done keeps a square with its shape
 * (#1896).
 */
export const CropCircle: Story<BoardStoryArgs> = {
  name: "Crop to a circle",
  play: circlePreset,
};

/**
 * Size from the toolbar: Half of original size sets the image to half its picture's size, Original
 * size sets it back (#1896).
 */
export const Size: Story<BoardStoryArgs> = {
  name: "Size from the toolbar",
  args: { contextUi: true },
  play: sizeFromToolbar,
};

/**
 * The picture's header, shown while it is selected, at 25%, 100% and 400%: 32 pixels high, 14 pixel
 * type, 8 above the picture.
 */
export const HeaderAtThreeZooms: Story<BoardStoryArgs> = {
  name: "Header at 25%, 100% and 400%",
  play: () => headerSizeAtThreeZooms("image-captioned"),
};

/**
 * An image whose picture failed to load: not in the vault, so the card says it is on its way
 * (#3454).
 */
export const NotLoaded: Story<BoardStoryArgs> = {
  name: "An image that failed to load",
  args: { fixture: "picture-failures", zoom: 1, focus: "image-not-loaded" },
  play: imageNotLoadedSaysSo,
};

/**
 * An image whose file failed to decode: the bytes are no picture, so the card says it cannot be
 * shown (#3454).
 */
export const NotDecoded: Story<BoardStoryArgs> = {
  name: "An image that failed to decode",
  args: { fixture: "picture-failures", zoom: 1, focus: "image-not-decoded" },
  play: imageNotDecodedSaysSo,
};
