/**
 * @module
 * The empty board's add prompt follows the plugins (#1560, ADR-0357): the public build's quick
 * adds offer a note alone and its More list no sub board, template or sticky starting point, and
 * with stickies, frames and sub boards on the box offers them again. Each story runs in light and
 * dark like every story (storybook/scripts/interactionTests.ts). Story files import only the
 * harness (tools/boundaries.ts, ADR-0020).
 */
// The page is composed with the app's plugin packages, as the app's page is, so a plugin the story
// turns on (the stickies plugin's Sticky among them, ADR-0384) has its kind and its way to add one.
import "../../../storybook/harness/pluginComposition.ts";
import { PLUGIN_IDS } from "@notorious/plugins";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { BoardPrompt } from "../src/boardPrompt.tsx";
import { applyPagePlugins } from "../src/pagePlugins.ts";

/**
 * What a story is given: the optional plugins on.
 */
interface PromptArgs {
  readonly on: readonly string[];
}

const CORE = ["canvas", "notes", "links", "search", "markdownExport", "vault", "agents"];

/**
 * Does nothing, for the box's actions.
 */
function nothing(): void {}

const meta: StoryMeta<PromptArgs> = {
  title: "App/Plugins, the add prompt",
  render: (args) => {
    // The core tells the page which plugins are on; the story says it before the box draws.
    applyPagePlugins({
      enabled: Object.fromEntries(
        PLUGIN_IDS.map((id) => [id, CORE.includes(id) || args.on.includes(id)]),
      ),
      pinned: [],
    });
    return (
      <div className="nui-canvas relative h-full">
        <BoardPrompt
          autoFocus={false}
          onClose={nothing}
          actions={{
            addNote: nothing,
            ask: nothing,
            add: nothing,
            addStart: nothing,
            make: nothing,
          }}
        />
      </div>
    );
  },
  args: { on: [] },
};

export default meta;

/**
 * Waits until `found` holds, a frame at a time, for at most two seconds.
 */
async function until(found: () => boolean): Promise<void> {
  for (let tries = 0; tries < 40 && !found(); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * The words the box shows, and those of its More list once it is opened.
 */
async function wordsWithMore(context: PlayContext<PromptArgs>): Promise<string> {
  const root = context.canvasElement;
  const more = () =>
    [...root.querySelectorAll<HTMLElement>("button")].find((button) =>
      (button.textContent ?? "").trim() === "More" ||
      button.getAttribute("aria-label") === "More"
    );
  await until(() => more() !== undefined);
  const box = root.textContent ?? "";
  more()?.click();
  await until(() => document.querySelector('[role="menu"]') !== null);
  const menu = document.querySelector('[role="menu"]')?.textContent ?? "";
  return `${box} ${menu}`;
}

/**
 * The public build: a note is the only quick add, and More offers no hidden plugin's way.
 */
export const DefaultBuild: Story<PromptArgs> = {
  name: "The public build offers a note alone",
  play: async (context) => {
    const words = await wordsWithMore(context);
    expectTrue(words.includes("Note"), "a note is a core kind");
    for (const hidden of ["Sticky", "Frame", "New sub board", "Templates", "Brainstorm"]) {
      expectTrue(!words.includes(hidden), `${hidden} is not offered with its plugin off`);
    }
  },
};

/**
 * Stickies, frames and sub boards on: the box offers them again.
 */
export const PluginsOn: Story<PromptArgs> = {
  name: "Stickies, frames and sub boards on",
  args: { on: ["stickies", "frames", "subBoards", "templates"] },
  play: async (context) => {
    const words = await wordsWithMore(context);
    for (const shown of ["Note", "Sticky", "Frame", "New sub board", "Templates"]) {
      expectTrue(words.includes(shown), `${shown} is offered with its plugin on`);
    }
  },
};
