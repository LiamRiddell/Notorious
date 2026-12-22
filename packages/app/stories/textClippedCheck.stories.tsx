/**
 * @module
 * The clipped text check (#3132, pitfall P2): proves in the browser that a button label cut by its
 * own box is named, that a cut with its full text in a title passes, and that text spilling past a
 * box that shows overflow is named. The stories opt out of the preview's check for what they plant
 * on purpose (`storyChecks: { "text-clipped": "off" }`). Story files import only the harness
 * (ADR-0020).
 */
import type { CSSProperties } from "react";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { measureTexts, textClippedProblems } from "../../../storybook/harness/textClipped.ts";

/**
 * The style of a box that cuts its text with an ellipsis.
 */
const CUT: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

/**
 * A label far wider than the boxes it is put in.
 */
const LONG = "Pla".repeat(30);

const meta: StoryMeta<Record<string, never>> = {
  title: "App/Story checks text clipped",
  render: () => (
    <div style={{ padding: 16 }}>
      <div data-proof="cut">
        <button type="button" style={{ ...CUT, width: 60 }}>{LONG}</button>
      </div>
      <div data-proof="titled">
        <button type="button" title={LONG} style={{ ...CUT, width: 60 }}>{LONG}</button>
      </div>
      <div data-proof="reason">
        <button
          type="button"
          data-clip-reason="a deliberate cut for the proof"
          style={{ ...CUT, width: 60 }}
        >
          {LONG}
        </button>
      </div>
      <div data-proof="spill">
        <p style={{ width: 60, overflow: "visible", whiteSpace: "nowrap" }}>{LONG}</p>
      </div>
      <div data-proof="fits">
        <p style={{ width: 200, overflow: "hidden", whiteSpace: "nowrap" }}>Short</p>
      </div>
    </div>
  ),
  parameters: { storyChecks: { "text-clipped": "off" } },
};

export default meta;

/**
 * The problems the check finds in the planted part named `proof`.
 */
function problemsOf(context: PlayContext<Record<string, never>>, proof: string): string[] {
  const part = context.canvasElement.querySelector(`[data-proof="${proof}"]`);
  expectTrue(part !== null, `the planted part ${proof} is drawn`);
  return textClippedProblems(measureTexts(part ?? context.canvasElement));
}

export const CutAndSpillAreNamed: Story<Record<string, never>> = {
  // The picture is planted cut text: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  play: (context) => {
    const all = textClippedProblems(measureTexts(context.canvasElement));
    expectEqual(all.length, 2, "the cut button and the spilling text are named, nothing else");
    expectTrue(all.some((problem) => problem.includes("cuts its text")), "the cut is named");
    expectTrue(all.some((problem) => problem.includes("spill")), "the spill is named");
    return Promise.resolve();
  },
};

export const TitleAndReasonPass: Story<Record<string, never>> = {
  // The picture is planted cut text: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  play: (context) => {
    const fits = problemsOf(context, "fits");
    expectEqual(fits.length, 0, "text that fits passes");
    expectEqual(
      problemsOf(context, "titled").length,
      0,
      "a cut with its full text in a title passes",
    );
    expectEqual(problemsOf(context, "reason").length, 0, "a cut with its reason passes");
    return Promise.resolve();
  },
};
