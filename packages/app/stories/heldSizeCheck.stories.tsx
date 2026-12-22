/**
 * @module
 * The held size check (#3151, pitfall P4): proves in the browser that `expectHeldSize` passes a
 * part that keeps its size on screen at 25, 100 and 400 percent and at 34 and 36, and fails one that
 * scales with the zoom. The stand-in board part reads its zoom from `data-zoom` on its host, which
 * the play sets, so the proof needs no board. Story files import only the harness (ADR-0020).
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { expectHeldSize, readElement } from "../../../storybook/harness/heldSize.ts";

/**
 * Whether the stand-in part scales with the zoom.
 */
interface HeldArgs {
  readonly scales: boolean;
}

/**
 * The stand-in: 32 px wide on screen, or 32 times the zoom when it scales, which is the defect.
 */
function Part({ scales }: HeldArgs) {
  return (
    <div data-proof="host" style={{ padding: 16 }}>
      <div
        data-proof="part"
        style={{
          width: scales ? "calc(32px * var(--zoom, 1))" : 32,
          height: 32,
          background: "currentColor",
        }}
      />
    </div>
  );
}

const meta: StoryMeta<HeldArgs> = {
  title: "App/Story checks held size",
  render: (args) => <Part {...args} />,
  args: { scales: false },
};

export default meta;

/**
 * Reads the part at a zoom: sets the host's zoom, waits a frame, reads the rectangle.
 */
function readerFor(context: PlayContext<HeldArgs>) {
  return async (zoom: number) => {
    const host = context.canvasElement.querySelector<HTMLElement>("[data-proof=host]");
    const part = context.canvasElement.querySelector("[data-proof=part]");
    if (host === null || part === null) return null;
    host.style.setProperty("--zoom", String(zoom));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    return readElement(part, zoom);
  };
}

export const PartThatHoldsPasses: Story<HeldArgs> = {
  // The picture is one square the play resizes: nothing to compare between runs.
  tags: ["unsteady-picture"],
  args: { scales: false },
  play: async (context) => {
    await expectHeldSize("the stand-in part", readerFor(context));
  },
};

export const PartThatScalesFails: Story<HeldArgs> = {
  // The picture is one square the play resizes: nothing to compare between runs.
  tags: ["unsteady-picture"],
  args: { scales: true },
  play: async (context) => {
    let named = "";
    try {
      await expectHeldSize("the stand-in part", readerFor(context));
    } catch (error) {
      named = error instanceof Error ? error.message : "";
    }
    expectTrue(
      named.includes("holds its size on screen at every zoom"),
      "the scaling part is named",
    );
    expectEqual(
      named.includes("against 8 by 32 at 25%"),
      true,
      "the first reading it moved from",
    );
  },
};
