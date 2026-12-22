/**
 * @module
 * The layout shift check (#3144, pitfall P27): proves in the browser, with the page's own
 * PerformanceObserver, that a row mounted in place after the first settled frame is named, that one
 * mounted into reserved space is not, and that a region marked `data-layout-shift-ok` is left out.
 * The stories opt out of the preview's watch for the shifts they plant on purpose
 * (`storyChecks: { "layout-shift": "off" }`). Story files import only the harness (ADR-0020).
 */
import { useState } from "react";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { startLayoutShiftWatch } from "../../../storybook/harness/layoutShift.ts";

/**
 * How the row arrives: pushing the button down, into a slot kept for it, or inside an opted out
 * region.
 */
interface ShiftArgs {
  readonly arrives: "in-place" | "reserved" | "opted-out";
}

/**
 * A column of a paragraph, a slot and a button; `reveal` mounts the row in the slot.
 */
function Column({ arrives }: ShiftArgs) {
  const [shown, setShown] = useState(false);
  const row = shown
    ? <p data-proof="row" style={{ height: 60, margin: 0 }}>Exporting 3 files</p>
    : null;
  // The button under the row is what moves, so an opted out region holds it too.
  const below = (
    <button type="button" data-proof="below" style={{ display: "block" }}>Export</button>
  );
  return (
    <div style={{ width: 240, padding: 16 }}>
      <button type="button" data-proof="reveal" onClick={() => setShown(true)}>Show</button>
      {arrives === "reserved"
        ? <div style={{ minHeight: 60 }}>{row}</div>
        : arrives === "opted-out"
        ? (
          <div data-layout-shift-ok="the proof's own region">
            {row}
            {below}
          </div>
        )
        : row}
      {arrives === "opted-out" ? null : below}
    </div>
  );
}

const meta: StoryMeta<ShiftArgs> = {
  title: "App/Story checks layout shift",
  render: (args) => <Column {...args} />,
  args: { arrives: "in-place" },
  parameters: { storyChecks: { "layout-shift": "off" } },
};

export default meta;

/**
 * Waits for a few frames, so the browser delivers its layout shift entries.
 */
async function frames(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

/**
 * Settles, shows the row, and returns the problems against a budget of 0.
 */
async function showRow(context: PlayContext<ShiftArgs>): Promise<string[]> {
  await frames(3);
  const watch = startLayoutShiftWatch();
  watch.settle();
  context.canvasElement.querySelector<HTMLElement>("[data-proof=reveal]")?.click();
  await frames(4);
  const problems = watch.problems(0);
  watch.stop();
  expectTrue(context.canvasElement.querySelector("[data-proof=row]") !== null, "the row arrived");
  return problems;
}

export const RowMountedInPlaceIsNamed: Story<ShiftArgs> = {
  // The picture is two buttons: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  args: { arrives: "in-place" },
  play: async (context) => {
    const problems = await showRow(context);
    expectEqual(problems.length, 1, "the button pushed down by the row is named");
  },
};

export const RowInReservedSpacePasses: Story<ShiftArgs> = {
  // The picture is two buttons: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  args: { arrives: "reserved" },
  play: async (context) => {
    expectEqual((await showRow(context)).length, 0, "a row in a reserved slot moves nothing");
  },
};

export const OptedOutRegionIsLeftOut: Story<ShiftArgs> = {
  // The picture is two buttons: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  args: { arrives: "opted-out" },
  play: async (context) => {
    expectEqual(
      (await showRow(context)).length,
      0,
      "a shift inside an opted out region is left out",
    );
  },
};
