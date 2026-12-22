/**
 * @module
 * The dialogs, the command palette, the agents' screens and the rest of Settings moved to the
 * catalog (#1057, ADR-0272, ADR-0275) say all their words through it: shown in the accented
 * pseudo-language, none of their English labels is left; text people typed (a board's name, an
 * agent's name) passes through as text, script-shaped or look-alike or not; a count follows the
 * plural rule at 0, 1, 2 and a huge number; and a value that is missing never throws.
 */
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { accent } from "@notorious/i18n";
import { AgentApproval, reachChoices, reachNow } from "../src/agentApproval.tsx";
import { boardDetailLines, BoardDetailsDialog } from "../src/boardDetails.tsx";
import { droppedFile } from "../src/dropFiles.ts";
import { ExportDialog } from "../src/exportDialog.tsx";
import { PaletteDialog } from "../src/commandPaletteView.tsx";
import { appTranslator, showLanguage, translate } from "../src/language.ts";
import { shortcutGroups } from "../src/keyboard/shortcutGroups.ts";
import { ENGLISH, type MessageId } from "../src/messages/english.ts";
import { LAZY_MESSAGES, PLUGIN_SLICE_OWNERS, SLICE_OWNERS } from "../src/messages/lazy.ts";
import { appPaletteSource } from "../src/paletteSources.ts";
import { SettingsScreen, type SettingsSection } from "../src/settingsScreen.tsx";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const PAGE = { documentElement: { lang: "", dir: "" } };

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

const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Planning",
  parent: null,
  index: 0,
  documentId: "01JB8Q00000000000000000BRD",
};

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
 * English. The messages have no arguments, and their English holds no mark HTML escapes.
 */
function assertAccented(html: string, ids: readonly MessageId[]): void {
  for (const id of ids) {
    const english = ENGLISH[id];
    assertStringIncludes(html, escaped(accent(english)), id);
    assertFalse(html.includes(`>${english}<`), `${id} is still English`);
    assertFalse(html.includes(`"${english}"`), `${id} is still English as an attribute`);
  }
}

/**
 * The export dialog on a board with a selection, opened on `format`.
 */
function exportDialog(format: "canvas" | "pdf" | "png", name = "Plan"): ReactNode {
  return (
    <ExportDialog
      name={name}
      folder="C:\\Exports"
      initialFormat={format}
      picture={{ selected: 2 }}
      onExport={() => Promise.resolve({ written: [], folder: "C:\\Exports" })}
      onDone={() => {}}
      onClose={() => {}}
    />
  );
}

Deno.test("the export dialog says nothing in English when the accented language is shown", async () => {
  const pdf = await inLanguage("en-XA", () => renderToStaticMarkup(exportDialog("pdf")));
  assertAccented(pdf, [
    "exportDialog.description",
    "exportDialog.format",
    "exportDialog.kind.pdfDescription",
    "exportDialog.area",
    "exportDialog.area.board",
    "exportDialog.area.selection",
    "exportDialog.look.scale",
    "exportDialog.look.themeScreen",
    "exportDialog.look.backgroundTransparent",
    "exportDialog.file",
  ]);
  const png = await inLanguage("en-XA", () => renderToStaticMarkup(exportDialog("png")));
  assertAccented(png, [
    "exportDialog.comments",
    "exportDialog.kind.picture",
    "exportDialog.area.selection",
  ]);
  const canvas = await inLanguage("en-XA", () => renderToStaticMarkup(exportDialog("canvas")));
  assertAccented(canvas, ["exportDialog.folder"]);
});

Deno.test("the export dialog's board name passes through as text, script-shaped or look-alike", async () => {
  const html = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(exportDialog("canvas", "<script>alert(1)</script> Аlert")),
  );
  assertFalse(html.includes("<script>"), "markup in a name is text");
  assertStringIncludes(html, "&lt;script&gt;alert(1)&lt;/script&gt; Аlert");
});

Deno.test("a PDF counts its pages by the plural rule, at 1, 2 and a huge number", () => {
  const say = (count: number) => translate("exportDialog.estimate.pages", { count });
  assertEquals(say(1), "1 page");
  assertEquals(say(2), "2 pages");
  assertEquals(say(0), "0 pages");
  assertEquals(say(1_000_000_000), "1000000000 pages");
  // A missing value is shown as written, never a crash.
  assert(typeof translate("exportDialog.title") === "string");
});

Deno.test("the agents' dialog says nothing in English when the accented language is shown", async () => {
  const place = { vault: "My vault", board: BOARD, project: null };
  const html = await inLanguage("en-XA", () =>
    renderToStaticMarkup(
      <div>
        <AgentApproval
          request={{ id: "r1", name: "Research agent", status: "waiting" }}
          place={place}
          onAnswer={() => {}}
        />
      </div>,
    ));
  assertAccented(html, [
    "agentApproval.description",
    "agentApproval.allow",
    "agentApproval.reach",
    "agentApproval.reach.vault",
  ]);
  // The agent's own name is theirs, not a message.
  assertStringIncludes(html, "Research agent");
});

Deno.test("an agent's name that holds markup or look-alike letters is shown as text", async () => {
  const html = await inLanguage("en-XA", () =>
    renderToStaticMarkup(
      <AgentApproval
        request={{ id: "r1", name: "<img src=x onerror=alert(1)> Rеsearch", status: "expired" }}
        place={{ vault: "My vault", board: null, project: null }}
        onAnswer={() => {}}
      />,
    ));
  assertFalse(html.includes("<img"), "a name cannot carry markup");
  assertStringIncludes(html, "Rеsearch");
  assertStringIncludes(html, accent(ENGLISH["agentApproval.expiredTitle"]));
});

Deno.test("what an agent can reach is worded by the language shown", async () => {
  const place = { vault: "My vault", board: BOARD, project: null };
  assertEquals(reachNow("read", "V"), "It can read V but not change anything.");
  const accented = await inLanguage("en-XA", () => reachChoices(place).map((c) => c.label));
  assertEquals(accented, [
    accent(ENGLISH["agentApproval.reach.board"]),
    accent(ENGLISH["agentApproval.reach.vault"]),
    accent(ENGLISH["agentApproval.reach.read"]),
  ]);
  assertEquals(reachChoices(place).map((c) => c.label), [
    "This board",
    "The whole vault",
    "Read only",
  ]);
});

Deno.test("Board details says nothing in English when the accented language is shown", async () => {
  const source = {
    name: "Trip budget",
    project: null,
    documentId: null,
    summary: undefined,
    vaultPath: null,
  };
  const html = await inLanguage("en-XA", () =>
    renderToStaticMarkup(
      <BoardDetailsDialog source={source} explorer={null} onClose={() => {}} />,
    ));
  assertAccented(html, [
    "boardDetails.project",
    "boardDetails.noProject",
    "boardDetails.created",
    "boardDetails.lastEdited",
    "boardDetails.notEdited",
    "boardDetails.holds",
    "boardDetails.notCounted",
    "boardDetails.location",
    "boardDetails.notKnown",
  ]);
  const lines = boardDetailLines({ ...source, summary: { blocks: 1, notes: 0, editedAt: null } });
  assertEquals(lines[3]?.value, "1 block, 0 notes");
  const many = boardDetailLines({
    ...source,
    summary: { blocks: 12_000, notes: 2, editedAt: null },
  });
  assertEquals(many[3]?.value, "12,000 blocks, 2 notes");
});

Deno.test("the command palette says nothing in English when the accented language is shown", async () => {
  const source = appPaletteSource(true, () => {}, "windows");
  const html = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<PaletteDialog source={source} />),
  );
  assertAccented(html, ["palette.settings", "palette.settingsHelp"]);
  assertStringIncludes(html, accent(ENGLISH["palette.title"]));
  const empty = await inLanguage(
    "en-XA",
    () =>
      renderToStaticMarkup(<PaletteDialog source={appPaletteSource(false, () => {}, "windows")} />),
  );
  assertAccented(empty, ["palette.noMatch", "palette.empty", "palette.clear"]);
});

Deno.test("Settings' shortcut groups follow the language shown", async () => {
  const titles = await inLanguage("en-XA", () => shortcutGroups().map((group) => group.title));
  assertEquals(titles[0], accent(ENGLISH["settings.shortcuts.general"]));
  assertEquals(shortcutGroups()[0]?.title, "General");
});

Deno.test("the rest of Settings says nothing in English when the accented language is shown", async () => {
  const sections: readonly { section: SettingsSection; ids: readonly MessageId[] }[] = [
    {
      section: "keyboard",
      ids: [
        "settings.spelling.title",
        "settings.singleKeys.title",
        "settings.singleKeys.on",
        "settings.singleKeys.off",
        "settings.shortcuts.heading",
        "settings.shortcuts.search",
      ],
    },
    { section: "agents", ids: ["settings.agents.heading", "settings.section.agents"] },
    {
      section: "vault",
      ids: [
        "settings.vault.heading",
        "settings.vault.name",
        "settings.vault.location",
        "settings.history.title",
      ],
    },
    { section: "about", ids: ["settings.about.version", "settings.about.license"] },
  ];
  for (const { section, ids } of sections) {
    const html = await inLanguage(
      "en-XA",
      () =>
        renderToStaticMarkup(<SettingsScreen app={APP} section={section} actions={NO_ACTIONS} />),
    );
    assertAccented(html, ids);
  }
  // A vault's name is the person's own text.
  const vault = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<SettingsScreen app={APP} section="vault" actions={NO_ACTIONS} />),
  );
  assertStringIncludes(vault, "My vault");
  const none = await inLanguage("en-XA", () =>
    renderToStaticMarkup(
      <SettingsScreen app={{ ...APP, vault: null }} section="agents" actions={NO_ACTIONS} />,
    ));
  assertAccented(none, ["settings.agents.openVault"]);
});

Deno.test("a dropped file's refusal is worded by the language shown, and a name is never translated", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const reasons = (name: string) => {
    const dropped = droppedFile(name, bytes);
    return dropped.kind === "refused" ? dropped.reason : "";
  };
  assertEquals(reasons("a.exe"), "Notorious can't add .exe files yet");
  assertEquals(reasons("a.heic"), "This image format is not supported on this computer");
  assertEquals(reasons("a.txt"), "This file is not text");
  assertEquals(reasons("noextension"), "Notorious can't add files like this yet");
  const accented = await inLanguage("en-XA", () => reasons("a.txt"));
  assertEquals(accented, accent(ENGLISH["dropFiles.notText"]));
  // A look-alike or script-shaped extension is not one: it reads as files like this.
  assertEquals(reasons("a.<script>"), "Notorious can't add files like this yet");
  const empty = droppedFile("a.txt", new Uint8Array());
  assertEquals(empty.kind === "refused" ? empty.reason : "", "This file is empty");
  const long = droppedFile("a.txt", new TextEncoder().encode("x".repeat(2_000_000)));
  assertStringIncludes(long.kind === "refused" ? long.reason : "", "Longer than ");
});

Deno.test("the mirrored pseudo-language writes the page right to left for these screens too", async () => {
  await showLanguage("ar-XB", appTranslator, PAGE);
  try {
    assertEquals(PAGE.documentElement.dir, "rtl");
    const html = renderToStaticMarkup(exportDialog("canvas"));
    assertStringIncludes(html, accent(ENGLISH["exportDialog.format"]));
    const settings = renderToStaticMarkup(
      <SettingsScreen app={APP} section="keyboard" actions={NO_ACTIONS} />,
    );
    assertStringIncludes(settings, accent(ENGLISH["settings.spelling.title"]));
  } finally {
    await showLanguage("en", appTranslator, PAGE);
  }
  assertEquals(PAGE.documentElement.dir, "ltr");
});

Deno.test("every message of the migrated slices is said by one of the files that own it", async () => {
  const source = new URL("../src/", import.meta.url);
  const packages = new URL("../../", import.meta.url);
  for (
    const name of [
      "agents",
      "boardDetails",
      "boardPrompt",
      "exportDialog",
      "fields",
      "palette",
      "shortcuts",
      "templates",
    ] as const
  ) {
    // A plugin package's files say a slice's ids too, while its words are the app's (ADR-0364).
    const files = [
      ...SLICE_OWNERS[name].map((file) => new URL(file, source)),
      ...(PLUGIN_SLICE_OWNERS[name] ?? []).map((file) => new URL(file, packages)),
    ];
    const texts = await Promise.all(files.map((file) => Deno.readTextFile(file)));
    for (const id of Object.keys(LAZY_MESSAGES[name])) {
      assert(texts.some((text) => text.includes(`"${id}"`)), `${name}: ${id} is never said`);
    }
  }
});
