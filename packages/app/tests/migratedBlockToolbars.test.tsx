/**
 * @module
 * The board's context toolbar, its right-click menus, the tool rail's choices and the messages
 * the editing of a block says moved to the message catalog (#1057, ADR-0272, ADR-0275): shown in
 * the accented pseudo-language, no label of theirs is left in English; what people typed (a
 * preset's or a layer's name, who holds a block, a kind's noun) passes through as text however it
 * is shaped; a count follows the plural rule; a value that is missing never throws; and the
 * mirrored pseudo-language writes the page right to left.
 */
import { stickyFlyout, stickyFlyoutValue } from "#sticky-page";
import { assert, assertEquals, assertNotEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { CONNECTOR_CAPS, NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { accent } from "@notorious/i18n";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { boardMenu } from "../src/blocks/boardMenu.ts";
import { connectorMenu, selectionMenu } from "../src/blocks/selectionMenu.ts";
import { heldReadout, holderNames } from "../src/blocks/selectionToolbar.ts";
import { BLOCK_VIEWS, viewsInOrder } from "../src/blocks/registry.ts";
import { CONNECTOR_SECTIONS, labelCut, lineGone } from "#connectors-page";
import { capName } from "../src/blocks/lineStyle.ts";
import type { MenuRow, ToolbarSection } from "../src/blocks/shared/contract.ts";
import {
  MARKDOWN_SECTIONS,
  TEXT_HIGHLIGHT_SECTION,
  TEXT_MARKS_SECTION,
  textSections,
} from "../src/blocks/shared/textSections.ts";
import { appTranslator, showLanguage, translate } from "../src/language.ts";
import { ENGLISH, type MessageId } from "../src/messages/english.ts";
import { moreCell } from "../src/toolbarCells.tsx";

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
 * A block of `kind` with its defaults filled in.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "Plan",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * One word the interface says and where it is said.
 */
interface Word {
  readonly where: string;
  readonly text: string;
}

/**
 * The sections of the kinds whose own words belong to the block views' slice (a frame's name, a
 * board link's, an image's, a link card's), checked where those are migrated.
 */
const KIND_OWN = new Set(["name", "link", "picture", "open-link", "play-video", "link-view"]);

/**
 * Every section the kinds and the line offer, once each by id.
 */
function allSections(): readonly ToolbarSection[] {
  const found = new Map<string, ToolbarSection>();
  const views = Object.values(BLOCK_VIEWS);
  const sections = [
    ...views.flatMap((view) => view.toolbar),
    ...views.flatMap((view) => textSections(view.definition)),
    ...CONNECTOR_SECTIONS,
    ...MARKDOWN_SECTIONS,
    TEXT_MARKS_SECTION,
    TEXT_HIGHLIGHT_SECTION,
  ];
  for (const section of sections) if (!KIND_OWN.has(section.id)) found.set(section.id, section);
  return [...found.values()];
}

/**
 * The label of every control, and of every choice of a menu, in `sections`. Names that come from
 * the model (the board's colors, the line looks) are not the interface's words.
 */
function wordsOf(sections: readonly ToolbarSection[]): Word[] {
  return sections.flatMap((section) =>
    section.controls.flatMap((control) => {
      const own = { where: `${section.id}/${control.id}`, text: control.label };
      const action = control.action;
      if (!("choices" in action) || control.id === "look") return [own];
      const choices = action.choices
        .filter((choice) => choice.swatch === undefined || choice.swatch === "auto")
        .map((choice) => ({ where: `${own.where}/${choice.id}`, text: choice.label }));
      return [own, ...choices];
    })
  );
}

/**
 * Asserts the words said in the accented language are the English words accented, and that any
 * with letters in them changed. A one-letter label is a size, not a message.
 */
function assertAccented(english: readonly Word[], accented: readonly Word[]): void {
  assertEquals(accented.map((word) => word.where), english.map((word) => word.where));
  for (const [at, word] of english.entries()) {
    const shown = accented[at]?.text ?? "";
    if (word.text.length < 2) continue;
    assertEquals(shown, accent(word.text), word.where);
    if (/\p{L}{2}/u.test(word.text)) assertNotEquals(shown, word.text, word.where);
  }
}

Deno.test("every control and choice on the context toolbar is a message, none left in English when accented", async () => {
  const sections = allSections();
  const english = wordsOf(sections);
  // A bar of this many words is not a vacuous pass. (The shape's, the sticky's and the
  // drawing's sections are their plugins', so they are not among them.)
  assert(english.length > 120, `${english.length} words`);
  const accented = await inLanguage("en-XA", () => wordsOf(sections));
  assertAccented(english, accented);
});

// The tool rail's choices are each plugin's: the frame's, the shape's and the Pen flyout's are
// said in the language shown in their own packages' tests, and the sticky's below.

Deno.test("every cap has a name in its message, and no outline's key falls back to another", async () => {
  // Each outline's own name is the shapes plugin's (its library test).
  const names = (): string[] => CONNECTOR_CAPS.map(capName);
  const english = names();
  assertEquals(english.length, CONNECTOR_CAPS.length);
  for (const name of english) assert(!/[_{}]/.test(name) && name !== "", name);
  const accented = await inLanguage("en-XA", names);
  assertEquals(accented, english.map(accent));
  // A key no message knows is shown as it is, never a crash or another name.
  for (const word of ["", "__proto__", "constructor", "<b>x</b>"]) {
    assertEquals(translate("bar.choice", { word }), word);
    assertEquals(translate("line.cap", { cap: word }), word);
  }
});

Deno.test("the sticky flyout is one section of sixteen named colors, the one chosen among them", () => {
  const colors = () => {
    const list = stickyFlyout("pink-m")[0]?.items;
    return Array.isArray(list)
      ? list.flatMap((item) => typeof item === "string" ? [] : [item])
      : [];
  };
  // One section of swatches, as the reference whiteboard's flyout is: no Colors, Shape or Size
  // heading.
  assertEquals(stickyFlyout("pink-m").length, 1);
  assertEquals(colors().length, 16);
  assertEquals(colors().every((item) => (item.label ?? "") !== ""), true);
  assertEquals(colors().filter((item) => item.id === stickyFlyoutValue("pink-m")).length, 1);
});

/**
 * Every row of a menu and its submenus, with its words and the reason it is dimmed.
 */
function rowsOf(sections: readonly (readonly MenuRow[])[]): (Word & { readonly why: string })[] {
  const out: (Word & { readonly why: string })[] = [];
  const walk = (rows: readonly MenuRow[]): void => {
    for (const row of rows) {
      out.push({ where: row.id, text: row.label, why: row.disabled ?? "" });
      if ("items" in row.does) walk(row.does.items);
    }
  };
  for (const rows of sections) walk(rows);
  return out;
}

/**
 * The selection's menu for a sticky and a shape selected together, with a line, layers, a preset
 * and a flow, so every group of rows is there.
 */
function fullMenu(layerName: string, presetName: string, holder?: string) {
  return selectionMenu([], [block("a", "sticky"), block("b", "shape")], {
    lockedBy: (id) => id === "a" ? holder : undefined,
    covers: true,
    connectors: 1,
    layers: [{ id: "l1", name: layerName, locked: false }, {
      id: "l2",
      name: "Back",
      locked: true,
    }],
    selectionLayer: "l1",
    flowsThrough: () => true,
    leadsOn: () => true,
    styleCopied: false,
    presets: [{ id: "p1", name: presetName }],
    self: null,
  });
}

/**
 * The names a person typed, which a menu shows as they are.
 */
function typed(row: { readonly where: string }): boolean {
  return row.where.startsWith("apply-preset-") || /^move-to-layer-l\d/.test(row.where);
}

Deno.test("the selection's menu says nothing in English when accented, and shows typed names as they are", async () => {
  const names = ["Night <script>alert(1)</script>", "Аlert plan"];
  const english = rowsOf(fullMenu(names[0] ?? "", names[1] ?? "").sections);
  assert(english.length > 20, `${english.length} rows`);
  const accented = await inLanguage(
    "en-XA",
    () => rowsOf(fullMenu(names[0] ?? "", names[1] ?? "").sections),
  );
  assertEquals(accented.map((row) => row.where), english.map((row) => row.where));
  for (const [at, row] of english.entries()) {
    const shown = accented[at];
    if (typed(row)) {
      assertEquals(shown?.text, row.text, `${row.where} is a name a person typed`);
      continue;
    }
    // Rows made of a count, or of words another screen owns, are checked where they are owned.
    if (row.where.startsWith("filter-") || row.where === "select-similar") continue;
    if (row.where.startsWith("info") || row.where.endsWith("fold")) continue;
    // The reaction picker's rows are the emoji's names, which the emoji list owns.
    if (row.where.startsWith("react-")) continue;
    assertEquals(shown?.text, accent(row.text), row.where);
  }
});

Deno.test("a selection someone holds is named by the language shown, whoever they are", async () => {
  const holders = ["Ana", "<b>Ana</b>", "Аna", "__proto__", "constructor", "x".repeat(10_000), ""];
  for (const holder of holders) {
    const menu = await inLanguage("en-XA", () => fullMenu("Layer", "Preset", holder));
    assertEquals(menu.notice, `${accent("Held by ")}${holder}`);
    assertStringIncludes(menu.notice ?? "", holder);
    for (const row of rowsOf(menu.sections)) {
      assert(!row.why.includes("Held by"), `${row.where} says it in English`);
    }
  }
  assertEquals(fullMenu("Layer", "Preset", "Ana").notice, "Held by Ana");
});

Deno.test("the board's menu and the line's menu say nothing in English when accented", async () => {
  const views = viewsInOrder();
  const state = {
    at: { x: 5, y: 5 },
    blocks: 3,
    locked: 1,
    view: { x: 0, y: 0, w: 10, h: 10 },
    startView: true,
  };
  const flat = (): Word[] =>
    rowsOf(boardMenu(views, state)).map(({ where, text }) => ({ where, text }));
  const english = flat();
  assert(english.length > 15);
  const accented = await inLanguage("en-XA", flat);
  assertEquals(accented.map((row) => row.where), english.map((row) => row.where));
  for (const [at, row] of english.entries()) {
    // "Add" rows are a kind's noun and "here", the noun being the kind's own word.
    if (row.where.startsWith("add.") || row.where.startsWith("make.")) continue;
    assertEquals(accented[at]?.text, accent(row.text), row.where);
  }
  const line = { id: "c1", from: "a", to: "b", label: "" };
  const lineWords = (): Word[] =>
    rowsOf(connectorMenu([line]).sections).map(({ where, text }) => ({ where, text }));
  const lineEnglish = lineWords();
  assert(lineEnglish.length > 20);
  assertAccented(lineEnglish, await inLanguage("en-XA", lineWords));
});

Deno.test("who holds a selection reads by the plural rule, and a name is never changed", async () => {
  assertEquals(holderNames([]), "someone");
  assertEquals(holderNames(["Ada"]), "Ada");
  assertEquals(holderNames(["Ada", "Bo"]), "Ada and Bo");
  assertEquals(holderNames(["Ada", "Bo", "Cy"]), "Ada and 2 others");
  assertEquals(holderNames(["Ada", "Bo", "Cy", "Di"]), "Ada and 3 others");
  assertEquals(translate("bar.holdersMany", { first: "Ada", others: 1 }), "Ada and 1 other");
  assertEquals(translate("bar.holdersMany", { first: "Ada", others: 0 }), "Ada and 0 others");
  assertEquals(
    translate("bar.holdersMany", { first: "Ada", others: 1_000_000_000 }),
    "Ada and 1,000,000,000 others",
  );
  const readout = heldReadout({ count: 1, total: 3, holders: ["Ada"], ids: new Set(["a"]) });
  assertEquals(readout?.text, "1 of 3 held by Ada");
  const names = ["<img src=x onerror=alert(1)>", "Аda", ...PROTOTYPE_WORDS];
  for (const name of names) {
    assertEquals(holderNames([name, "Bo"]), `${name} and Bo`);
    const shown = await inLanguage("en-XA", () => holderNames([name, "Bo", "Cy"]));
    assertStringIncludes(shown, name);
    assertStringIncludes(shown, accent(" and "));
  }
});

Deno.test("the editing messages take the noun and the reason as text, and a missing one never throws", async () => {
  const nouns = ["sticky", "<b>sticky</b>", "stіcky", ...PROTOTYPE_WORDS, ...TEXT_EDGES];
  const ids = [
    "edit.heldBy",
    "edit.breakUnreachable",
    "edit.lockBrokenNotShown",
    "edit.reconnecting",
    "edit.reconnected",
    "edit.saveRefused",
    "edit.notSavedYet",
    "edit.saved",
    "edit.saveFailed",
  ] as const satisfies readonly MessageId[];
  for (const id of ids) {
    for (const noun of nouns) {
      const said = translate(id, { noun, holder: "Ana", reason: "no" });
      assertStringIncludes(said, noun);
      const accented = await inLanguage("en-XA", () => translate(id, { noun, reason: "no" }));
      assertStringIncludes(accented, noun);
    }
    // Nothing given: the gaps are shown as written, never a crash.
    assert(translate(id).includes("{noun}") || id === "edit.heldBy");
  }
  assertEquals(
    translate("edit.saveRefused", { noun: "note", reason: "The board is full" }),
    "Could not save this note: The board is full. Your text is kept",
  );
  assertEquals(
    translate("edit.reconnected", { noun: "block" }),
    "Reconnected: this block is yours again",
  );
});

Deno.test("a count of characters follows the plural rule, at 0, 1, 2 and a huge number", () => {
  // A line label's count is the connectors plugin's word, checked at 0, 1 and 2 in its package.
  assertEquals(labelCut().startsWith("A label holds at most "), true);
  const long = (max: number) => translate("edit.tooLong", { label: "Title", max });
  assertEquals(long(1), "Title holds at most 1 character");
  assertEquals(long(10_000), "Title holds at most 10,000 characters");
  assertEquals(long(1e15), "Title holds at most 1,000,000,000,000,000 characters");
  assertEquals(long(Number.NaN), "Title holds at most 0 characters");
  assertEquals(lineGone(), "The line was removed, so the label was not saved");
  assertEquals(
    translate("ctx.tooManyToConnect", { max: 1001 }),
    "Select at most 1,001 blocks to connect",
  );
  assertEquals(
    translate("ctx.presetsFull", { max: 50 }),
    "A vault keeps at most 50 presets",
  );
});

Deno.test("the toolbar's More cell says its name in the language shown", async () => {
  const html = await inLanguage("en-XA", () => renderToStaticMarkup(moreCell(false, () => {})));
  assertStringIncludes(html, `aria-label="${accent(ENGLISH["bar.more"])}"`);
  assertStringIncludes(html, `data-tip="${accent(ENGLISH["bar.more"])}"`);
  assertStringIncludes(renderToStaticMarkup(moreCell(true, () => {})), 'aria-label="More"');
});

Deno.test("the mirrored pseudo-language writes the page right to left for the bar and the menus", async () => {
  await showLanguage("ar-XB", appTranslator, PAGE);
  try {
    assertEquals(PAGE.documentElement.dir, "rtl");
    const lock = wordsOf(allSections()).find((word) => word.where === "lock/lock");
    assertEquals(lock?.text, accent(ENGLISH["bar.lock"]));
    const html = renderToStaticMarkup(moreCell(false, () => {}));
    assertStringIncludes(html, accent(ENGLISH["bar.more"]));
    const copy = rowsOf(fullMenu("Layer", "Preset").sections).find((row) => row.where === "copy");
    assertEquals(copy?.text, accent(ENGLISH["ctx.copy"]));
  } finally {
    await showLanguage("en", appTranslator, PAGE);
  }
  assertEquals(PAGE.documentElement.dir, "ltr");
});
