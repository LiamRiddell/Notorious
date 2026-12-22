/**
 * @module
 * Mixed-direction text in a sticky, a text block and a shape (ADR-0311, #1057): each paragraph
 * reads in its own direction, found from its first strong character, whatever the page's
 * direction is, so a Hebrew paragraph starts at the right and an English one at the left in the
 * same card. Drawn in light and dark like every story, and in the mirrored pseudo-language to show
 * the cards do not turn with the page.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { StickyCard } from "../../../storybook/harness/stickyParts.ts";
import { TextCard } from "../src/blocks/text/card.tsx";
import "../../../storybook/harness/pluginComposition.ts";
import { viewOf } from "../src/blocks/registry.ts";

const MIXED = "Shopping list\nרשימת קניות\n‮override stays inside\nمرحبا hello 123";

function block(kind: string, fields: Partial<SceneBlock>): SceneBlock {
  return {
    id: `${kind}-1`,
    kind,
    x: 0,
    y: 0,
    w: 240,
    h: 200,
    title: "",
    text: MIXED,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

function Cards() {
  return (
    <div style={{ display: "flex", gap: 24, padding: 24, flexWrap: "wrap" }}>
      <div data-card="sticky">
        <StickyCard block={block("sticky", {})} results={[]} />
      </div>
      <div data-card="text">
        <TextCard block={block("text", { w: 240, h: 120 })} results={[]} />
      </div>
      <div data-card="shape" style={{ width: 240, height: 200 }}>
        <ShapeCard block={block("shape", {})} results={[]} />
      </div>
    </div>
  );
}

/**
 * The shape's card, the shapes plugin's, as the composed page draws it.
 */
const ShapeCard = viewOf("shape")?.card.Body ?? TextCard;

const meta: StoryMeta<Record<string, never>> = {
  title: "Canvas/Text/MixedDirections",
  render: () => <Cards />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every card's text reads by paragraph, not by the page.
 */
function readsByParagraph(context: PlayContext<Record<string, never>>): Promise<void> {
  const root = context.canvasElement;
  for (const kind of ["sticky", "text", "shape"]) {
    const card = root.querySelector(`[data-card="${kind}"]`);
    expectTrue(card !== null, `the ${kind} card is drawn`);
    const bidi = Array.from(card?.querySelectorAll("*") ?? []).some((element) =>
      getComputedStyle(element).unicodeBidi === "plaintext"
    );
    expectTrue(bidi, `the ${kind} card's text uses the plaintext rule`);
  }
  expectEqual(root.querySelectorAll("script").length, 0, "no script is drawn from text");
  return Promise.resolve();
}

/**
 * A sticky, a text block and a shape holding English, Hebrew, an override and Arabic paragraphs.
 */
export const Mixed: Story<Record<string, never>> = {
  play: readsByParagraph,
};

/**
 * The same cards on a page written right to left: the cards keep their paragraphs' directions.
 */
export const MixedInMirroredPage: Story<Record<string, never>> = {
  globals: { language: "ar-XB" },
  play: readsByParagraph,
};
