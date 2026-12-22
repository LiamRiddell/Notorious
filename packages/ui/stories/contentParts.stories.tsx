/**
 * @module
 * The kit's content loading parts (ADR-0434) in light and dark: each skeleton shape, a swap waiting
 * and done, each read state's placeholder, and two played swaps. The played swap checks that the
 * content fades in over `duration-swap` in the skeleton's box and the skeleton then leaves; the
 * reduced one checks that the skeleton leaves in the frame the content arrives. The Unreleased
 * placeholder is checked to offer no Open Labs. The accessibility check runs on each as on every
 * story.
 */
import { type ReactNode, useEffect, useState } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { ContentSwap, KitProvider, Panel, Skeleton, STORIES } from "../react.ts";
import { DURATION, MotionPolicy } from "../motion.ts";
import { nextFrame, waitFor } from "./kitPlay.ts";

/**
 * A story's arguments: the state to draw, by its name in `STORIES` or in `PLAYED`.
 */
interface ContentArgs {
  readonly state: string;
}

/**
 * A swap whose content arrives a frame after it is drawn, under `motion`.
 */
function ArrivingSwap(props: { readonly motion?: MotionPolicy }): ReactNode {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <ContentSwap
      ready={ready}
      width={320}
      height={200}
      skeleton={<Skeleton shape="lines" width={320} height={200} count={6} />}
      {...(props.motion === undefined ? {} : { motion: props.motion })}
    >
      <Panel label="Trip budget">Flights, hotel and food for four days</Panel>
    </ContentSwap>
  );
}

/**
 * A policy with Reduce motion on, for the reduced swap.
 */
function reducedPolicy(): MotionPolicy {
  const policy = new MotionPolicy({ query: null, root: null });
  policy.choose("on");
  return policy;
}

/**
 * The played states, by name.
 */
const PLAYED: Readonly<Record<string, () => ReactNode>> = {
  "Content swap, arriving": () => <ArrivingSwap />,
  "Content swap, arriving under reduced motion": () => <ArrivingSwap motion={reducedPolicy()} />,
};

/**
 * What the state named `state` draws, or undefined for a name neither list holds.
 */
function drawingOf(state: string): (() => ReactNode) | undefined {
  if (Object.hasOwn(PLAYED, state)) return PLAYED[state];
  return STORIES.find((story) => story.name === state)?.render;
}

/**
 * Draws a state inside the provider, in the app's root, under headings that name it.
 */
function ContentStory(props: ContentArgs): ReactNode {
  const draw = drawingOf(props.state);
  return (
    <KitProvider>
      <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 24 }}>
        <h1 className="sr-only">Content loading parts</h1>
        <h2 className="sr-only">{props.state}</h2>
        {draw === undefined ? <p>No state named {props.state}</p> : draw()}
      </div>
    </KitProvider>
  );
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<ContentArgs> = {
  title: "Kit/Content parts",
  render: (args) => <ContentStory {...args} />,
  args: { state: "Skeleton, rows" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story of one state whose play function checks it is drawn, then runs `act`.
 */
function state(
  name: string,
  act?: (root: HTMLElement) => void | Promise<void>,
): Story<ContentArgs> {
  return {
    name,
    args: { state: name },
    play: async (context: PlayContext<ContentArgs>) => {
      expectTrue(drawingOf(name) !== undefined, `there is a drawing of ${name}`);
      await act?.(context.canvasElement);
    },
  };
}

/**
 * The swap's box, as the page lays it out.
 */
function swapBox(root: HTMLElement): string {
  const swap = root.querySelector<HTMLElement>("[data-content-swap]");
  const box = swap?.getBoundingClientRect();
  return box === undefined ? "none" : `${box.width}x${box.height}`;
}

/**
 * Checks a skeleton draws bars in its box.
 */
function hasBars(root: HTMLElement): void {
  expectTrue(root.querySelectorAll("[data-skeleton] span").length > 0, "the skeleton has bars");
}

export const SkeletonRows = state("Skeleton, rows", hasBars);
export const SkeletonLines = state("Skeleton, lines", hasBars);
export const SkeletonCells = state("Skeleton, cells", hasBars);
export const SkeletonNodes = state("Skeleton, nodes", hasBars);
export const SwapWaiting = state("Content swap, waiting", (root) => {
  expectTrue(root.querySelector("[aria-busy='true']") !== null, "a waiting swap is busy");
});
export const SwapReady = state("Content swap, ready");
export const SwapArriving = state("Content swap, arriving", async (root) => {
  const before = swapBox(root);
  await waitFor(() => root.querySelector("[data-swap-content]") !== null, "the content arrives");
  expectTrue(swapBox(root) === before, "the box does not change as the content arrives");
  expectTrue(root.querySelector("[data-swap-skeleton]") !== null, "the skeleton fades out");
  await new Promise((done) => setTimeout(done, DURATION["duration-swap"] * 2));
  expectTrue(root.querySelector("[data-swap-skeleton]") === null, "the skeleton leaves");
  expectTrue(swapBox(root) === before, "nothing moved");
});
export const SwapArrivingReduced = state(
  "Content swap, arriving under reduced motion",
  async (root) => {
    await waitFor(() => root.querySelector("[data-swap-content]") !== null, "the content arrives");
    expectTrue(
      root.querySelector("[data-swap-skeleton]") === null,
      "the skeleton leaves in the frame the content arrives",
    );
    await nextFrame();
  },
);
export const PlaceholderArriving = state("Placeholder, arriving");
export const PlaceholderTrashed = state("Placeholder, trashed");
export const PlaceholderUnreadable = state("Placeholder, unreadable");
export const PlaceholderPluginOff = state("Placeholder, pluginOff", (root) => {
  expectTrue((root.textContent ?? "").includes("Open Labs"), "Plugin off offers Open Labs");
});
export const PlaceholderUnreleased = state("Placeholder, unreleased", (root) => {
  expectTrue(!(root.textContent ?? "").includes("Open Labs"), "Unreleased offers no Open Labs");
});
export const PlaceholderNewer = state("Placeholder, newer", (root) => {
  expectTrue((root.textContent ?? "").includes("Made in a newer version"), "Newer's words");
});
