/**
 * @module
 * The empty state's cascade (design specification §4.12, #1718), run in both themes like every
 * story: the kit EmptyState as the Activity panel draws it with nothing to show, and as a panel
 * with one action draws it. Its icon, title, description and action rise in one
 * `duration-stagger` apart; under reduced motion they appear together with no animation. Story
 * files import the harness and the part they show.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import { ActivityBody } from "../src/boardPanel.tsx";
import { rowButtons } from "../src/buttonRow.tsx";

/**
 * What a story is given: which empty state it draws.
 */
interface EmptyArgs {
  readonly kind: "activity" | "action";
}

/**
 * The Activity panel's feed with nothing in it.
 */
const NO_ACTIVITY = {
  standing: "ready",
  entries: [],
  threads: [],
  problem: null,
  earlier: "none",
} as const;

/**
 * The empty state a story draws.
 */
function EmptyStory(props: EmptyArgs): ReactNode {
  return (
    <div className="nui-app nui-root flex flex-col bg-card p-4" style={{ width: 360, height: 320 }}>
      {props.kind === "activity"
        ? <ActivityBody state={NO_ACTIVITY} feed={null} controller={null} />
        : (
          <Nui.EmptyState
            icon="frame"
            title="No frames yet"
            description="Frames group blocks and become slides."
            actions={rowButtons(["Add a frame"], { onAction: () => {} })}
          />
        )}
    </div>
  );
}

const meta: StoryMeta<EmptyArgs> = {
  title: "App/Empty states",
  render: (args) => <EmptyStory {...args} />,
  args: { kind: "action" },
};

export default meta;

/**
 * The parts of the drawn empty state, in their cascade's order, with each one's delay.
 */
function cascade(root: HTMLElement): readonly { readonly part: string; readonly delay: number }[] {
  const state = expectDefined(
    root.querySelector<HTMLElement>(".nui-empty-state") ?? undefined,
    "the empty state",
  );
  const parts = [
    ".nui-empty-state__icon",
    ".nui-empty-state__title",
    ".nui-empty-state__description",
    ".nui-empty-state__action",
  ];
  return parts.flatMap((part) => {
    const element = state.querySelector<HTMLElement>(part);
    if (element === null) return [];
    const delay = Number.parseFloat(getComputedStyle(element).animationDelay) || 0;
    return [{ part, delay }];
  });
}

/**
 * A panel's empty state with one action: four parts, each a stagger after the one before.
 */
export const WithOneAction: Story<EmptyArgs> = {
  name: "An empty state with one action cascades in",
  play: (context) => {
    const parts = cascade(context.canvasElement);
    expectEqual(parts.length, 4, "icon, title, description and action");
    for (const [index, part] of parts.entries()) {
      const before = parts[index - 1];
      if (before !== undefined) expectTrue(part.delay > before.delay, `${part.part} after`);
    }
    expectEqual(context.canvasElement.querySelectorAll("button").length, 1, "one action");
    return Promise.resolve();
  },
};

/**
 * The Activity panel with nothing to show: the kit EmptyState, with no action.
 */
export const Activity: Story<EmptyArgs> = {
  name: "Activity with nothing to show",
  args: { kind: "activity" },
  play: (context) => {
    expectTrue(cascade(context.canvasElement).length >= 2, "icon and title cascade");
    expectEqual(context.canvasElement.querySelectorAll("button").length, 0, "no action");
    return Promise.resolve();
  },
};

/**
 * Less motion asked for: the parts appear together, with no animation.
 */
export const ReducedMotion: Story<EmptyArgs> = {
  name: "Reduced motion",
  play: async (context) => {
    await withReducedMotion(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const state = expectDefined(
        context.canvasElement.querySelector<HTMLElement>(".nui-empty-state") ?? undefined,
        "the empty state",
      );
      expectEqual(state.getAnimations({ subtree: true }).length, 0, "no animation");
    });
  },
};
