/**
 * @module
 * The placeholder a block of a kind whose plugin is off draws as (#1561, ADR-0357): a table, a
 * sticky and a block with a script-shaped kind, each at its stored size, naming the plugin by its
 * display name with Open Labs, and a later version's block (#1570), which says it was made in a
 * newer version of Notorious and offers nothing, and a stamp while the stamps are held back as
 * unreleased (ADR-0403), which says its feature is not released yet and offers nothing, and a
 * table of a plugin that runs below the vault's floor (ADR-0408 §2), which asks for the update and
 * offers Update. Each story runs in light and dark like every story
 * (storybook/scripts/interactionTests.ts). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import "../../../storybook/harness/pluginComposition.ts";
import { PlaceholderCard } from "../src/placeholderCard.tsx";
import { PAGE_PLUGINS } from "../src/pagePlugins.ts";

/**
 * What a story is given: the kind of the block and its size.
 */
interface PlaceholderArgs {
  readonly kind: string;
  readonly w: number;
  readonly h: number;
  /**
   * Whether the block is a later version's, handed over marked `foreign`.
   */
  readonly foreign?: boolean;
  /**
   * The plugins the core's snapshot names as held back until their own release (ADR-0403).
   */
  readonly unreleased?: readonly string[];
  /**
   * The plugins the core's snapshot names as below the open vault's floor (ADR-0408 §2).
   */
  readonly outdated?: readonly string[];
}

/**
 * The block a story draws.
 */
function blockOf(args: PlaceholderArgs): SceneBlock {
  const block: SceneBlock = {
    id: "b1",
    kind: args.kind,
    x: 0,
    y: 0,
    w: args.w,
    h: args.h,
    title: "Trip costs",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
  // The scene keeps a block as the core sent it, its `foreign` field with it.
  const marked = { ...block, foreign: true };
  return args.foreign === true ? marked : block;
}

const meta: StoryMeta<PlaceholderArgs> = {
  title: "Blocks/Placeholder",
  render: (args) => {
    // The page's host holds back what the snapshot names, before the card first reads it.
    PAGE_PLUGINS.replaceHeld(args.unreleased ?? []);
    PAGE_PLUGINS.replaceOutdated(args.outdated ?? []);
    return (
      <div className="nui-canvas relative p-6">
        <PlaceholderCard block={blockOf(args)} results={[]} />
      </div>
    );
  },
  args: { kind: "table", w: 480, h: 220 },
};

export default meta;

/**
 * The placeholder's text, once its words are in.
 */
async function textOf(context: PlayContext<PlaceholderArgs>): Promise<string> {
  const card = () =>
    context.canvasElement.querySelector("[data-placeholder-card],[data-placeholder-state]");
  for (let tries = 0; tries < 40 && card() === null; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return card()?.textContent ?? "";
}

/**
 * A table while tables are off.
 */
export const Table: Story<PlaceholderArgs> = {
  name: "A table while tables are off",
  play: async (context) => {
    const text = await textOf(context);
    expectTrue(text.includes("The Tables plugin is turned off"), "it names the plugin");
    expectTrue(text.includes("Open Labs"), "it offers Labs");
    const box = context.canvasElement.querySelector<HTMLElement>("[data-placeholder-card]");
    expectTrue(box?.parentElement?.style.width === "480px", "at the block's stored width");
  },
};

/**
 * A sticky while sticky notes are off, at a sticky's size.
 */
export const Sticky: Story<PlaceholderArgs> = {
  name: "A sticky while sticky notes are off",
  args: { kind: "sticky", w: 240, h: 240 },
  play: async (context) => {
    const text = await textOf(context);
    expectTrue(text.includes("The Sticky notes plugin is turned off"), "it names the plugin");
  },
};

/**
 * A kind named with script-shaped text is drawn as text and runs nothing.
 */
export const HostileKind: Story<PlaceholderArgs> = {
  name: "A script-shaped kind is drawn as text",
  args: { kind: "<img src=x onerror=alert(1)>", w: 320, h: 200 },
  play: async (context) => {
    const text = await textOf(context);
    expectTrue(text.includes("a plugin"), "a kind no plugin owns names no plugin");
    expectTrue(context.canvasElement.querySelector("img") === null, "no element was made of it");
  },
};

/**
 * A later version's block: made in a newer version of Notorious, whose kind this build does not
 * know, at its stored size, with no plugin to name and nothing to press.
 */
export const LaterVersion: Story<PlaceholderArgs> = {
  name: "A block made in a newer version",
  args: { kind: "note", w: 360, h: 200, foreign: true },
  play: async (context) => {
    const text = await textOf(context);
    expectTrue(text.includes("Made in a newer version of Notorious"), "it says where it is from");
    expectTrue(text.includes("Update Notorious"), "it says what to do");
    expectTrue(!text.includes("Open Labs"), "no plugin turns it on");
    expectTrue(context.canvasElement.querySelector("button") === null, "nothing to press");
  },
};

/**
 * A stamp while the stamps are held back until their own release (ADR-0403): it names the plugin
 * by its display name, says the feature is not released yet, and offers no Open Labs.
 */
export const Unreleased: Story<PlaceholderArgs> = {
  name: "A block of a feature not released yet",
  args: { kind: "stamp", w: 320, h: 160, unreleased: ["stamps"] },
  play: async (context) => {
    const text = await textOf(context);
    expectTrue(text.includes("Coming in a later release: Stamps"), "it names the feature");
    expectTrue(text.includes("not released yet"), "it says the feature is not released");
    expectTrue(!text.includes("Open Labs") && !text.includes("turned off"), "nothing turns it on");
    expectTrue(context.canvasElement.querySelector("button") === null, "nothing to press");
    const card = context.canvasElement.querySelector("[data-placeholder-unreleased]");
    expectTrue(card !== null, "drawn as the unreleased placeholder");
  },
};

/**
 * A Mermaid diagram while diagrams are held back for quality (ADR-0549, ADR-0403): the card the
 * block keeps, which names diagrams, says they are not released yet and offers nothing, so the
 * stored source is never changed or dropped.
 */
export const HeldDiagram: Story<PlaceholderArgs> = {
  name: "A diagram while diagrams are held back",
  args: { kind: "mermaid", w: 480, h: 220, unreleased: ["diagrams"] },
  play: async (context) => {
    const text = await textOf(context);
    expectTrue(
      text.includes("Coming in a later release: Mermaid diagrams"),
      "it names diagrams and says they are not released",
    );
    expectTrue(!text.includes("Open Labs") && !text.includes("turned off"), "nothing turns it on");
    expectTrue(context.canvasElement.querySelector("button") === null, "nothing to press");
    const card = context.canvasElement.querySelector("[data-placeholder-unreleased]");
    expectTrue(card !== null, "drawn as the unreleased placeholder");
  },
};

/**
 * A table whose plugin runs below the vault's floor (ADR-0408 §2): the kit's Update placeholder at
 * the block's stored size, "Update Notorious to work with Tables" and Update, which gets the update.
 */
export const BelowTheFloor: Story<PlaceholderArgs> = {
  name: "A table of a plugin below the vault's floor",
  args: { kind: "table", w: 480, h: 220, outdated: ["tables"] },
  play: async (context) => {
    const text = await textOf(context);
    expectTrue(text.includes("Update Notorious to work with Tables"), "it names the plugin");
    expectTrue(!text.includes("turned off"), "the plugin is on, only old");
    const button = context.canvasElement.querySelector("button");
    expectTrue(button?.textContent?.includes("Update") === true, "it offers Update");
    const state = context.canvasElement.querySelector("[data-placeholder-state]");
    expectTrue(state?.getAttribute("data-placeholder-state") === "updateRequired", "its state");
    expectTrue(state?.parentElement?.style.width === "480px", "at the block's stored width");
    // The notice fills the block's box and its description wraps whole (#3188): nothing is cut.
    const notice = context.canvasElement.querySelector(".nui-notice");
    const box = state?.getBoundingClientRect();
    const drawn = notice?.getBoundingClientRect();
    expectTrue(
      box !== undefined && drawn !== undefined && drawn.width >= box.width - 24,
      "the notice fills the box",
    );
    const body = context.canvasElement.querySelector(".nui-notice__body");
    expectTrue(
      body !== null && body.scrollWidth <= body.clientWidth &&
        body.scrollHeight <= body.clientHeight,
      "the description is not cut",
    );
  },
};
