/**
 * @module
 * The plain link card in each state its spec lists (link-card.md section 5), in both themes, with
 * Pressed, Focus and Reduced motion as interaction stories: no title, a very long title and
 * address, no room for a picture, the picture being read, the picture read, the Load preview and
 * Refresh preview asks, and previews off. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { LinkCardStatesStory } from "../../../storybook/harness/linkCardStatesStory.tsx";
import {
  asksAreButtons,
  buttonsShowFocus,
  buttonsTakeThePressedFill,
  hostileTitleAndPictureKeepTheBox,
  measureTheCard,
  pictureArrivesAtOnceWhenReduced,
  pictureArrivesWithoutShift,
  pictureLoadsInPlace,
  textStatesHold,
} from "../../../storybook/harness/linkCardStatePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The cards over a stand-in canvas.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Blocks/Link card states",
  render: () => <LinkCardStatesStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A page with no title is named by its site, a very long title and address stay in their clamps
 * and inside the card, a card stored at the old size has no picture, and a card with previews off
 * has no picture and no ask.
 */
export const TextStates: Story<Record<string, never>> = {
  name: "No title, long text, no room, previews off",
  play: textStatesHold,
};

/**
 * The picture being read is a skeleton in its final 4:3 size; the picture read fills it.
 */
export const PictureLoading: Story<Record<string, never>> = {
  name: "Picture loading",
  play: pictureLoadsInPlace,
};

/**
 * Load preview on a card nothing is kept for, Refresh preview on one with a preview: buttons
 * inside the card.
 */
export const Asks: Story<Record<string, never>> = {
  name: "Load preview and Refresh preview",
  play: asksAreButtons,
};

/**
 * A title of 10,000 characters and a picture 1 pixel by 20,000 change nothing about the card's box.
 */
export const Hostile: Story<Record<string, never>> = {
  name: "Huge title and a very tall picture",
  play: hostileTitleAndPictureKeepTheBox,
};

/**
 * The card with a picture measured at 100%, in CSS pixels, for the side by side with the reference
 * whiteboard's.
 */
export const Measured: Story<Record<string, never>> = {
  name: "Measured at 100%",
  play: measureTheCard,
};

/**
 * Pressed: the Open button and an ask take the pressed fill and scale.
 */
export const Pressed: Story<Record<string, never>> = {
  name: "Pressed",
  play: buttonsTakeThePressedFill,
};

/**
 * Focus: the keyboard on the Open button or an ask draws the ring.
 */
export const Focus: Story<Record<string, never>> = {
  name: "Focus",
  play: buttonsShowFocus,
};

/**
 * The picture lands in the place its skeleton held, fading in over `duration-swap`, and nothing
 * moves.
 */
export const PictureArrives: Story<Record<string, never>> = {
  name: "Picture arrives",
  play: pictureArrivesWithoutShift,
};

/**
 * Reduced motion: the picture takes its place in one frame.
 */
export const ReducedMotion: Story<Record<string, never>> = {
  name: "Reduced motion",
  play: pictureArrivesAtOnceWhenReduced,
};
