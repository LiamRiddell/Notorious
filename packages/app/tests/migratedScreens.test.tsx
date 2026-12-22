/**
 * @module
 * The screens moved to the catalog (#1057, ADR-0272) say all their words through it: shown in the
 * accented pseudo-language, no English label of the board menu or of Settings is left, and the
 * text people typed (a vault's name) is not touched. Shown in the mirrored pseudo-language, the
 * page is written right to left. English is what they say otherwise.
 */
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { accent } from "@notorious/i18n";
import {
  appTranslator,
  handInPluginWords,
  type PluginWordsSlice,
  showLanguage,
  translate,
} from "../src/language.ts";
import { pluginWords } from "../src/plugins/pluginWords.ts";
import { ENGLISH, type MessageId } from "../src/messages/english.ts";
import { SETTINGS_SECTIONS, SettingsScreen } from "../src/settingsScreen.tsx";
import { boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import { PAGE_PLUGINS } from "../src/pagePlugins.ts";
import { composePage } from "../src/plugins/pageComposition.ts";
import type { PagePlugin } from "../src/plugins/pagePlugin.ts";
import type { AppSnapshot } from "../src/types.ts";

const VIEW: BoardMenuView = {
  grid: "dots",
  snap: false,
  minimap: true,
  canUndo: true,
  canRedo: true,
  selected: 1,
  theme: "system",
};

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system" },
  agentEndpoint: null,
  version: "0.3.0",
};

const NO_ACTIONS = {
  setPreference: () => {},
  agentKeys: NO_AGENT_KEYS,
  forgetVault: () => {},
  setRetention: () => Promise.resolve(),
  choose: () => {},
  back: () => {},
};

const PAGE = { documentElement: { lang: "", dir: "" } };

/**
 * Every label in a menu and its submenus.
 */
function labels(items: readonly NuiMenuItem[]): string[] {
  return items.flatMap((item) => {
    if (typeof item === "string") return [];
    const own = typeof item.label === "string" ? [item.label] : [];
    return [...own, ...(Array.isArray(item.items) ? labels(item.items) : [])];
  });
}

async function inLanguage<Result>(code: string, run: () => Result): Promise<Result> {
  await showLanguage(code, appTranslator, PAGE);
  try {
    return run();
  } finally {
    await showLanguage("en", appTranslator, PAGE);
  }
}

Deno.test("the board menu's labels come from the catalog, in the language shown", async () => {
  const english = labels(boardMenuItems(VIEW));
  for (
    const expected of ["Rename", "Undo", "Zoom to fit", "Check spelling", "Keyboard shortcuts"]
  ) {
    assert(english.includes(expected), expected);
  }
  const accented = await inLanguage("en-XA", () => labels(boardMenuItems(VIEW)));
  assertEquals(accented.length, english.length);
  for (const [index, label] of accented.entries()) {
    assertEquals(label, accent(english[index] ?? ""), `row ${index}`);
  }
  assertEquals(labels(boardMenuItems(VIEW)), english, "English again after the pseudo-language");
});

/**
 * The words of a stand-in for the timers plugin's Timer submenu (ADR-0364, ADR-0401): the app
 * composes the real one, which no app test may import, and the board menu here is built with this
 * one in its place. Its rows count minutes through its own words, handed in as the composition hands
 * in a plugin's, as the plugin's do.
 */
const COUNTED_WORDS = {
  plugin: "timers",
  english: {
    "standIn.timer": "Timer",
    "standIn.minutes": "{count, plural, one {# minute} other {# minutes}}",
  },
} as const satisfies PluginWordsSlice;

const COUNTED_SAYS = pluginWords<typeof COUNTED_WORDS>("timers");

/**
 * The stand-in, its rows said through its words part.
 */
const COUNTED: PagePlugin = {
  plugin: "timers",
  commands: { plugin: "timers", commands: [] },
  words: COUNTED_SAYS,
  viewMenu: [{
    item: () => ({
      label: COUNTED_SAYS.translate("standIn.timer"),
      value: "view.timer",
      items: [1, 3, 10].map((count) => ({
        label: COUNTED_SAYS.translate("standIn.minutes", { count }),
        value: `view.timer.${count}`,
      })),
    }),
    calls: new Map(
      [1, 3, 10].map((count) => [`view.timer.${count}`, {
        command: "app.timer.start",
        input: { minutes: count },
      }]),
    ),
  }],
};

Deno.test("a count in the menu follows the language's plural rule", async () => {
  handInPluginWords([COUNTED_WORDS]);
  composePage([COUNTED]);
  PAGE_PLUGINS.set("timers", true);
  const timer = (items: readonly NuiMenuItem[]) =>
    labels(items).filter((label) => /minute/.test(label));
  const english = timer(boardMenuItems(VIEW));
  assertEquals(english, ["1 minute", "3 minutes", "10 minutes"]);
  // The pseudo-language keeps English's rule: 1 takes the one form, 3 and 10 the other.
  const counted = (items: readonly NuiMenuItem[]) =>
    labels(items).filter((label) => /^\d+ /.test(label));
  const [one, three, ten] = await inLanguage("en-XA", () => counted(boardMenuItems(VIEW)));
  const word = (label: string | undefined) => label?.replace(/^\d+ /, "");
  assert(one?.startsWith("1 ") && three?.startsWith("3 ") && ten?.startsWith("10 "));
  assert(word(one) !== word(three), "one differs from other");
  assertEquals(word(three), word(ten), "3 and 10 share the other form");
  assert(word(one) !== "minute" && word(three) !== "minutes", "the words are accented");
});

Deno.test("Settings says nothing in English when the pseudo-language is shown", async () => {
  const html = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<SettingsScreen app={APP} section="general" actions={NO_ACTIONS} />),
  );
  // Storage is the sync plugin's, which this test does not compose (ADR-0383).
  for (const section of SETTINGS_SECTIONS.filter((one) => one.id !== "storage")) {
    assertStringIncludes(html, accent(translate(section.message)));
  }
  for (const id of ["settings.back", "settings.launch.title", "settings.close.title"] as const) {
    assertStringIncludes(html, accent(ENGLISH[id]));
  }
  // What a person typed is theirs, not a message: a vault's name is never accented.
  const vault = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<SettingsScreen app={APP} section="vault" actions={NO_ACTIONS} />),
  );
  assertStringIncludes(vault, "My vault");
});

Deno.test("the mirrored pseudo-language writes the page right to left, and back", async () => {
  await showLanguage("ar-XB", appTranslator, PAGE);
  assertEquals(PAGE.documentElement.dir, "rtl");
  const html = renderToStaticMarkup(
    <SettingsScreen app={APP} section="general" actions={NO_ACTIONS} />,
  );
  assertStringIncludes(html, accent(ENGLISH["settings.back" satisfies MessageId]));
  await showLanguage("en", appTranslator, PAGE);
  assertEquals(PAGE.documentElement, { lang: "en", dir: "ltr" });
});
