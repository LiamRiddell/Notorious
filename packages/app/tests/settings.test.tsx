import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  exchangeRateLines,
  languageChoice,
  matchingShortcuts,
  SETTINGS_SECTIONS,
  SettingsScreen,
  shownPreferences,
  themeChoice,
} from "../src/settingsScreen.tsx";
import {
  RETENTION_LABELS,
  retentionChoice,
  retentionRefusal,
  shownRetention,
} from "../src/settingsHistory.tsx";
import { shortcutGroups, toolRows } from "../src/keyboard/shortcutGroups.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { KeyMap } from "../src/keyboard/keyMap.ts";
import { RAIL_SLOTS } from "../src/toolSlots.ts";
import type { AppSnapshot } from "../src/types.ts";
import { PROTOTYPE_WORDS } from "#test-kit";
import { AgentAddress } from "../src/onboarding.tsx";
import { translate } from "../src/language.ts";
import type { AppCommandPort } from "../src/plugins/appViews.ts";
import { DEFAULT_RETENTION, RETENTION_CHOICES } from "@notorious/protocol";

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "launcher", theme: "dark" },
  agentEndpoint: "http://127.0.0.1:47321/mcp",
  version: "0.3.0",
};

const ACTIONS = {
  setPreference: () => {},
  agentKeys: NO_AGENT_KEYS,
  forgetVault: () => {},
  setRetention: () => Promise.resolve(),
  choose: () => {},
  back: () => {},
};

/**
 * The sections Settings lists here: Storage is the sync plugin's, which these tests do not compose
 * (ADR-0383), so it is left out and its page shows Labs.
 */
const LISTED = SETTINGS_SECTIONS.filter((section) => section.id !== "storage");

Deno.test("settings: every section renders in both themes, with its sidebar and Back", () => {
  for (const theme of ["light", "dark"]) {
    for (const section of SETTINGS_SECTIONS) {
      const html = renderToStaticMarkup(
        <div data-theme={theme}>
          <SettingsScreen app={APP} section={section.id} actions={ACTIONS} />
        </div>,
      );
      assertStringIncludes(html, "Back");
      for (const item of LISTED) assertStringIncludes(html, translate(item.message));
    }
  }
});

Deno.test("settings: each section shows what it sets", () => {
  const show = (section: (typeof SETTINGS_SECTIONS)[number]["id"], app = APP) =>
    renderToStaticMarkup(<SettingsScreen app={app} section={section} actions={ACTIONS} />);
  assertStringIncludes(show("general"), "Show the vault launcher");
  assertStringIncludes(show("appearance"), "Match system");
  assertStringIncludes(show("keyboard"), "Zoom to fit");
  assertStringIncludes(show("agents"), "http://127.0.0.1:47321/mcp");
  assertStringIncludes(show("vault"), "Remove from this device");
  assertStringIncludes(show("about"), "0.3.0");
  assertStringIncludes(show("vault", { ...APP, vault: null }), "No vault is open");
});

Deno.test("settings: General offers the language, matching the system or each language in itself (#1057)", () => {
  const html = renderToStaticMarkup(
    <SettingsScreen app={APP} section="general" actions={ACTIONS} />,
  );
  assertStringIncludes(html, "Language");
  assertStringIncludes(html, "Match system");
  assertStringIncludes(html, "English");
  // The choice kept is the one checked; an older core that sends none reads as the system.
  const english = renderToStaticMarkup(
    <SettingsScreen
      app={{ ...APP, preferences: { launch: "last", theme: "dark", language: "en" } }}
      section="general"
      actions={ACTIONS}
    />,
  );
  assertStringIncludes(english, "Language");
});

Deno.test("languageChoice: auto or a shipped language, and nothing a control could invent", () => {
  assertEquals(languageChoice("auto"), "auto");
  assertEquals(languageChoice("en"), "en");
  for (const value of ["", "fr", "EN", "en-XA", "ar-XB", ...PROTOTYPE_WORDS]) {
    assertEquals(languageChoice(value), undefined, value);
  }
});

Deno.test("settings: an older core's missing settings read as the defaults", () => {
  const { preferences: _preferences, ...older } = APP;
  assertEquals(shownPreferences(older), { launch: "last", theme: "system" });
  assertEquals(shownPreferences(APP).theme, "dark");
});

Deno.test("themeChoice: light, dark, or the system for anything else", () => {
  assertEquals(themeChoice("light"), "light");
  assertEquals(themeChoice("dark"), "dark");
  for (const value of ["system", "", "__proto__", "Dark"]) {
    assertEquals(themeChoice(value), "system");
  }
});

Deno.test("matchingShortcuts: by name or keys, ignoring case; nothing for a miss", () => {
  assertEquals(matchingShortcuts(""), shortcutGroups());
  const zoom = matchingShortcuts("ZOOM");
  assertEquals(zoom.flatMap((group) => group.rows.map((row) => row.title)), [
    "Zoom to fit",
    "Zoom to selection",
    "Zoom in",
    "Zoom out",
    "Zoom to a level",
  ]);
  assertEquals(matchingShortcuts("ctrl z").flatMap((group) => group.rows.map((row) => row.title)), [
    "Undo",
  ]);
  assertEquals(matchingShortcuts("nothing like this"), []);
  assertEquals(matchingShortcuts("<script>"), []);
});

Deno.test("shortcuts: every board shortcut Settings lists is one the board runs", () => {
  const bound = new Set(APP_KEY_MAP.all().map((key) => APP_KEY_MAP.label(key.command, key.input)));
  for (const group of shortcutGroups()) {
    if (group.title === "General") continue;
    for (const row of group.rows) assert(bound.has(row.keys), `${row.title} (${row.keys})`);
  }
  const titles = shortcutGroups().flatMap((group) => group.rows.map((row) => row.title));
  assertEquals(new Set(titles).size, titles.length, "each shortcut is listed once");
});

Deno.test("shortcuts: a slot whose tools share one face and key is listed once", () => {
  const [select] = RAIL_SLOTS;
  assert(select !== undefined);
  const shared = { ...select, tools: [...select.tools, ...select.tools] };
  // Select and Hand, each once though the slot lists them twice.
  assertEquals(toolRows([shared]).map((row) => row.keys), ["V", "H"]);
  // Two slots with the same words on different keys are both listed.
  const other = { ...select, face: () => ({ icon: "hand", label: "Select", key: "Q" }) };
  const own = { ...select, face: () => ({ icon: "hand", label: "Select", key: "V" }) };
  assertEquals(toolRows([own, other]).map((row) => row.keys), ["V", "Q"]);
  assertEquals(toolRows([]), []);
});

Deno.test("settings: the Keyboard page waits for the board slices its tool rows are worded in", async () => {
  // A session that opens Settings first has only the settings slice, so the tool rows read
  // "slot.select" and "text.name" unless the page waits for these two.
  const read = (name: string) => Deno.readTextFile(new URL(name, import.meta.url));
  const source = await read("../src/settingsScreen.tsx");
  const keyboard = source.slice(
    source.indexOf('case "keyboard":'),
    source.indexOf('case "privacy":'),
  );
  assertStringIncludes(keyboard, "<WithToolWords>");
  const words = await read("../src/keyboard/shortcutWords.tsx");
  assertStringIncludes(words, '<WithMessages slice="boardPanels">');
  assertStringIncludes(words, '<WithMessages slice="blockViews">');
});

Deno.test("shortcuts: an empty key map lists only the rail's tools and Settings", () => {
  const groups = shortcutGroups(new KeyMap([]), RAIL_SLOTS);
  assertEquals(groups.map((group) => group.title), ["General", "Tools"]);
  assertEquals(shortcutGroups(new KeyMap([]), []).map((group) => group.title), ["General"]);
});

Deno.test("settings: the Vault section shows how long the vault keeps every change", () => {
  const show = (app: AppSnapshot) =>
    renderToStaticMarkup(<SettingsScreen app={app} section="vault" actions={ACTIONS} />);
  const html = show(APP);
  assertStringIncludes(html, "Keep every change for");
  for (const choice of RETENTION_CHOICES) assertStringIncludes(html, RETENTION_LABELS[choice]);
  assertStringIncludes(html, "agents cannot change it");
  const vault = APP.vault;
  assert(vault !== null);
  for (const retention of RETENTION_CHOICES) {
    assertStringIncludes(
      show({ ...APP, vault: { ...vault, retention } }),
      RETENTION_LABELS[retention],
    );
  }
  // No vault open: nothing to set.
  assert(!show({ ...APP, vault: null }).includes("Keep every change for"));
});

Deno.test("shownRetention: the vault's own, or the default from an older core", () => {
  assertEquals(shownRetention(null), DEFAULT_RETENTION);
  const vault = APP.vault;
  assert(vault !== null);
  assertEquals(shownRetention(vault), "30d");
  assertEquals(shownRetention({ ...vault, retention: "forever" }), "forever");
  assertEquals(shownRetention({ ...vault, retention: "7d" }), "7d");
});

Deno.test("retentionChoice: only the four choices, never anything else a control sends", () => {
  for (const choice of RETENTION_CHOICES) assertEquals(retentionChoice(choice), choice);
  const refused: unknown[] = [
    "",
    "1d",
    "30",
    "30D",
    " 30d",
    "30d ",
    "3​0d",
    "Forever",
    "x".repeat(100_000),
  ];
  refused.push(null, undefined, 30, {}, ["30d"], "<script>alert(1)</script>", ...PROTOTYPE_WORDS);
  for (const value of refused) assertEquals(retentionChoice(value), null, String(value));
});

Deno.test("retentionRefusal: the core's reason on one line, or a plain sentence without one", () => {
  assertEquals(
    retentionRefusal(new Error("the vault is read-only")),
    "Notorious could not change how long history is kept: the vault is read-only",
  );
  for (const failure of [new Error(""), new Error("   "), "read-only", null, undefined, 3, {}]) {
    assertEquals(retentionRefusal(failure), "Notorious could not change how long history is kept.");
  }
  const long = retentionRefusal(new Error("x".repeat(10_000)));
  assert(long.length < 300);
  assert(long.endsWith("…"));
  // Script-shaped text stays text: React escapes it where it is shown.
  assertStringIncludes(retentionRefusal(new Error("<img src=x onerror=alert(1)>")), "<img");
});

Deno.test("settings: Notes and numbers has the Exchange rates switch, off until turned on", () => {
  const show = (app: AppSnapshot) =>
    renderToStaticMarkup(<SettingsScreen app={app} section="numbers" actions={ACTIONS} />);
  const off = show(APP);
  assertStringIncludes(off, "Exchange rates");
  assertStringIncludes(off, "never goes online for rates");
  assert(!off.includes("Rates for"));
  const on = show({
    ...APP,
    preferences: { launch: "last", theme: "system", exchangeRates: "on" },
    exchangeRates: { day: "2026-10-06", checked: "2026-10-07T08:30:00.000Z", problem: null },
  });
  assertStringIncludes(on, "$100 in GBP");
  assertStringIncludes(on, "October 6, 2026");
  assertStringIncludes(on, "Last checked");
  assert(!on.includes("Last download failed"));
});

Deno.test("settings: Privacy has the Link previews switch, off until turned on, and says who sees what", () => {
  const show = (app: AppSnapshot) =>
    renderToStaticMarkup(<SettingsScreen app={app} section="privacy" actions={ACTIONS} />);
  const off = show(APP);
  assertStringIncludes(off, "Link previews");
  assertStringIncludes(off, "never goes online for a link");
  assertFalse(off.includes("see your network address"));
  const on = show({
    ...APP,
    preferences: { launch: "last", theme: "system", linkPreviews: "on" },
  });
  // On, a link's title, description and picture are fetched once and kept, automatically only for
  // the person's own links (ADR-0433).
  assertStringIncludes(on, "fetches automatically only for links you added");
  assertStringIncludes(on, "press Load preview");
  assertStringIncludes(on, "see your network address");
  assertFalse(on.includes("never goes online for a link"));
  assertStringIncludes(off, 'role="switch"');
});

Deno.test("settings: Privacy has Check for updates, on until turned off, and says what GitHub sees (#1203)", () => {
  const show = (app: AppSnapshot) =>
    renderToStaticMarkup(<SettingsScreen app={app} section="privacy" actions={ACTIONS} />);
  // An older core that sends no such setting reads as the default: on.
  const older = show(APP);
  assertStringIncludes(older, "Check for updates");
  assertStringIncludes(older, "Once a day at most");
  assertStringIncludes(older, "GitHub sees your network address");
  assertEquals(older.match(/role="switch"/g)?.length, 2);
  const off = show({ ...APP, preferences: { launch: "last", theme: "system", updates: "off" } });
  assertStringIncludes(off, "never asks whether a newer version exists");
  assertFalse(off.includes("Once a day at most"));
});

Deno.test("settings: Privacy does not say nothing is fetched while the update check is on, and Clear link previews explains itself in full", () => {
  const commands: AppCommandPort = {
    run: () => Promise.resolve(),
    ask: () => new Promise<never>(() => {}),
  };
  const html = renderToStaticMarkup(
    <SettingsScreen
      app={APP}
      section="privacy"
      actions={{ ...ACTIONS, commands }}
    />,
  );
  // Check for updates is on by default (ADR-0313), so only the link previews wait for a choice.
  assertFalse(html.includes("Nothing is fetched"));
  assertStringIncludes(html, "Link previews stay off until you turn them on");
  // The words about the kept previews are the field's own description, never a clipped hint.
  const kept = html.indexOf("Previews are kept on this device");
  assert(kept > 0, "the words about kept previews are shown");
  assertFalse(html.slice(Math.max(0, kept - 200), kept).includes("nui-field__hint"));
});

Deno.test("settings: Labs does not offer reactions, which this release holds back (ADR-0421)", () => {
  const words = translate("settings.labs.presence.description");
  assertFalse(words.toLowerCase().includes("say something"));
  assertFalse(words.toLowerCase().includes("react"));
  assertStringIncludes(words, "Follow others");
});

Deno.test("settings: Check spelling says what on and off do", () => {
  const show = (app: AppSnapshot) =>
    renderToStaticMarkup(<SettingsScreen app={app} section="keyboard" actions={ACTIONS} />);
  assertStringIncludes(show(APP), "Underlines misspelled words");
  const off = show({ ...APP, preferences: { launch: "last", theme: "system", spelling: "off" } });
  assertStringIncludes(off, "no word is underlined");
  assertFalse(off.includes("Underlines misspelled words"));
});

Deno.test("exchangeRateLines: each part the core sends, and nothing it does not", () => {
  assertEquals(exchangeRateLines(null), []);
  assertEquals(exchangeRateLines({ day: null, checked: null, problem: null }), []);
  const all = exchangeRateLines({
    day: "2026-10-06",
    checked: "2026-10-07T08:30:00.000Z",
    problem: "  The rates service did not answer.  ",
  });
  assertEquals(all.map((line) => line.label), [
    "Rates for",
    "Last checked",
    "Last download failed",
  ]);
  assertEquals(all[0]?.value, "October 6, 2026");
  assertStringIncludes(all[1]?.value ?? "", "2026");
  assertEquals(all[2]?.value, "The rates service did not answer.");
});

Deno.test("exchangeRateLines: hostile or broken parts are left out or cut, never thrown", () => {
  const broken = exchangeRateLines({ day: "2026-13-45", checked: "yesterday", problem: "   " });
  assertEquals(broken, []);
  const long = exchangeRateLines({ day: null, checked: null, problem: "x".repeat(10_000) });
  assertEquals(long[0]?.value.length, 200);
  assert(long[0]?.value.endsWith("…"));
  // Script-shaped text stays text: React escapes it where it is shown.
  const script = "<img src=x onerror=alert(1)>";
  const html = renderToStaticMarkup(
    <SettingsScreen
      app={{ ...APP, exchangeRates: { day: null, checked: null, problem: script } }}
      section="numbers"
      actions={ACTIONS}
    />,
  );
  assert(!html.includes("<img"));
});

Deno.test("settings: Agents with no address says why and what to do, never to look in Settings", () => {
  for (const endpoint of [null, undefined]) {
    const { agentEndpoint: _agentEndpoint, ...rest } = APP;
    const app = endpoint === null ? { ...APP, agentEndpoint: null } : rest;
    const html = renderToStaticMarkup(
      <SettingsScreen app={app} section="agents" actions={ACTIONS} />,
    );
    assertStringIncludes(html, "connect right now");
    assertStringIncludes(html, "another copy of");
    assertStringIncludes(html, "the address shows here");
    assert(!html.includes("appears in Settings"), "the notice points at another place");
  }
  // With an address, the address shows with Copy and no notice.
  const shown = renderToStaticMarkup(
    <SettingsScreen app={APP} section="agents" actions={ACTIONS} />,
  );
  assertStringIncludes(shown, "http://127.0.0.1:47321/mcp");
  assert(!shown.includes("connect right now"));
});

Deno.test("settings: Agents on a port other than the usual one shows the address in use and a calm line (ADR-0684)", () => {
  const app = { ...APP, agentEndpoint: "http://127.0.0.1:47330/mcp", agentEndpointMoved: true };
  const html = renderToStaticMarkup(
    <SettingsScreen app={app} section="agents" actions={ACTIONS} />,
  );
  assertStringIncludes(html, "http://127.0.0.1:47330/mcp");
  assertStringIncludes(html, "Another program is using the usual port");
  assertStringIncludes(html, "An agent you set up earlier needs this new address");
  assert(!html.includes("connect right now"), "the endpoint is open, so no warning");
  assert(!html.includes("47321"), "the usual address is never shown while it is not in use");
  // On the usual port, from an older core that sends no flag, or with a flag that is not true,
  // nothing is said of it.
  const quiet = [{ ...APP }, { ...APP, agentEndpointMoved: false }];
  for (const unmoved of quiet) {
    const shown = renderToStaticMarkup(
      <SettingsScreen app={unmoved} section="agents" actions={ACTIONS} />,
    );
    assertStringIncludes(shown, "http://127.0.0.1:47321/mcp");
    assert(!shown.includes("usual port"), "the usual port needs no line");
  }
  // No address at all says only that, whatever the flag says.
  const none = renderToStaticMarkup(
    <SettingsScreen
      app={{ ...APP, agentEndpoint: null, agentEndpointMoved: true }}
      section="agents"
      actions={ACTIONS}
    />,
  );
  assertStringIncludes(none, "connect right now");
  assert(!none.includes("usual port"));
});

Deno.test("agent address: the moved line is plain text under the address, never markup from the address", () => {
  const hostile = "http://127.0.0.1:1/<img src=x onerror=alert(1)>";
  const html = renderToStaticMarkup(<AgentAddress endpoint={hostile} moved />);
  assert(!html.includes("<img"), "no element made from the address");
  assertStringIncludes(html, "usual port");
  assert(!html.includes('role="alert"'), "a calm line is not announced as an alert");
});

Deno.test("agent address: outside Settings, no address warns why and says where it shows then (#1214)", () => {
  const html = renderToStaticMarkup(<AgentAddress endpoint={null} />);
  assertStringIncludes(html, "connect right now");
  assertStringIncludes(html, "another app is using its port");
  assertStringIncludes(html, "shows in Settings, under Agents");
  assert(!html.includes("once the app is running"), "never that the app is not running");
  // A hostile address is shown as plain text, never as markup.
  const hostile = renderToStaticMarkup(<AgentAddress endpoint="<img src=x onerror=alert(1)>" />);
  assert(!hostile.includes("<img"), "no element made from the address");
});

Deno.test("agent address: Copied only after the copy, and a refusal says what to do (#1198)", () => {
  const endpoint = "http://127.0.0.1:47321/mcp";
  const idle = renderToStaticMarkup(<AgentAddress endpoint={endpoint} />);
  assertStringIncludes(idle, ">Copy<");
  assertFalse(idle.includes("Copied"), "nothing says Copied before a copy");
  assertFalse(idle.includes("Couldn"), "no refusal before a copy");
  const copied = renderToStaticMarkup(<AgentAddress endpoint={endpoint} outcome="copied" />);
  assertStringIncludes(copied, "Copied");
  assertFalse(copied.includes("Couldn"));
  for (const inSettings of [false, true]) {
    const failed = renderToStaticMarkup(
      <AgentAddress endpoint={endpoint} outcome="failed" inSettings={inSettings} />,
    );
    assertStringIncludes(failed, "Couldn&#x27;t copy. Select the address and press Ctrl+C.");
    assertStringIncludes(failed, ">Copy<");
    assertFalse(failed.includes("Copied"), "a refused copy never reads Copied");
    // The address stays on screen to select by hand.
    assertStringIncludes(failed, endpoint);
  }
});

/**
 * The opening tags of the direct children of the first element whose opening tag holds
 * `marker`, read from static markup (React escapes `<` and `>` inside attributes).
 */
function directChildren(html: string, marker: string): string[] {
  const start = html.indexOf(marker);
  assert(start >= 0, `the markup holds ${marker}`);
  const children: string[] = [];
  let depth = 0;
  for (const match of html.slice(html.indexOf(">", start) + 1).matchAll(/<(\/?)[^>]*?(\/?)>/g)) {
    const [tag, closing, selfClosing] = match;
    if (closing === "/") {
      if (depth === 0) break;
      depth -= 1;
      continue;
    }
    if (depth === 0) children.push(tag);
    if (selfClosing !== "/") depth += 1;
  }
  return children;
}

const show = (section: (typeof SETTINGS_SECTIONS)[number]["id"], app: AppSnapshot = APP) =>
  renderToStaticMarkup(<SettingsScreen app={app} section={section} actions={ACTIONS} />);

Deno.test("settings: every page is a column of Sections with no gap of its own (#1178)", () => {
  for (const section of SETTINGS_SECTIONS) {
    const html = show(section.id);
    assertFalse(html.includes("gap-[var(--section-padding)]"), `${section.id} adds no gap`);
    const children = directChildren(html, "data-settings-content");
    assert(children.length > 0, `${section.id} has content`);
    for (const child of children) {
      // A hidden heading among the Sections would make the first one keep its padding.
      assertStringIncludes(child, 'class="nui-section"', `${section.id}: ${child}`);
    }
  }
});

Deno.test("settings: hidden headings sit outside the column or inside a Section (#1178)", () => {
  for (const section of ["agents", "vault", "keyboard"] as const) {
    const html = show(section);
    const column = html.slice(html.indexOf("data-settings-content"));
    // Every sr-only heading in the column is inside a Section's content.
    for (const match of column.matchAll(/<h2 class="sr-only">/g)) {
      const before = column.slice(0, match.index);
      assert(before.lastIndexOf("nui-section__content") > before.lastIndexOf("</section>"));
    }
  }
  assertStringIncludes(show("agents"), '<h2 class="sr-only">Your agents</h2><div data-settings');
  // With no vault open, no heading names a vault that is not there.
  const none = show("vault", { ...APP, vault: null });
  assertFalse(none.includes('class="sr-only"'));
  assertEquals(directChildren(none, "data-settings-content").length, 1);
});

Deno.test("settings: lists, empty lines and the Remove action start on the column's edge (#1188)", () => {
  for (const section of ["agents", "vault", "keyboard"] as const) {
    for (const list of show(section).matchAll(/<ul class="nui-list"[^>]*>/g)) {
      assertStringIncludes(list[0], 'data-flush="true"', `${section}: ${list[0]}`);
    }
  }
  const vault = show("vault");
  const remove = vault.match(/<button[^>]*>(?:(?!<\/button>).)*Remove from this device/);
  assert(remove !== null, "the Remove action is there");
  assertStringIncludes(remove[0], 'data-variant="outline"');
  // Name stacks its label over its value, as Location does.
  assertFalse(vault.includes("nui-property-row"), "no label-left, value-right row");
  for (const label of ["Name", "Location"]) {
    const field = vault.match(
      new RegExp(`<div class="nui-field"[^>]*>(?:(?!<div class="nui-field").)*>${label}<`),
    );
    assert(field !== null, `${label} is a Field`);
    assertStringIncludes(field[0], 'data-orientation="vertical"');
  }
});

Deno.test("settings: a hostile vault name stays text and keeps the column (#1188)", () => {
  const names = [
    "<script>alert(1)</script>",
    "x".repeat(10_000),
    "My vau\u200Blt",
    "\u202Eevil",
    ...PROTOTYPE_WORDS,
  ];
  for (const name of names) {
    const vault = { id: "01JB8Q00000000000000000VLT", name, path: "C:\Vaults\v" };
    const html = show("vault", { ...APP, vault });
    assertFalse(html.includes("<script>"), "no element made from the name");
    for (const child of directChildren(html, "data-settings-content")) {
      assertStringIncludes(child, 'class="nui-section"');
    }
    // A name with no spaces wraps instead of widening the column.
    assertStringIncludes(html, "[overflow-wrap:anywhere]");
  }
});

Deno.test("settings: More contrast and Precise selection are switches in Appearance, with the menu's Accessibility group, each saying what on and off do (#2964, #2965)", () => {
  const show = (app: AppSnapshot, section: "appearance" | "keyboard") =>
    renderToStaticMarkup(<SettingsScreen app={app} section={section} actions={ACTIONS} />);
  // A core that sends neither reads as off: the switch is not checked, and the off words show.
  const appearance = show(APP, "appearance");
  assertStringIncludes(appearance, "More contrast");
  assertStringIncludes(appearance, "follows Windows&#x27;s contrast setting");
  assertStringIncludes(appearance, "Precise selection");
  assertStringIncludes(appearance, "a marquee takes every block it touches");
  assertFalse(show(APP, "keyboard").includes("Precise selection"));
  // Kept on, each says what on does.
  const kept = {
    ...APP,
    preferences: { launch: "last", theme: "system", contrast: "on", precise: "on" },
  } as const;
  assertStringIncludes(show(kept, "appearance"), "stronger in light and dark");
  assertStringIncludes(show(kept, "appearance"), "at least 90 percent of it is inside");
  assertFalse(show(kept, "appearance").includes("every block it touches"));
});

Deno.test("settings: in a narrow window the sections are a drawer the page's menu button opens (#3310)", () => {
  const html = renderToStaticMarkup(
    <SettingsScreen app={APP} section="general" actions={ACTIONS} />,
  );
  // The sidebar is the drawer's: it has its id, is shut as the screen draws, and no section is lost.
  assertStringIncludes(html, 'id="settings-sidebar"');
  assertFalse(html.includes('data-open="true"'), "the drawer starts shut");
  // The page's menu button names the drawer and says it is closed.
  const menu = html.match(/<button[^>]*aria-controls="settings-sidebar"[^>]*>/);
  assert(menu !== null, "the page draws a button that controls the sidebar");
  assertStringIncludes(menu[0], 'aria-expanded="false"');
  // The workspace is the drawer's positioning parent.
  assertStringIncludes(html, 'class="nui-workspace relative"');
  for (const item of LISTED) assertStringIncludes(html, translate(item.message));
});
