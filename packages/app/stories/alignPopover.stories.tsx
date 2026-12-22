/**
 * @module
 * Align's popover (#1737, design specification 4.21), run in both themes: at rest, two rows of four
 * glyph tiles over a rule and the labeled rows; a tile hovered, pressed and focused from the
 * keyboard; distribute dimmed with its reason for two blocks; and with less motion asked for,
 * drawn the same with no animation started.
 */
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { expectDisabled } from "../../../storybook/harness/pressedChecks.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { choiceRows } from "../src/blocks/selectionToolbar.ts";
import { ALIGN_SECTION } from "../src/blocks/shared/sections.ts";
import { TileChoices } from "../src/tileChoices.tsx";

/**
 * The story's argument: how many blocks are selected.
 */
interface AlignPopoverArgs {
  readonly blocks: number;
}

/**
 * A block at rest.
 */
function block(id: string): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
  };
}

/**
 * Align's popover for `blocks` selected blocks, on the board's ground.
 */
function AlignPopover(props: AlignPopoverArgs) {
  const control = ALIGN_SECTION.controls[0];
  const choices = control !== undefined && "choices" in control.action
    ? control.action.choices
    : [];
  const blocks = Array.from({ length: props.blocks }, (_, index) => block(`b${index}`));
  return (
    <div style={{ padding: "var(--space-6)", background: "var(--background)" }}>
      <TileChoices
        label="Align"
        rows={choiceRows(choices, { blocks }, undefined)}
        autoFocus={false}
        onChoose={() => {}}
        onClose={() => {}}
      />
    </div>
  );
}

/**
 * Three blocks selected.
 */
const meta: StoryMeta<AlignPopoverArgs> = {
  title: "Toolbar/Align popover",
  render: (args) => <AlignPopover {...args} />,
  args: { blocks: 3 },
};

export default meta;

/**
 * Waits one frame, for the popover to be drawn.
 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * The tile for `id`.
 */
function tile(id: string): HTMLElement {
  return expectDefined(
    document.querySelector<HTMLElement>(`[data-choice="${id}"]`) ?? undefined,
    `the ${id} tile`,
  );
}

/**
 * At rest: eight tiles, a rule, five rows.
 */
export const Rest: Story<AlignPopoverArgs> = {
  name: "Rest",
  play: async () => {
    await nextFrame();
    const root = expectDefined(
      document.querySelector<HTMLElement>("[data-choice-tiles]") ?? undefined,
      "the popover",
    );
    expectEqual(root.querySelectorAll("[data-choice]").length, 13, "eight tiles and five rows");
    expectEqual(root.querySelectorAll('[role="separator"]').length, 1, "one rule");
  },
};

/**
 * Align center hovered: the kit's hover fill, which it draws for an open cell too.
 */
export const Hover: Story<AlignPopoverArgs> = {
  name: "Hover",
  play: async () => {
    await nextFrame();
    tile("align.center").setAttribute("data-open", "true");
  },
};

/**
 * Align top held down, as a held Enter or Space marks it.
 */
export const Pressed: Story<AlignPopoverArgs> = {
  name: "Pressed",
  play: async () => {
    await nextFrame();
    tile("align.top").setAttribute("data-key-press", "true");
  },
};

/**
 * Distribute down focused from the keyboard: its focus ring drawn.
 */
export const Focus: Story<AlignPopoverArgs> = {
  name: "Focus",
  play: async () => {
    const first = tile("align.left");
    first.focus();
    for (const key of ["ArrowDown", "ArrowRight", "ArrowRight", "ArrowRight"]) {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    expectTrue(document.activeElement === tile("distribute.vertical"), "the keyboard on it");
  },
};

/**
 * Two blocks: both distributes dimmed, each saying it needs three.
 */
export const Disabled: Story<AlignPopoverArgs> = {
  name: "Disabled",
  args: { blocks: 2 },
  play: async () => {
    await nextFrame();
    for (const id of ["distribute.horizontal", "distribute.vertical"]) {
      const cell = tile(id);
      expectEqual(cell.getAttribute("aria-disabled"), "true", `${id} dimmed`);
      expectDisabled(cell, cell.getAttribute("aria-description") ?? "", id);
    }
  },
};

/**
 * Less motion asked for: drawn the same, with no animation started.
 */
export const ReducedMotion: Story<AlignPopoverArgs> = {
  name: "Reduced motion",
  play: async () => {
    await withReducedMotion(async () => {
      tile("align.right").setAttribute("data-key-press", "true");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const root = expectDefined(
        document.querySelector<HTMLElement>("[data-choice-tiles]") ?? undefined,
        "the popover",
      );
      expectEqual(root.getAnimations({ subtree: true }).length, 0, "no animation");
    });
  },
};
