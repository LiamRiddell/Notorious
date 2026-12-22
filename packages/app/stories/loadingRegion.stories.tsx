/**
 * @module
 * A docked panel's list while its rows are read (§4.11.4, #1716), run in both themes like every
 * story: the frame at once, row skeletons at the list's row height after `duration-fast`, busy
 * for assistive technology and with no spinner, then the rows cross-faded in over them and one
 * polite announcement. Story files import the harness and the part they show.
 */
import { type ReactNode, useEffect, useState } from "react";
import { DURATION } from "@notorious/ui/motion";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import { LoadingRegion } from "../src/loadingRegion.tsx";

/**
 * What a story is given: the region's name, and when its rows arrive (null: never).
 */
interface RegionArgs {
  readonly region: string;
  readonly arriveAfter: number | null;
}

/**
 * The rows the region shows once they arrive.
 */
const ROWS = ["Moved Plan", "Edited Notes", "Added Ideas"];

/**
 * A region whose rows arrive `arriveAfter` milliseconds after it is drawn.
 */
function Arriving(props: RegionArgs): ReactNode {
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    if (props.arriveAfter === null) return;
    const timer = setTimeout(() => setBusy(false), props.arriveAfter);
    return () => clearTimeout(timer);
  }, [props.arriveAfter]);
  return (
    <LoadingRegion busy={busy} region={props.region} count={ROWS.length} rowHeight={40}>
      <ul className="flex flex-col">
        {ROWS.map((row) => <li key={row} className="flex h-10 items-center text-body">{row}</li>)}
      </ul>
    </LoadingRegion>
  );
}

const meta: StoryMeta<RegionArgs> = {
  title: "App/LoadingRegion",
  render: (args) => (
    <div className="nui-app nui-root flex flex-col bg-card p-4" style={{ width: 360, height: 320 }}>
      <Arriving {...args} />
    </div>
  ),
  args: { region: "Activity", arriveAfter: null },
};

export default meta;

/**
 * Waits `milliseconds`.
 */
function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * The region of a story.
 */
function region(root: HTMLElement): HTMLElement {
  return expectDefined(
    root.querySelector<HTMLElement>("[data-loading-region]") ?? undefined,
    "the region",
  );
}

/**
 * A read still out: busy, row skeletons that fit, no spinner.
 */
export const Waiting: Story<RegionArgs> = {
  name: "Row skeletons while the rows are read",
  play: async (context) => {
    await wait(DURATION["duration-fast"] + 50);
    const shown = region(context.canvasElement);
    expectEqual(shown.getAttribute("aria-busy"), "true", "busy");
    const bars = shown.querySelectorAll("[data-skeleton='rows'] span");
    expectTrue(bars.length > 0, "skeleton rows drawn");
    expectTrue(context.canvasElement.querySelector("[role='progressbar']") === null, "no spinner");
  },
};

/**
 * Rows that arrive after the skeleton: they fade in over it, and the region says so once.
 */
export const Arrived: Story<RegionArgs> = {
  name: "The rows cross-fade in over the skeleton",
  args: { arriveAfter: DURATION["duration-fast"] + 100 },
  play: async (context) => {
    await wait(DURATION["duration-fast"] + 100 + DURATION["duration-swap"] * 3);
    const shown = region(context.canvasElement);
    expectEqual(shown.getAttribute("data-loading-region"), "content", "content shown");
    expectEqual(shown.getAttribute("aria-busy"), null, "no longer busy");
    expectTrue(shown.querySelector("[data-region-skeleton]") === null, "the skeleton has left");
    const said = shown.querySelector("[role='status']")?.textContent ?? "";
    expectEqual(said, "Activity loaded, 3 items", "one announcement");
  },
};

/**
 * Rows that arrive within `duration-fast` are drawn at once, with no skeleton.
 */
export const Quick: Story<RegionArgs> = {
  name: "Rows that arrive at once draw no skeleton",
  args: { arriveAfter: 0 },
  play: async (context) => {
    await wait(DURATION["duration-fast"] + 50);
    const shown = region(context.canvasElement);
    expectEqual(shown.getAttribute("data-loading-region"), "content", "content shown");
    expectTrue(shown.querySelector("[data-skeleton]") === null, "no skeleton was drawn");
  },
};

/**
 * Less motion asked for: the rows replace the skeleton with no fade.
 */
export const ReducedMotion: Story<RegionArgs> = {
  name: "Reduced motion",
  args: { arriveAfter: DURATION["duration-fast"] + 100 },
  play: async (context) => {
    await withReducedMotion(async () => {
      await wait(DURATION["duration-fast"] + 100 + DURATION["duration-swap"] + 50);
      const shown = region(context.canvasElement);
      expectEqual(shown.getAnimations({ subtree: true }).length, 0, "no animation");
    });
  },
};

/**
 * A region named in script-shaped text says it as text.
 */
export const HostileName: Story<RegionArgs> = {
  name: "A script-shaped region name is text",
  args: { region: "<img src=x onerror=alert(1)>", arriveAfter: 0 },
  play: async (context) => {
    await wait(DURATION["duration-fast"]);
    expectTrue(context.canvasElement.querySelector("img") === null, "no element made from it");
  },
};
