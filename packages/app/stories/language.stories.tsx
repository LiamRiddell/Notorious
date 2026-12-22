/**
 * @module
 * The screens moved to the message catalog, drawn in the two pseudo-languages (ADR-0272, #1057):
 * the accented and longer one shows what clips or truncates when a language runs a third longer,
 * and the mirrored one is written right to left, to see what mirrors and what does not. Each runs
 * in light and dark like every story, with the accessibility check. Every label the catalog holds
 * is checked as the pseudo-language writes it, and the page's direction as the language says.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { StoryMainMenu } from "../../../storybook/harness/chromeStory.tsx";
import { accent } from "@notorious/i18n";
import { useState } from "react";
import { useTranslate } from "../src/language.ts";
import { AppTitleBar } from "../src/titleBar.tsx";
import { BoardIslandBox } from "../src/boardIsland.tsx";
import { SettingsScreen } from "../src/settingsScreen.tsx";
import { boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import { ENGLISH } from "../src/messages/english.ts";
import type { AppSnapshot } from "../src/types.ts";

/**
 * Which screen a story draws.
 */
interface LanguageArgs {
  readonly screen: "settings" | "board-menu";
}

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system", language: "auto" },
  agentEndpoint: null,
  version: "0.3.0",
};

const VIEW: BoardMenuView = {
  grid: "dots",
  snap: true,
  minimap: true,
  canUndo: true,
  canRedo: false,
  selected: 2,
  theme: "system",
};

const NOTHING = () => {};

const ACTIONS = {
  setPreference: NOTHING,
  agentKeys: NO_AGENT_KEYS,
  forgetVault: NOTHING,
  setRetention: () => Promise.resolve(),
  choose: NOTHING,
  back: NOTHING,
};

/**
 * The title bar with its board menu open on Help as the story opens. Once the menu closes it
 * opens and closes as on a board, and the main menu and the arrows' menus open too, so every
 * menu the bar draws is driven by keyboard in the language (#1244).
 */
function LanguageTitleBar() {
  // The rows are built from the catalog as this draws, so draw again when the language is applied.
  useTranslate();
  const [open, setOpen] = useState(true);
  const [pathShown, setPathShown] = useState(true);
  const [mainMenu, setMainMenu] = useState(false);
  const boardMenu = (next: boolean) => {
    if (!next) setPathShown(false);
    setOpen(next);
  };
  return (
    <>
      <AppTitleBar
        vault
        actions={{ mainMenu: () => setMainMenu(true), search: NOTHING }}
      />
      <div className="relative h-16">
        <div className="absolute start-2 top-2">
          <BoardIslandBox
            state={{
              board: { id: "1@1", name: "Trip budget", project: "Japan" },
              vault: "My vault",
              working: false,
              renaming: false,
              menu: {
                open,
                items: boardMenuItems(VIEW),
                ...(pathShown ? { path: "help" } : {}),
              },
              back: null,
              actions: {
                goTo: NOTHING,
                go: NOTHING,
                boardMenu,
                boardCommand: NOTHING,
                commitRename: NOTHING,
                cancelRename: NOTHING,
                mainMenu: () => setMainMenu(true),
              },
            }}
          />
        </div>
      </div>
      {!mainMenu ? null : <StoryMainMenu onClose={() => setMainMenu(false)} />}
    </>
  );
}

/**
 * One of the two screens.
 */
function LanguageStory(args: LanguageArgs) {
  if (args.screen === "settings") {
    return <SettingsScreen app={APP} section="general" actions={ACTIONS} />;
  }
  return <LanguageTitleBar />;
}

const meta: StoryMeta<LanguageArgs> = {
  title: "App/Languages",
  render: (args) => <LanguageStory {...args} />,
  args: { screen: "settings" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Waits, up to three seconds, until the page shows `text`: the language is applied once the
 * story has drawn, and the words follow.
 */
async function waitForText(canvas: HTMLElement, text: string): Promise<void> {
  const page = canvas.ownerDocument.body;
  for (let tries = 0; tries < 60; tries += 1) {
    if ((page.textContent ?? "").includes(text)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expectTrue(false, `the page shows "${text}"`);
}

/**
 * A story of a screen in a language: the page shows the language's words and writes in its
 * direction.
 */
function inLanguage(
  screen: LanguageArgs["screen"],
  language: "en-XA" | "ar-XB",
  words: readonly (keyof typeof ENGLISH)[],
): Story<LanguageArgs> {
  return {
    args: { screen },
    globals: { language },
    play: async (context: PlayContext<LanguageArgs>) => {
      for (const id of words) await waitForText(context.canvasElement, accent(ENGLISH[id]));
      const dir = context.canvasElement.ownerDocument.documentElement.dir;
      expectEqual(dir, language === "ar-XB" ? "rtl" : "ltr", "the page's direction");
    },
  };
}

const SETTINGS_WORDS = [
  "settings.back",
  "settings.launch.title",
  "settings.launch.lastDescription",
  "settings.close.quit",
  "settings.language.title",
] as const;

export const SettingsAccentedAndLonger = inLanguage("settings", "en-XA", SETTINGS_WORDS);
export const BoardMenuAccentedAndLonger = inLanguage("board-menu", "en-XA", [
  "boardMenu.board",
  "boardMenu.help.keyboardShortcuts",
]);
