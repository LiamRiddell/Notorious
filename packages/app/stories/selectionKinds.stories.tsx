/**
 * @module
 * The selection and the hover on each kind (#1807, ADR-0418), in both themes, played by the block's
 * id (`selectionKindPlays.ts`): the line where the kind's rule puts it, following its corners, with
 * handles, and the hover with the same look (a sticky draws none, ADR-0442; a frame's is on its name); two kinds selected together share one box. The
 * locked state of each kind is in `Blocks/Kind states`.
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  kindDrawsItsSelectionAndHover,
  manyKindsShareOneBox,
} from "../../../storybook/harness/selectionKindPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Selection by kind",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story on `fixture` that plays the selection and the hover on block `id`.
 */
function on(
  fixture: BoardStoryArgs["fixture"],
  id: string,
  extra: Partial<BoardStoryArgs> = {},
  hovers = true,
): Story<BoardStoryArgs> {
  return { args: { fixture, ...extra }, play: () => kindDrawsItsSelectionAndHover(id, hovers) };
}

// A link card and a board link, each on the link board by the state it is made in.
const PAGE = { link: "page" } as const;
const BOARD = { link: "ok" } as const;

export const Note = on("per-kind", "kind-note", { zoom: 0 });
// A sticky has no hover outline (ADR-0442), so only its selection line is played.
export const Sticky = on("per-kind", "kind-sticky", { zoom: 0 }, false);
export const Frame = on("per-kind", "kind-frame", { zoom: 0 }, false);
export const Text = on("text", "text-auto");
export const Shape = on("shape-flow", "shape-plan");
export const Diagram = on("diagrams", "diagram-flow");
export const LinkCard = on("link", "link-page", PAGE);
export const BoardLink = on("link", "link-card", BOARD);
export const Image = on("pictures", "image-alt");
export const Drawing = on("drawings", "stroke-wave", {}, false);
export const MindMap = on("mind-map-root", "map-root");

/**
 * A note, a sticky and a frame selected together: one box round all three.
 */
export const Many: Story<BoardStoryArgs> = {
  name: "Three kinds share one box",
  play: () => manyKindsShareOneBox(["kind-note", "kind-sticky", "kind-frame"]),
};
