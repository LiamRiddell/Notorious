/**
 * @module
 * The board's panels and chrome moved to the message catalog (#1057, ADR-0272, ADR-0275) say all
 * their words through it: shown in the accented pseudo-language, none of their English labels is
 * left; text people typed (a name, a query) passes through as text, script-shaped or look-alike or
 * not; a count follows the plural rule at 0, 1, 2 and a huge number; a value that is missing never
 * throws; and in English each sentence reads byte for byte as the code wrote it before.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { accent } from "@notorious/i18n";
import { readOnlyWords } from "../src/boardAccess.ts";
import { ActivityBody } from "../src/boardPanel.tsx";
import { SkipToBoard } from "../src/boardStop.tsx";
import { ZoomCard } from "../src/boardChrome.tsx";
import { bulkStatus } from "../src/railBulk.tsx";
import { contrastWarning } from "../src/contrastChecks.ts";
import { CROP_PRESETS } from "../src/cropGeometry.ts";
import { findCount, findNote } from "../src/findBar.tsx";
import { appTranslator, showLanguage, translate } from "../src/language.ts";
import { LINE_PRESETS } from "../src/linePresets.ts";
import { ENGLISH, type MessageId } from "../src/messages/english.ts";
import { LAZY_MESSAGES, PLUGIN_SLICE_OWNERS, SLICE_OWNERS } from "../src/messages/lazy.ts";
import { PeopleBar } from "../src/peopleBar.tsx";
import { ownLabel, personDescription, personLabel, personName } from "../src/peopleRoster.ts";
import { ToolsPanel } from "../src/toolsPanel.tsx";
import { COMMENT_SLOT, SELECT_SLOT } from "../src/toolSlots.ts";
import { ZoomMenu } from "../src/zoomMenu.tsx";
import type { PresenceEntry } from "../src/types.ts";

const PAGE = { documentElement: { lang: "", dir: "" } };

/**
 * Runs `run` with the page showing `code`, and back in English after.
 */
async function inLanguage<Result>(code: string, run: () => Result): Promise<Result> {
  await showLanguage(code, appTranslator, PAGE);
  try {
    return run();
  } finally {
    await showLanguage("en", appTranslator, PAGE);
  }
}

/**
 * `text` as React writes it into HTML.
 */
function escaped(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
}

/**
 * Asserts that `html` holds each message as the accented language writes it and none of it in
 * English. The messages have no arguments.
 */
function assertAccented(html: string, ids: readonly MessageId[]): void {
  for (const id of ids) {
    const english = ENGLISH[id];
    assertStringIncludes(html, escaped(accent(english)), id);
    assertFalse(html.includes(`>${escaped(english)}<`), `${id} is still English`);
    assertFalse(html.includes(`"${escaped(english)}"`), `${id} is still English as an attribute`);
  }
}

/**
 * Someone on the board.
 */
function peer(session: string, name: string, kind: "person" | "agent" = "person"): PresenceEntry {
  return { session, name, kind, cursor: null, selection: [] };
}

const HOSTILE_NAMES = [
  "<script>alert(1)</script>",
  "Rеsearch",
  "__proto__",
  "constructor",
  "{count, plural, other {#}}",
  "a".repeat(5_000),
];

Deno.test("the slice is owned by the panels and chrome, and every message is said by one of them", async () => {
  const owners = SLICE_OWNERS.boardPanels;
  assert(owners.includes("boardScreen/boardScreen.tsx"), "the board screen waits for the slice");
  const source = new URL("../src/", import.meta.url);
  // A plugin package's view drawn on the board says the slice's words too (ADR-0364).
  const packages = new URL("../../", import.meta.url);
  const files = [
    ...owners.map((owner) => new URL(owner, source)),
    ...(PLUGIN_SLICE_OWNERS.boardPanels ?? []).map((owner) => new URL(owner, packages)),
  ];
  const texts = await Promise.all(files.map((file) => Deno.readTextFile(file)));
  for (const id of Object.keys(LAZY_MESSAGES.boardPanels)) {
    const said = texts.some((text) => text.includes(`"${id}"`));
    assert(said, `${id} is not said by any file of the slice`);
  }
});

Deno.test("the panels and the chrome say nothing in English when the accented language is shown", async () => {
  // The Frames panel is the frames plugin's, and its own test reads its words (ADR-0399).
  const html = await inLanguage("en-XA", () =>
    renderToStaticMarkup(
      <div>
        <ToolsPanel slots={[]} pinned={[]} run={() => {}} />
        <SkipToBoard onSkip={() => {}} />
        <PeopleBar peers={[peer("s1", "Ayo")]} own={null} run={() => {}} />
      </div>,
    ));
  assertAccented(html, [
    "tls.more",
    "tls.reset",
    "tls.search",
    "tls.noMatch",
    "stp.skip",
    "pbar.people",
  ]);
});

Deno.test("the activity view says nothing in English in the accented language", async () => {
  const none = {
    standing: "failed",
    entries: [],
    threads: [],
    problem: null,
    earlier: "none",
  } as const;
  const feed = {
    decide: () => Promise.resolve(null),
    refresh: () => Promise.resolve(),
    readEarlier: () => Promise.resolve(),
  };
  const html = await inLanguage("en-XA", () =>
    renderToStaticMarkup(
      <div>
        <ActivityBody state={{ ...none }} feed={feed} controller={null} />
      </div>,
    ));
  assertAccented(html, ["rec.actFail", "rec.tryAgain"]);
});

Deno.test("the zoom card and its menu say nothing in English in the accented language", async () => {
  const html = await inLanguage("en-XA", () =>
    renderToStaticMarkup(
      <div>
        <ZoomCard percent={150} minimap={false} run={() => {}} map={null} />
        <ZoomMenu
          percent={100}
          run={() => {}}
          selected
          startView
          opener={null}
          onClose={() => {}}
        />
      </div>,
    ));
  assertAccented(html, ["chr.controls", "zm.level", "zm.fit"]);
  assertStringIncludes(html, escaped(accent(ENGLISH["zm.home"])));
});

Deno.test("the mirrored pseudo-language writes the page right to left for these screens too", async () => {
  await showLanguage("ar-XB", appTranslator, PAGE);
  try {
    assertEquals(PAGE.documentElement.dir, "rtl");
    const html = renderToStaticMarkup(<SkipToBoard onSkip={() => {}} />);
    assertStringIncludes(html, escaped(accent(ENGLISH["stp.skip"])));
  } finally {
    await showLanguage("en", appTranslator, PAGE);
  }
  assertEquals(PAGE.documentElement.dir, "ltr");
});

Deno.test("English reads as the code wrote it before the move", () => {
  assertEquals(
    readOnlyWords("vault_moved", "My vault").title,
    "Read-only: can't reach My vault",
  );
  assertEquals(
    readOnlyWords("folder_read_only", "D:\Vault").refusal,
    "Read-only: Notorious can't write to D:\Vault",
  );
  assertEquals(personLabel(peer("s", "Ayo", "agent"), true), "Ayo, agent, idle");
  assertEquals(personLabel(peer("s", "Ayo"), false), "Ayo");
  assertEquals(personDescription(peer("s", "Ayo", "agent"), true), "Agent, idle");
  assertEquals(personDescription(peer("s", "Ayo"), false), "Person");
  assertEquals(ownLabel("Ayo"), "Ayo (you)");
  assertEquals(personName("\u0000"), "Someone");
  assertEquals(LINE_PRESETS.map((preset) => preset.label), [
    "Line",
    "Arrow",
    "Elbow arrow",
    "Curved arrow",
    "Divider",
  ]);
  assertEquals(CROP_PRESETS[0].label, "Free");
  assertEquals(SELECT_SLOT.face("hand").label, "Hand");
  assertEquals(COMMENT_SLOT.face("comment").label, "Comment");
  assertEquals(contrastWarning("textColor", "red", [], null), null);
  assertEquals(bulkStatus(0).text, "Press Enter for each new sticky");
  assertEquals(bulkStatus(1).text, "1 sticky");
  assertEquals(bulkStatus(2).text, "2 stickies");
});

Deno.test("a count follows the plural rule at 0, 1, 2 and a huge number", () => {
  // The comments and voting plugins' counts are checked in their packages (ADR-0401).
  assertEquals(
    translate("pic.tooMany", { count: 50 }),
    "Notorious adds at most 50 files at a time",
  );
  assertEquals(
    translate("pic.tooMany", { count: 1 }),
    "Notorious adds at most 1 file at a time",
  );
  const results = (count: number, more: "yes" | "no") => translate("fnd.results", { count, more });
  assertEquals(results(1, "no"), "1 result");
  assertEquals(results(1, "yes"), "1+ results");
  assertEquals(results(0, "no"), "0 results");
  assertEquals(results(2, "no"), "2 results");
  assertEquals(
    translate("fnd.position", { current: 3, count: 12, more: "yes" }),
    "3 of 12+",
  );
  assertEquals(translate("blk.count", { count: 0 }), "0 stickies");
});

Deno.test("names that look like markup, braces or other letters pass through as text", async () => {
  for (const name of HOSTILE_NAMES) {
    // Messages never read a value as message syntax.
    assertStringIncludes(translate("ro.moved.title", { vault: name }), name);
    assertStringIncludes(translate("stp.label", { name }), name);
    assertStringIncludes(personLabel(peer("s", name), false), personName(name));
    // Drawn as markup, a name stays text.
    const html = await inLanguage(
      "en-XA",
      () =>
        renderToStaticMarkup(<PeopleBar peers={[peer("s1", name)]} own={null} run={() => {}} />),
    );
    assertFalse(html.includes("<script>"), "a name cannot carry markup");
  }
});

Deno.test("a missing value is shown as written, never a crash", () => {
  assert(typeof translate("fnd.results") === "string");
  assert(typeof translate("con.warning", { light: "1.0:1" }) === "string");
});

Deno.test("the find notes read as before (the comment pins' are the comments plugin's)", () => {
  assertEquals(
    findNote({
      query: "",
      matches: [],
      total: 0,
      current: null,
      searching: false,
      indexing: true,
      savedIndexOff: false,
      filter: "all",
      replacing: false,
      replacement: "",
      matchCase: false,
      wholeWord: false,
      outcome: null,
      replacingNow: false,
      opened: 0,
    }),
    "Still indexing: results may be incomplete",
  );
  assertEquals(
    findCount({
      query: "x",
      matches: [],
      total: 0,
      current: null,
      searching: false,
      indexing: false,
      savedIndexOff: false,
      filter: "all",
      replacing: false,
      replacement: "",
      matchCase: false,
      wholeWord: false,
      outcome: null,
      replacingNow: false,
      opened: 0,
    }),
    "No results",
  );
});
