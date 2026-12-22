/**
 * @module
 * The app's own chrome in the mirrored pseudo-language `ar-XB` (ADR-0312, #1057). The panels that
 * sit at the end edge of the board (the Frames panel) move to the other side when the page is
 * written right to left, and the banner stays centered. Each story runs in light and dark like every
 * story, with the accessibility check. The vendored kit's own physical offsets are not judged here;
 * they are listed in docs/open-questions.md. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
// The frames plugin's Frames panel, which the board docks at its end edge (ADR-0399).
import { EmptyFramesPanel } from "../../../storybook/harness/framesPanelStory.tsx";
import { ReadOnlyBanner } from "../src/readOnlyBanner.tsx";
import { SettingsScreen } from "../src/settingsScreen.tsx";
import type { AppSnapshot } from "../src/types.ts";

const NOTHING = () => {};

/**
 * The part of the page a story draws.
 */
interface ChromeArgs {
  readonly screen: "end-panel" | "banner" | "settings";
}

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\Vaults\My vault" },
  entries: [],
  recent: [],
  defaultLocation: "C:\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system", language: "auto" },
  agentEndpoint: null,
  version: "0.3.0",
};

const SETTINGS_ACTIONS = {
  setPreference: NOTHING,
  agentKeys: NO_AGENT_KEYS,
  forgetVault: NOTHING,
  setRetention: () => Promise.resolve(),
  choose: NOTHING,
  back: NOTHING,
};

function ChromeStory(args: ChromeArgs) {
  if (args.screen === "settings") {
    return <SettingsScreen app={APP} section="general" actions={SETTINGS_ACTIONS} />;
  }
  return (
    <div data-board-ground="" style={{ position: "relative", height: 520, width: "100%" }}>
      {args.screen === "banner"
        ? <ReadOnlyBanner reason="newer_vault" />
        : <EmptyFramesPanel insets={null} surface={{ current: null }} />}
    </div>
  );
}

const meta: StoryMeta<ChromeArgs> = {
  title: "App/Languages/Mirrored chrome",
  render: (args) => <ChromeStory {...args} />,
  args: { screen: "end-panel" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Waits, up to three seconds, until the page has the direction `dir`: the language is applied once
 * the story has drawn.
 */
async function waitForDirection(canvas: HTMLElement, dir: "ltr" | "rtl"): Promise<void> {
  // English leaves `dir` unwritten, which reads as left to right.
  const written = () => canvas.ownerDocument.documentElement.dir === "rtl" ? "rtl" : "ltr";
  for (let tries = 0; tries < 60; tries += 1) {
    if (written() === dir) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expectEqual(written(), dir, "the page's direction");
}

/**
 * A story that checks which half of the ground the end panel sits in.
 */
function panelIn(language: "en" | "ar-XB"): Story<ChromeArgs> {
  const rtl = language === "ar-XB";
  return {
    args: { screen: "end-panel" },
    globals: { language },
    play: async (context: PlayContext<ChromeArgs>) => {
      await waitForDirection(context.canvasElement, rtl ? "rtl" : "ltr");
      const ground = context.canvasElement.querySelector("[data-board-ground]");
      const panel = ground?.querySelector("[data-frames-panel]");
      expectTrue(ground !== null && panel !== null, "the ground and the panel are drawn");
      if (ground === null || ground === undefined || panel === null || panel === undefined) return;
      const middle = ground.getBoundingClientRect().left + ground.clientWidth / 2;
      const box = panel.getBoundingClientRect();
      const centre = box.left + box.width / 2;
      expectEqual(centre < middle, rtl, "the panel is on the left only when written right to left");
    },
  };
}

export const EndPanelLeftToRight = panelIn("en");
/**
 * A story that checks the Back arrow in Settings turns round only when written right to left.
 */
function backArrowIn(language: "en" | "ar-XB"): Story<ChromeArgs> {
  const rtl = language === "ar-XB";
  return {
    args: { screen: "settings" },
    globals: { language },
    play: async (context: PlayContext<ChromeArgs>) => {
      await waitForDirection(context.canvasElement, rtl ? "rtl" : "ltr");
      const icon = context.canvasElement.querySelector("#settings-sidebar .nui-icon");
      expectTrue(icon !== null, "the Back arrow is drawn");
      if (icon === null) return;
      const turned = getComputedStyle(icon).scale.startsWith("-1");
      expectEqual(turned, rtl, "the Back arrow turns round only when written right to left");
    },
  };
}

export const BackArrowLeftToRight = backArrowIn("en");
