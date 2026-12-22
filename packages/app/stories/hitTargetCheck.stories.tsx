/**
 * @module
 * The hit target check (#3141, pitfall P3): proves in the browser that a 16 px icon button is
 * named by the measure, that a small part which extends its hit area with a `::before` passes, and
 * that a target with its reason is allowed. The page's own styles are inline, so the proof does not
 * depend on the kit. The stories opt out of the preview's check for the parts they plant on
 * purpose (`storyChecks: { "hit-target": "off" }`). Story files import only the harness (ADR-0020).
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { hitTargetProblems, measureTargets } from "../../../storybook/harness/hitTargets.ts";

/**
 * The stories draw the planted parts and nothing else.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "App/Story checks hit target",
  render: () => (
    <div data-proof="targets" style={{ position: "relative", padding: 24 }}>
      <button
        type="button"
        aria-label="Small icon"
        data-proof="small"
        style={{ width: 16, height: 16, padding: 0, margin: 8 }}
      />
      <button
        type="button"
        aria-label="Extended icon"
        data-proof="extended"
        className="proof-extended"
        style={{
          width: 16,
          height: 16,
          padding: 0,
          margin: 16,
          position: "relative",
        }}
      />
      <button
        type="button"
        aria-label="Resize edge"
        data-proof="reason"
        data-hit-target-reason="the drawn resize edge hit tests wider than it shows"
        style={{ width: 4, height: 80, padding: 0, margin: 8 }}
      />
      <style>
        {`.proof-extended::before { content: ""; position: absolute; inset: -4px; }`}
      </style>
    </div>
  ),
  parameters: { storyChecks: { "hit-target": "off" } },
};

export default meta;

/**
 * The problems the check finds in the planted part named `proof`.
 */
function problemsOf(
  context: PlayContext<Record<string, never>>,
  proof: string,
): string[] {
  const part = context.canvasElement.querySelector(`[data-proof="${proof}"]`);
  expectTrue(part !== null, `the planted part ${proof} is drawn`);
  const all = measureTargets(context.canvasElement);
  return hitTargetProblems(
    all.filter((target) => target.path.includes(part?.ariaLabel ?? "")),
  );
}

export const SmallIconFails: Story<Record<string, never>> = {
  // The picture is three tiny planted buttons: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  play: (context) => {
    const small = problemsOf(context, "small");
    expectEqual(small.length, 1, "the 16 px icon button is named");
    expectTrue(
      small[0]?.includes("16 by 16") ?? false,
      "the sentence gives its size",
    );
    return Promise.resolve();
  },
};

export const ExtendedHitAreaAndReasonPass: Story<Record<string, never>> = {
  // The picture is three tiny planted buttons: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  play: (context) => {
    expectEqual(
      problemsOf(context, "extended").length,
      0,
      "a ::before extension passes",
    );
    expectEqual(
      problemsOf(context, "reason").length,
      0,
      "a target with its reason passes",
    );
    return Promise.resolve();
  },
};
