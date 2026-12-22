/**
 * @module
 * Every floating part open at once over the 10,000 block board, in light and dark (#1693,
 * ADR-0410): the rail, who else is here, the zoom card with the minimap, the find bar, a menu, a
 * toast and a banner, each in the one floating material, resting or raised. The material probe
 * pans and zooms under this story (#1694). Story files import only the harness (ADR-0020).
 */
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  FLOATING_PARTS,
  FloatingMaterialStory,
} from "../../../storybook/harness/materialStory.tsx";
import { waitForHarness } from "../../../storybook/harness/harnessState.ts";

/**
 * A story's arguments: none.
 */
type MaterialArgs = Record<string, never>;

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<MaterialArgs> = {
  title: "Board/Floating material",
  render: () => <FloatingMaterialStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The value a token or a probe painted in it resolves to here.
 */
function resolved(
  page: Document,
  property: "backgroundColor" | "boxShadow",
  value: string,
): string {
  const probe = page.createElement("span");
  probe.style.setProperty(
    property === "backgroundColor" ? "background-color" : "box-shadow",
    value,
  );
  page.body.append(probe);
  const read = getComputedStyle(probe)[property];
  probe.remove();
  return read;
}

/**
 * The pixel radius a radius token resolves to here.
 */
function resolvedRadius(page: Document, token: string): string {
  const probe = page.createElement("span");
  probe.style.setProperty("border-top-left-radius", `var(--${token})`);
  page.body.append(probe);
  const read = getComputedStyle(probe).borderTopLeftRadius;
  probe.remove();
  return read;
}

/**
 * Checks every floating part takes the one fill, backdrop and radius, and its elevation's shadow.
 */
async function everyPartInTheMaterial(context: PlayContext<MaterialArgs>): Promise<void> {
  const page = context.canvasElement.ownerDocument;
  await waitForHarness(globalThis);
  const fill = resolved(page, "backgroundColor", "var(--material-float-fill)");
  for (const [selector, elevation] of FLOATING_PARTS) {
    const part = page.querySelector(selector);
    expectTrue(part !== null, `the board shows ${selector}`);
    if (part === null) continue;
    const style = getComputedStyle(part);
    const shadow = elevation === "raised" ? "var(--shadow-float-raised)" : "var(--shadow-float)";
    expectTrue(style.backgroundColor === fill, `${selector} takes the material's fill`);
    expectTrue(style.backdropFilter.includes("saturate(4)"), `${selector} takes its backdrop`);
    // Every floating part takes radius-island, but a menu, whose rows nest in its corners, takes
    // radius-menu (ADR-0429).
    const radius = selector === ".nui-menu" ? "radius-menu" : "radius-island";
    expectTrue(
      style.borderTopLeftRadius === resolvedRadius(page, radius),
      `${selector} takes ${radius}`,
    );
    expectTrue(
      style.boxShadow === resolved(page, "boxShadow", shadow),
      `${selector} is ${elevation}`,
    );
  }
}

/**
 * Every floating part over the 10,000 block board, at rest.
 */
export const EveryPartOverTheBoard: Story<MaterialArgs> = {
  name: "Every floating part over 10,000 blocks",
  play: everyPartInTheMaterial,
};
