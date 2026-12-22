/**
 * @module
 * The focus check (#3137, pitfall P12): proves in the browser that a surface that unmounts the
 * control that held the keyboard is named with its step, that one that hands the keyboard back first
 * passes, and that `expectFocusKept` names the page body. The stories opt out of the preview's
 * check for the loss they plant on purpose (`storyChecks: { "focus-kept": "off" }`). Story files
 * import only the harness (ADR-0020).
 */
import { useState } from "react";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { expectFocusKept, startFocusWatch } from "../../../storybook/harness/focusKept.ts";

/**
 * A button that opens a dialog with one button in it; the dialog is removed when asked.
 */
function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" data-proof="opener" onClick={() => setOpen(true)}>Open</button>
      {open
        ? (
          <div role="dialog" aria-label="Proof dialog">
            <button
              type="button"
              data-proof="inside"
              onClick={(event) => {
                if (event.shiftKey) {
                  document.querySelector<HTMLElement>("[data-proof=opener]")
                    ?.focus();
                }
                setOpen(false);
              }}
            >
              Close
            </button>
          </div>
        )
        : null}
    </div>
  );
}

const meta: StoryMeta<Record<string, never>> = {
  title: "App/Story checks focus kept",
  render: () => <Opener />,
  parameters: { storyChecks: { "focus-kept": "off" } },
};

export default meta;

/**
 * Waits for a few frames, so the watch samples.
 */
async function frames(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

/**
 * Opens the dialog, focuses its button, closes it (handing the keyboard back first when `hand`),
 * and returns what the watch found.
 */
async function closeDialog(context: PlayContext<Record<string, never>>, hand: boolean) {
  const page = context.canvasElement.ownerDocument;
  const watch = startFocusWatch(page);
  const opener = context.canvasElement.querySelector<HTMLElement>("[data-proof=opener]");
  opener?.click();
  await frames(3);
  const inside = context.canvasElement.querySelector<HTMLElement>("[data-proof=inside]");
  expectTrue(inside !== null, "the dialog is drawn");
  inside?.focus();
  await frames(3);
  if (hand) opener?.focus();
  inside?.click();
  await frames(4);
  const problems = watch.problems();
  watch.stop();
  return { problems, opener };
}

export const UnmountedControlIsNamed: Story<Record<string, never>> = {
  // The picture is one button: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  play: async (context) => {
    const { problems, opener } = await closeDialog(context, false);
    expectEqual(problems.length, 1, "the lost keyboard is named once");
    expectTrue(
      problems[0]?.includes("step") === true,
      "the step is named",
    );
    let named = "";
    try {
      expectFocusKept(opener ?? context.canvasElement, "the proof dialog");
    } catch (error) {
      named = error instanceof Error ? error.message : "";
    }
    expectTrue(named.includes("the proof dialog"), "expectFocusKept names the dialog");
  },
};

export const HandedBackFirstPasses: Story<Record<string, never>> = {
  // The picture is one button: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  play: async (context) => {
    const { problems, opener } = await closeDialog(context, true);
    expectEqual(problems.length, 0, "a keyboard handed to the opener first is not lost");
    expectFocusKept(opener ?? context.canvasElement, "the proof dialog");
  },
};
