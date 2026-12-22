/**
 * @module
 * The block views moved to the catalog (#1057, ADR-0272, ADR-0275) say all their words through
 * it: shown in the accented pseudo-language, no label of a kind's toolbar, tool, menu row, card or
 * field is left in English; a view built once, when its module loads, still reads the language
 * shown when it is asked; text people typed (a board's name, an author, a kind's noun) passes
 * through as text however it is shaped; a count follows the plural rule at 0, 1, 2 and a huge
 * number; and the mirrored pseudo-language writes the page right to left.
 */
import { stickyFieldBehaviors } from "#sticky-page";
import "./strokeStandIn.ts";
import {
  assert,
  assertEquals,
  assertFalse,
  assertNotEquals,
  assertStringIncludes,
} from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { type SceneBlock, type SceneLink } from "@notorious/canvas";
import {
  DELETED_BOARD_TEXT,
  MISSING_BOARD_TEXT,
  NO_STYLE,
  SELF_LINK_TEXT,
  UNNAMED_BOARD_TEXT,
} from "@notorious/model/blocks";
import { accent } from "@notorious/i18n";
import { BoardLinkCard } from "../src/blocks/boardLink/card.tsx";
import { LINK_SECTION, linkRows, openRefusal, STATE_WORDS } from "../src/blocks/boardLink/rows.ts";
import { BOARD_LINK_MAKES, BOARD_LINK_VIEW } from "../src/blocks/boardLink/view.ts";
import { detailsMenuRow, stampTime, unknownTime } from "../src/blocks/detailRows.ts";
import { EditorUnavailable } from "../src/blocks/shared/lazyEditor.tsx";
import { FailedCard, FallbackCard } from "../src/blocks/fallbackCard.tsx";
import { foldRows } from "../src/blocks/foldRows.ts";
import "./frameStandIns.ts";
import {
  LINK_CARD_VIEW,
  OPEN_LINK_SECTION,
  PLAY_SECTION,
  VIEW_SECTION,
} from "../src/blocks/linkCard/view.ts";
import { NOTE_VIEW } from "../src/blocks/note/view.ts";
import { viewsInOrder } from "../src/blocks/registry.ts";
import type { MakeRow, MenuRow, SceneBlock as ViewBlock } from "../src/blocks/shared/contract.ts";
import { bodyField, titleField } from "../src/blocks/shared/fieldBehaviors.ts";
import { editRow, keptRows } from "../src/blocks/shared/plainInstance.ts";
import { TagChips } from "../src/blocks/shared/tagChips.tsx";
import { worded } from "../src/blocks/shared/worded.ts";
import { similarItems, similarRow } from "../src/blocks/similarRows.ts";
import { TextCard } from "../src/blocks/text/card.tsx";
import { appTranslator, showLanguage, translate } from "../src/language.ts";
import { ENGLISH, type MessageId } from "../src/messages/english.ts";
import { LAZY_MESSAGES, PLUGIN_SLICE_OWNERS, SLICE_OWNERS } from "../src/messages/lazy.ts";
import { RAIL_SLOTS } from "../src/toolSlots.ts";

const PAGE = { documentElement: { lang: "", dir: "" } };

/**
 * Whether `id` is the id of an English message.
 */
function isMessageId(id: string): id is MessageId {
  return Object.hasOwn(ENGLISH, id);
}

const VIEW_IDS = Object.keys(LAZY_MESSAGES.blockViews).filter(isMessageId);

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
 * A block of `kind` with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "kind">): SceneBlock {
  return {
    id: "b1",
    x: 0,
    y: 0,
    w: 320,
    h: 220,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * A board link card in `state`, named `name`.
 */
function linkCard(state: SceneLink["state"], name = "Budget"): SceneBlock {
  return block({
    kind: "boardLink",
    target: "01JB8Q00000000000000000BGT",
    link: { state, name, project: null, preview: null },
  });
}

/**
 * `text` as React writes it into HTML.
 */
function escaped(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
}

/**
 * The messages of the slice whose English has no argument, by id.
 */
function plainMessages(): MessageId[] {
  return VIEW_IDS.filter((id) => !ENGLISH[id].includes("{"));
}

Deno.test("every message of the block views is in the slice, owned, and says something in English", () => {
  assert(VIEW_IDS.length > 60);
  for (const id of VIEW_IDS) {
    assertNotEquals(ENGLISH[id].trim(), "", id);
    // A noun is chosen by the kind it is given, so it is read with one (package codes test).
    if (id.startsWith("kindNoun.")) continue;
    assertEquals(translate(id).includes("{"), ENGLISH[id].includes("{") ? true : false, id);
  }
});

Deno.test("every message is said by one of the files that own the slice", async () => {
  const source = new URL("../src/", import.meta.url);
  // A plugin package's kind view says the slice's words too (ADR-0364 addendum).
  const packages = new URL("../../", import.meta.url);
  const files = [
    ...SLICE_OWNERS.blockViews.map((file) => new URL(file, source)),
    ...(PLUGIN_SLICE_OWNERS.blockViews ?? []).map((file) => new URL(file, packages)),
  ];
  const texts = await Promise.all(files.map((file) => Deno.readTextFile(file)));
  for (const id of VIEW_IDS) {
    assert(texts.some((text) => text.includes(`"${id}"`)), `${id} is never said`);
  }
});

Deno.test("the accented language changes every message without an argument", async () => {
  await inLanguage("en-XA", () => {
    for (const id of plainMessages()) {
      assertEquals(translate(id), accent(ENGLISH[id]), id);
      assertNotEquals(translate(id), id);
    }
  });
});

Deno.test("the block views' English words are the ones the model keeps for the canvas", () => {
  assertEquals(translate(STATE_WORDS.deleted), DELETED_BOARD_TEXT);
  assertEquals(translate(STATE_WORDS.missing), MISSING_BOARD_TEXT);
  assertEquals(translate(STATE_WORDS.self), SELF_LINK_TEXT);
  assertEquals(translate("boardLink.unnamed"), UNNAMED_BOARD_TEXT);
});

Deno.test("toolbars of the block views are built once and still read the language shown", async () => {
  const expected: [typeof LINK_SECTION, string[]][] = [
    [LINK_SECTION, ["Open board", "Change board"]],
    [VIEW_SECTION, ["View as"]],
    [PLAY_SECTION, ["Play"]],
    [OPEN_LINK_SECTION, ["Open link"]],
  ];
  for (const [section, english] of expected) {
    const labels = () => section.controls.map((control) => control.label);
    assertEquals(labels(), english, section.id);
    assertEquals(await inLanguage("en-XA", labels), english.map(accent), section.id);
  }
});

Deno.test("the choices of View as read the language shown", async () => {
  const choices = VIEW_SECTION.controls.flatMap((control) =>
    "choices" in control.action ? control.action.choices : []
  );
  assertEquals(choices.map((choice) => choice.label), ["Card", "Embed"]);
  const accented = await inLanguage("en-XA", () => choices.map((choice) => choice.label));
  assertEquals(accented, [accent("Card"), accent("Embed")]);
});

Deno.test("tools and ways to make a block read the language shown, on the rail too", async () => {
  const words = () => ({
    tools: viewsInOrder().flatMap((view) => view.tool === null ? [] : [view.tool.label]),
    makes: BOARD_LINK_MAKES.flatMap((row) => [row.label, row.description]),
    bulk: RAIL_SLOTS.flatMap((slot) => slot.bulk === undefined ? [] : [slot.bulk]),
    smart: RAIL_SLOTS.flatMap((slot) => slot.smart === undefined ? [] : [slot.smart]),
    library: RAIL_SLOTS.flatMap((slot) => slot.library === undefined ? [] : [slot.library]),
  });
  const english = words();
  assertEquals(english.bulk, ["Bulk mode"]);
  assertEquals(english.smart, ["Smart drawing"]);
  // The Shapes slot's More shapes is the shapes plugin's, on a page composed with it.
  assertEquals(english.library, []);
  assert(english.tools.includes("Sticky note") && english.tools.includes("Pen"));
  assert(english.makes.includes("Link a board"));
  const accented = await inLanguage("en-XA", words);
  assertEquals(accented.bulk, [accent("Bulk mode")]);
  assertEquals(accented.smart, [accent("Smart drawing")]);
  assertEquals(accented.makes[0], accent("New sub board"));
  for (const label of ["Note", "Sticky note", "Frame", "Pen"]) {
    assert(accented.tools.includes(accent(label)), label);
    assertFalse(accented.tools.includes(label), `${label} is still English`);
  }
  assertEquals(NOTE_VIEW.tool?.label, "Note", "English again after");
});

Deno.test("menu rows say their words in the language shown", async () => {
  const rows = (): MenuRow[] => {
    const open = linkRows([linkCard("deleted")]);
    return [...open, editRow({ edit: { entry: "select-all" } })];
  };
  assertEquals(rows().map((row) => row.label), [
    "Open board",
    "Restore board",
    "Change board",
    "Edit",
  ]);
  const accented = await inLanguage("en-XA", () => rows().map((row) => row.label));
  assertEquals(
    accented.map((label) => label),
    [
      "Open board",
      "Restore board",
      "Change board",
      "Edit",
    ].map(accent),
  );
  const reason = await inLanguage("en-XA", () => linkRows([linkCard("self")])[0]?.disabled);
  assertEquals(reason, accent("Links to this board, which is open"));
  assertEquals(openRefusal(linkCard("deleted")), "This board was deleted. Restore it first");
  assertEquals(openRefusal(linkCard("ok")), null);
});

Deno.test("Select similar, the fold rows and Info say their words in the language shown", async () => {
  const stickies = [block({ kind: "sticky", style: { ...NO_STYLE, fill: "light_yellow" } })];
  const words = () => {
    const similar = similarRow(stickies)?.label;
    const kinds = similarItems(stickies).map((row) => row.label);
    const folds = foldRows([block({ kind: "shape", folded: true })], () => true).map((row) =>
      row.label
    );
    const info = detailsMenuRow(stickies);
    const items = info !== null && "items" in info.does
      ? info.does.items.map((row) => row.label)
      : [];
    return { similar, kinds, folds, info: info?.label, items };
  };
  const english = words();
  assertEquals(english.similar, "Select similar");
  assertEquals(english.kinds[0], "All stickies");
  assertEquals(english.folds, ["Expand flow"]);
  assertEquals(english.info, "Info");
  assertEquals(english.items, ["Created by Unknown", "Last edited by Unknown", "Copy id"]);
  const accented = await inLanguage("en-XA", words);
  assertEquals(accented.similar, accent("Select similar"));
  assertStringIncludes(accented.kinds[0] ?? "", accent("All "));
  assertStringIncludes(
    accented.kinds[0] ?? "",
    accent("stickies"),
    "the noun is a catalog message",
  );
  assertEquals(accented.folds, [accent("Expand flow")]);
  assertEquals(accented.info, accent("Info"));
  assertStringIncludes(accented.items[0] ?? "", accent("Created by "));
  assertEquals(accented.items[2], accent("Copy id"));
});

Deno.test("Info counts its blocks by the plural rule at 0, 1, 2 and a huge number", async () => {
  const expected: [number, string][] = [
    [0, "0 blocks"],
    [1, "1 block"],
    [2, "2 blocks"],
    [1_000_000_000, "1,000,000,000 blocks"],
  ];
  for (const [count, text] of expected) {
    assertEquals(translate("info.blocks", { count }), text, String(count));
  }
  const many = Array.from({ length: 3 }, (_, index) => block({ kind: "note", id: `n${index}` }));
  assertEquals(detailsMenuRow(many)?.label, "Info");
  const info = detailsMenuRow(many);
  const counted = info !== null && "items" in info.does ? info.does.items[0]?.label : "";
  assertEquals(counted, "3 blocks");
  const accented = await inLanguage("en-XA", () => translate("info.blocks", { count: 1 }));
  assertStringIncludes(accented, accent("block"));
});

Deno.test("Info reads a time that is no date and an author shaped like script as text", async () => {
  assertEquals(stampTime(Number.NaN), "Time unknown");
  assertEquals(await inLanguage("en-XA", () => stampTime(Number.NaN)), accent("Time unknown"));
  assertEquals(await inLanguage("en-XA", unknownTime), accent("Time unknown"));
  const stamped: ViewBlock = block({
    kind: "note",
    created: { kind: "person", name: "<script>alert(1)</script>", at: 0 },
  });
  const info = await inLanguage("en-XA", () => detailsMenuRow([stamped]));
  const created = info !== null && "items" in info.does ? info.does.items[0]?.label : "";
  assertStringIncludes(created ?? "", "<script>alert(1)</script>");
  assertStringIncludes(created ?? "", accent("Created by "));
});

Deno.test("the board link card says its states, buttons and label in the accented language", async () => {
  const html = (state: SceneLink["state"], name?: string) =>
    renderToStaticMarkup(<BoardLinkCard block={linkCard(state, name)} results={[]} />);
  const deleted = await inLanguage("en-XA", () => html("deleted"));
  assertStringIncludes(deleted, escaped(accent("This board was deleted")));
  assertStringIncludes(deleted, escaped(accent("Restore")));
  assertFalse(deleted.includes(">Restore<"), "Restore is not English");
  const missing = await inLanguage("en-XA", () => html("missing"));
  assertStringIncludes(missing, escaped(accent("Board not found")));
  assertStringIncludes(missing, escaped(accent("Change board")));
  assertStringIncludes(missing, escaped(accent("Delete")));
  const self = await inLanguage("en-XA", () => html("self"));
  assertStringIncludes(self, escaped(accent("Links to this board")));
  const unnamed = await inLanguage("en-XA", () => html("ok", ""));
  assertStringIncludes(unnamed, escaped(accent("Untitled board")));
  const named = await inLanguage("en-XA", () => html("ok", "Budget"));
  assertStringIncludes(named, escaped(accent("Board link: ")));
  assertStringIncludes(named, "Budget");
  assertEquals(
    renderToStaticMarkup(<BoardLinkCard block={block({ kind: "boardLink" })} results={[]} />)
      .includes('aria-label="A link to another board"'),
    true,
  );
});

Deno.test("a board's name is text, script-shaped or look-alike, in every language", async () => {
  for (const name of ["<script>alert(1)</script>", "‮gnp.exe", "Budgеt", "{name}", "'{'"]) {
    const html = await inLanguage(
      "en-XA",
      () => renderToStaticMarkup(<BoardLinkCard block={linkCard("ok", name)} results={[]} />),
    );
    assertFalse(html.includes("<script>"), name);
    assertStringIncludes(html, escaped(name));
  }
});

Deno.test("the failed card names a kind that is hostile or missing without a crash", async () => {
  for (const noun of ["note", "<script>alert(1)</script>", ...PROTOTYPE_WORDS, "", ...TEXT_EDGES]) {
    const html = renderToStaticMarkup(<FailedCard block={block({ kind: "note" })} noun={noun} />);
    assertFalse(html.includes("<script>"), JSON.stringify(noun));
    assertStringIncludes(html, "could not be shown");
  }
  const accented = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<FailedCard block={block({ kind: "note" })} noun="note" />),
  );
  assertStringIncludes(accented, escaped(accent("This ")));
  assertStringIncludes(accented, escaped(accent(" could not be shown")));
  assertStringIncludes(accented, escaped(accent("Reload block")));
  const fallback = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<FallbackCard block={block({ kind: "hologram" })} results={[]} />),
  );
  assertStringIncludes(fallback, escaped(accent("A block this version of Notorious cannot show")));
});

Deno.test("the notice for an editor that did not load says its words in the accented language", async () => {
  const html = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<EditorUnavailable card={<p>card</p>} retry={() => {}} />),
  );
  for (
    const english of [
      "Editing could not start",
      "Try again",
      "The editor did not load. The text is safe on the board.",
    ]
  ) {
    assertStringIncludes(html, escaped(accent(english)));
    assertFalse(html.includes(`>${english}<`), english);
  }
});

Deno.test("tag chips, a text block's hint and a shape's label are in the accented language", async () => {
  const chips = await inLanguage(
    "en-XA",
    () =>
      renderToStaticMarkup(
        <TagChips chips={[{ id: "t1", name: "<b>Urgent</b>", color: "red" }]} />,
      ),
  );
  assertStringIncludes(chips, `aria-label="${accent("Tags")}"`);
  assertStringIncludes(chips, "&lt;b&gt;Urgent&lt;/b&gt;");
  const text = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<TextCard block={block({ kind: "textBlock" })} results={[]} />),
  );
  assertStringIncludes(text, escaped(accent("Type something")));
});

Deno.test("fields made once read their label and placeholder in the language shown", async () => {
  const sticky = stickyFieldBehaviors();
  assertEquals(sticky.map((field) => field.label), ["Sticky title", "Sticky text", "Sticky text"]);
  assertEquals(sticky[0]?.placeholder, "Title");
  const plain = () => bodyField("text.label", "");
  assertEquals(plain().placeholder, "");
  const accented = await inLanguage("en-XA", () => ({
    labels: sticky.map((field) => field.label),
    hint: sticky[0]?.placeholder,
    none: plain().placeholder,
  }));
  assertEquals(accented.labels, ["Sticky title", "Sticky text", "Sticky text"].map(accent));
  assertEquals(accented.hint, accent("Title"));
  assertEquals(accented.none, "", "a field with no placeholder stays empty");
  // A field made here, with the words of an id and of none.
  const made = bodyField("note.textLabel", "", { tab: "indent" });
  assertEquals([made.label, made.placeholder, made.tab], ["Note text", "", "indent"]);
  assertEquals(titleField("", "").label, "");
  assertEquals(await inLanguage("en-XA", () => made.label), accent("Note text"));
});

Deno.test("words given to a view's parts are read when asked and cannot be changed after", async () => {
  const part = worded<MakeRow>("boardMenu.board", {
    id: "pen",
    icon: "pen",
    command: "app.image.open",
    get description() {
      return translate("settings.title");
    },
  });
  assertEquals(part.label, "Board");
  assert(Object.isFrozen(part));
  assertEquals(await inLanguage("en-XA", () => part.label), accent("Board"));
  assertEquals(await inLanguage("en-XA", () => part.description), accent("Settings"));
  assertEquals(Object.keys(part).sort(), ["command", "description", "icon", "id", "label"]);
  const both = part;
  assertEquals([both.label, both.description], ["Board", "Settings"]);
  assertEquals(JSON.parse(JSON.stringify(both)).label, "Board", "plain data to every reader");
});

Deno.test("menu rows kept for a selection renew with the language and stay the same array otherwise", async () => {
  let reads = 0;
  const kept = keptRows(() => {
    reads++;
    const row: MenuRow = {
      id: "r",
      label: translate("boardMenu.board"),
      does: { command: "app.selection.copy_id", input: {} },
    };
    return [row];
  });
  const first = kept.rows();
  assert(kept.rows() === first, "the same array while nothing changes");
  assertEquals(reads, 1);
  await inLanguage("en-XA", () => {
    const shown = kept.rows();
    assertNotEquals(shown, first);
    assertEquals(shown[0]?.label, accent("Board"));
    assert(kept.rows() === shown);
  });
  assertEquals(kept.rows()[0]?.label, "Board", "English again");
  kept.renew();
  assertEquals(reads, 4);
});

Deno.test("block views with a hostile kind or label never reach the prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const rows = similarItems([block({ kind: word })]);
      assertEquals(rows, []);
      assertEquals(foldRows([block({ kind: word })], undefined), []);
      assertEquals(detailsMenuRow([block({ kind: word })])?.label, "Info");
    }
  });
});

Deno.test("the link card views keep their command names while their words change", async () => {
  const commands = () =>
    [LINK_CARD_VIEW, BOARD_LINK_VIEW].flatMap((view) =>
      view.toolbar.flatMap((section) =>
        section.controls.map((control) =>
          "command" in control.action ? control.action.command : control.id
        )
      )
    );
  const english = commands();
  const accented = await inLanguage("en-XA", commands);
  assertEquals(accented, english, "only what a person reads moves");
});

Deno.test("the mirrored pseudo-language writes the page right to left for the block views too", async () => {
  await showLanguage("ar-XB", appTranslator, PAGE);
  try {
    assertEquals(PAGE.documentElement.dir, "rtl");
    const html = renderToStaticMarkup(
      <BoardLinkCard block={linkCard("missing")} results={[]} />,
    );
    assertStringIncludes(html, accent("Board not found"));
  } finally {
    await showLanguage("en", appTranslator, PAGE);
  }
  assertEquals(PAGE.documentElement.dir, "ltr");
});
