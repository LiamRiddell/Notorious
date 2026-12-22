/**
 * @module
 * The live region check (#3139, pitfall P14): proves in the browser, with the page's own
 * MutationObserver, that a status line mounted with its text is named and that one mounted empty
 * and filled afterwards is not. Each story starts its own watch on a host it makes, and opts out
 * of the preview's check for the live regions it plants on purpose
 * (`storyChecks: { "live-region": "off" }`). Story files import only the harness (ADR-0020).
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import {
  liveRegionProblems,
  startLiveRegionWatch,
} from "../../../storybook/harness/liveRegionWatch.ts";

/**
 * The stories draw nothing: the play plants what it checks.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "App/Story checks live region",
  render: () => <p>The live region check plants its own regions.</p>,
  // The check's own proof plants regions that arrive with text on purpose.
  parameters: { storyChecks: { "live-region": "off" } },
};

export default meta;

/**
 * Plants a region on a host, lets the page deliver its records, and returns the problems found.
 */
async function problemsOf(
  context: PlayContext<Record<string, never>>,
  plant: (host: HTMLElement) => void,
): Promise<string[]> {
  const host = context.canvasElement.ownerDocument.createElement("div");
  context.canvasElement.append(host);
  const watch = startLiveRegionWatch(host);
  plant(host);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const problems = liveRegionProblems(watch.arrived());
  watch.stop();
  host.remove();
  return problems;
}

/**
 * Makes a live region of `role` holding `text`.
 */
function region(host: HTMLElement, role: string, text: string): HTMLElement {
  const element = host.ownerDocument.createElement("div");
  element.setAttribute("role", role);
  element.textContent = text;
  return element;
}

export const ArrivesWithText: Story<Record<string, never>> = {
  // The picture is a paragraph of text and the play plants and removes its regions: nothing to compare.
  tags: ["unsteady-picture"],
  play: async (context) => {
    const problems = await problemsOf(
      context,
      (host) => host.append(region(host, "status", "Saved")),
    );
    expectEqual(problems.length, 1, "the status mounted with its text is named once");
    expectTrue(problems[0]?.includes('role="status"') ?? false, "the sentence names the element");
    const alerts = await problemsOf(context, (host) => {
      const wrapper = host.ownerDocument.createElement("section");
      wrapper.append(region(host, "alert", "Could not save"));
      host.append(wrapper);
    });
    expectEqual(alerts.length, 1, "an alert inside an inserted section is named");
  },
};

export const ArrivesEmpty: Story<Record<string, never>> = {
  // The picture is a paragraph of text and the play plants and removes its regions: nothing to compare.
  tags: ["unsteady-picture"],
  play: async (context) => {
    const empty = await problemsOf(context, (host) => host.append(region(host, "status", "")));
    expectEqual(empty.length, 0, "a status mounted empty passes");
    const filledLater = await problemsOf(context, (host) => {
      const status = region(host, "status", "");
      host.append(status);
      status.textContent = "Saved";
    });
    expectEqual(filledLater.length, 0, "a status filled in the same commit it mounted in passes");
    const polite = await problemsOf(context, (host) => {
      const element = region(host, "group", "A list that is not live");
      host.append(element);
      const off = region(host, "group", "Quiet");
      off.setAttribute("aria-live", "off");
      host.append(off);
    });
    expectEqual(polite.length, 0, "text outside a live region, and aria-live off, pass");
  },
};
