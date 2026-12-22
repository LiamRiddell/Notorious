/**
 * @module
 * The kit's icon buttons in the unavailable state (#3228, ADR-0578): an icon button that cannot be
 * used now stays focusable, draws dimmed at `opacity-disabled` as a whole (an icon has no label to
 * dim apart from its glyph), takes no hover fill and ignores its press, drawn beside an enabled one
 * in the three icon sizes and the ghost and outline variants, in light and dark. Story files import
 * only their own package and the harness (ADR-0020).
 */
import type { ReactNode } from "react";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Nui } from "../kit.ts";
import { mark, marked, waitFor } from "./kitPlay.ts";

const SIZES = ["icon-sm", "icon", "icon-lg"] as const;
const VARIANTS = ["ghost", "outline"] as const;

/**
 * Draws, for each variant, an enabled icon button and an unavailable one in each icon size.
 */
function UnavailableIcons(): ReactNode {
  return (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Unavailable icon buttons</h1>
      {VARIANTS.map((variant) => (
        <div key={variant} style={{ display: "flex", gap: 12, marginBottom: 16 }}>
          {SIZES.map((size) => (
            <Nui.Button
              key={`on-${size}`}
              variant={variant}
              size={size}
              icon="undo-2"
              label="Undo"
              onClick={() => mark("undo ran")}
            />
          ))}
          {SIZES.map((size) => (
            <Nui.Button
              key={`off-${size}`}
              variant={variant}
              size={size}
              icon="redo-2"
              label="Redo, nothing to redo"
              unavailable
              onClick={() => mark("redo ran")}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

const meta: StoryMeta<Record<string, never>> = {
  title: "Kit/Unavailable icon button",
  render: () => <UnavailableIcons />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every unavailable icon button of the story.
 */
function unavailableButtons(root: HTMLElement): HTMLElement[] {
  const found = [...root.querySelectorAll<HTMLElement>(".nui-button[data-unavailable='true']")];
  expectTrue(found.length === SIZES.length * VARIANTS.length, "six unavailable icon buttons");
  return found;
}

/**
 * The number the page's `opacity-disabled` token is.
 */
function disabledOpacity(root: HTMLElement): number {
  return Number(
    getComputedStyle(root.ownerDocument.documentElement).getPropertyValue("--opacity-disabled"),
  );
}

/**
 * Each says it cannot be used, keeps the keyboard, is dimmed as a whole to the token (its glyph
 * once, not twice) beside enabled ones that are not, and ignores its press.
 */
async function checkRest(root: HTMLElement): Promise<void> {
  const want = disabledOpacity(root);
  expectTrue(want > 0 && want < 1, "the disabled opacity token resolves");
  for (const button of unavailableButtons(root)) {
    expectTrue(button.getAttribute("aria-disabled") === "true", "it says aria-disabled");
    expectTrue(!button.hasAttribute("disabled"), "it is not natively disabled");
    expectTrue(button.tabIndex >= 0, "it keeps its place in the keyboard order");
    expectTrue(getComputedStyle(button).cursor === "default", "it shows no pointer hand");
    await waitFor(
      () => Math.abs(Number(getComputedStyle(button).opacity) - want) < 0.01,
      "the button is dimmed to the disabled opacity",
    );
    const glyph = expectDefined(button.firstElementChild ?? undefined, "its glyph");
    expectTrue(Number(getComputedStyle(glyph).opacity) === 1, "its glyph is not dimmed again");
    button.click();
  }
  expectTrue(!marked(root.ownerDocument, "redo ran"), "no press ran");
  const live = root.querySelectorAll<HTMLElement>(".nui-button:not([aria-disabled])");
  for (const button of live) {
    expectTrue(Number(getComputedStyle(button).opacity) === 1, "an enabled icon button is not");
  }
}

/**
 * Under the pointer none takes a hover fill or a press scale.
 */
async function checkHover(root: HTMLElement): Promise<void> {
  for (const button of unavailableButtons(root)) {
    const rest = getComputedStyle(button).backgroundColor;
    button.setAttribute("data-hovered", "true");
    try {
      await waitFor(
        () => getComputedStyle(button).backgroundColor === rest,
        "it keeps its rest fill under the pointer",
      );
      expectTrue(getComputedStyle(button).scale === "none", "it does not scale");
    } finally {
      button.removeAttribute("data-hovered");
    }
  }
}

export const Rest: Story<Record<string, never>> = {
  name: "Unavailable icon buttons, rest",
  play: (context: PlayContext<Record<string, never>>) => checkRest(context.canvasElement),
};

export const Hover: Story<Record<string, never>> = {
  name: "Unavailable icon buttons, hover",
  play: (context: PlayContext<Record<string, never>>) => checkHover(context.canvasElement),
};
