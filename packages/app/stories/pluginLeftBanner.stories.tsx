/**
 * @module
 * The calm banner of a plugin's data a board left as it was (#1572, ADR-0319): a newer version's
 * data, which asks the person to update Notorious, and a step that failed, which asks nothing,
 * each saying first that the work is safe. Each story runs in light and dark like every story
 * (storybook/scripts/interactionTests.ts). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { PluginLeftBanner } from "../src/pluginLeftBanner.tsx";

/**
 * What a story is given: the plugin a board left as it was, and why.
 */
interface LeftArgs {
  readonly plugin: string;
  readonly reason: "newer" | "missing" | "failed";
}

const meta: StoryMeta<LeftArgs> = {
  title: "App/Plugin data left as it was",
  render: (args) => (
    <div className="nui-canvas relative h-64">
      <PluginLeftBanner left={[{ plugin: args.plugin, reason: args.reason }]} />
    </div>
  ),
  args: { plugin: "tables", reason: "newer" },
};

export default meta;

/**
 * The banner's text, once its words are in. A banner joins the page's one banner lane, outside the
 * story's own element (#1714), and that lane is made once and kept for every story of the page, so
 * the banner is read from the page by its reason: another story's banner has another reason, and
 * one left over from the same story's earlier run is gone once its story is.
 */
async function textOf(reason: string): Promise<string> {
  const banner = () => document.querySelector(`[data-plugin-left-banner="${reason}"]`);
  for (let tries = 0; tries < 40 && banner() === null; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return banner()?.textContent ?? "";
}

/**
 * A newer version's tables data: the work is safe, and Notorious is to be updated.
 */
export const Newer: Story<LeftArgs> = {
  name: "A newer version's data",
  play: async () => {
    const text = await textOf("newer");
    expectTrue(text.includes("Your work is safe"), "it says the work is safe first");
    expectTrue(text.includes("Tables"), "it names the plugin by its Labs title");
    expectTrue(text.includes("update Notorious"), "it says what to do");
  },
};

/**
 * A step that failed on the stamps data: the work is safe, and nothing is asked.
 */
export const Failed: Story<LeftArgs> = {
  name: "A step that failed",
  args: { plugin: "stamps", reason: "failed" },
  play: async () => {
    const text = await textOf("failed");
    expectTrue(text.includes("Your work is safe"), "it says the work is safe first");
    expectTrue(text.includes("nothing you need to do"), "it asks nothing");
  },
};

/**
 * A name that is no plugin draws no banner at all.
 */
export const HostileName: Story<LeftArgs> = {
  name: "A name that is no plugin",
  args: { plugin: "<img src=x onerror=alert(1)>", reason: "newer" },
  play: async (context) => {
    // The lane outlives the story before this one, whose banner may still be leaving; a banner of
    // this story would stay, so the wait is for the lane to be empty, and then it must stay empty.
    for (
      let tries = 0;
      tries < 40 && document.querySelector("[data-plugin-left-banner]") !== null;
      tries++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    expectTrue(document.querySelector("[data-plugin-left-banner]") === null, "no banner");
    expectTrue(
      document.querySelector("[data-banner-lane] img") === null,
      "no element was made of it",
    );
    expectTrue(context.canvasElement.querySelector("img") === null, "no element in the story");
  },
};
