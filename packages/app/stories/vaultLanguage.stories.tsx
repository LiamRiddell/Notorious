/**
 * @module
 * The vault launcher and the vault's home, moved to the message catalog (#1057, ADR-0272), drawn in
 * the two pseudo-languages: the accented and longer one shows what clips when a language runs a
 * third longer, and the mirrored one is written right to left. Each runs in light and dark with the
 * accessibility check, and checks the page shows the pseudo-language's words and direction. Story
 * files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { accent } from "@notorious/i18n";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import { Welcome } from "../src/welcome.tsx";
import { ENGLISH } from "../src/messages/english.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

/**
 * Which screen a story draws.
 */
interface VaultLanguageArgs {
  readonly screen: "home" | "launcher";
}

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [PROJECT],
  recent: [
    {
      id: "01JB8Q00000000000000000VLT",
      name: "My vault",
      path: "C:\\Vaults\\My vault",
      lastOpened: "2026-10-06T09:00:00.000Z",
      status: null,
    },
    {
      id: "01JB8Q00000000000000000WRK",
      name: "Work",
      path: "D:\\Work",
      lastOpened: "2026-10-01T09:00:00.000Z",
      status: "missing",
    },
  ],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};

const NOTHING = () => {};
const LATER = () => Promise.resolve();

/**
 * One of the two screens.
 */
function VaultLanguageStory(args: VaultLanguageArgs) {
  if (args.screen === "launcher") {
    return (
      <Welcome
        app={APP}
        actions={{ createVault: LATER, openVault: LATER, forgetVault: LATER, refresh: LATER }}
      />
    );
  }
  return (
    <VaultHome
      app={APP}
      actions={{
        createProject: () => Promise.resolve(null),
        createBoard: LATER,
        rename: LATER,
        remove: () => Promise.resolve(null),
        restore: LATER,
        openBoard: NOTHING,
        closeVault: NOTHING,
      }}
    />
  );
}

const meta: StoryMeta<VaultLanguageArgs> = {
  title: "App/Languages/Vault and launcher",
  render: (args) => <VaultLanguageStory {...args} />,
  args: { screen: "home" },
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
  screen: VaultLanguageArgs["screen"],
  language: "en-XA" | "ar-XB",
  words: readonly (keyof typeof ENGLISH)[],
): Story<VaultLanguageArgs> {
  return {
    args: { screen },
    globals: { language },
    play: async (context: PlayContext<VaultLanguageArgs>) => {
      for (const id of words) await waitForText(context.canvasElement, accent(ENGLISH[id]));
      const dir = context.canvasElement.ownerDocument.documentElement.dir;
      expectEqual(dir, language === "ar-XB" ? "rtl" : "ltr", "the page's direction");
    },
  };
}

const HOME_WORDS = [
  "vaultHome.noBoards",
  "vaultHome.orStartFrom",
] as const;
const LAUNCHER_WORDS = [
  "welcome.recentVaults",
  "welcome.addVault",
  "welcome.createNew",
] as const;

export const HomeAccentedAndLonger = inLanguage("home", "en-XA", HOME_WORDS);
export const LauncherAccentedAndLonger = inLanguage("launcher", "en-XA", LAUNCHER_WORDS);
