/**
 * @module
 * The Templates dialog keeps its words whole (#1184): every row, built in or the vault's own, puts
 * its actions on a line of their own under the text and lets the name and description take two
 * lines, so Place, Copy to My templates and the block count are never cut to an ellipsis beside
 * them. Hostile: names that are long, script-shaped, look-alike, written backwards or prototype
 * words still draw as text in rows laid out the same way, and a dialog with none of the vault's
 * own still lays out its built-in rows so.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { Template } from "@notorious/protocol";
import { ROW_LAYOUT, type TemplateActions, TemplatesDialog } from "../src/templatesDialog.tsx";
import { BUILT_IN_LIST } from "@notorious/app/plugin";

const ACTIONS: TemplateActions = {
  preview: () => Promise.resolve(new Uint8Array()),
  place: () => {},
  rename: () => Promise.resolve(),
  remove: () => Promise.resolve(),
  copy: () => Promise.resolve(),
};

/**
 * The dialog's markup with `templates` as the vault's own.
 */
function drawn(templates: readonly Template[], builtIn?: readonly Template[]): string {
  return renderToStaticMarkup(
    <TemplatesDialog
      templates={templates}
      {...(builtIn === undefined ? {} : { builtIn })}
      actions={ACTIONS}
      onClose={() => {}}
    />,
  );
}

/**
 * How many times `part` is in `text`.
 */
function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

/**
 * Every row of `html` has its actions below the text and wraps, and there are `rows` of them.
 */
function expectRowsBelow(html: string, rows: number): void {
  assertEquals(count(html, 'data-placement="below"'), rows, "every row's actions are below it");
  const tags = html.match(/<[^>]*class="nui-list-row(?: [^"]*)?"[^>]*>/g) ?? [];
  assertEquals(tags.length, rows, "the rows drawn");
  for (const tag of tags) assertStringIncludes(tag, 'data-wrap="true"', "a row wraps");
  assertFalse(html.includes('data-placement="end"'), "no row keeps its actions beside it");
}

Deno.test("templates layout: every row puts its actions on their own line and wraps", () => {
  assertEquals(ROW_LAYOUT, { actionsPlacement: "below", wrap: true });
  assert(Object.isFrozen(ROW_LAYOUT));
  const mine = [
    { id: "t1", name: "Retro", description: "Went well, to change, actions", blocks: 7 },
    { id: "t2", name: "Stand-up", description: "", blocks: 3 },
  ];
  const html = drawn(mine);
  expectRowsBelow(html, BUILT_IN_LIST.length + mine.length);
  assertStringIncludes(html, "Copy to My templates");
  assertStringIncludes(html, "A frame of stickies to fill with ideas, then group");
});

Deno.test("templates layout: with none of the vault's own, the built-in rows are laid out so", () => {
  expectRowsBelow(drawn([]), BUILT_IN_LIST.length);
});

Deno.test("templates layout: boundary: no built-in rows and no rows of the vault's own", () => {
  expectRowsBelow(drawn([], []), 0);
});

Deno.test("templates layout: boundary: a block count of one, zero and a huge number shows whole", () => {
  const html = drawn([
    { id: "a", name: "One", description: "d", blocks: 1 },
    { id: "b", name: "None", description: "d", blocks: 0 },
    { id: "c", name: "Many", description: "d", blocks: 10 ** 9 },
  ], []);
  for (const line of ["1 block", "0 blocks", "1,000,000,000 blocks"]) {
    assertStringIncludes(html, line);
  }
  expectRowsBelow(html, 3);
});

Deno.test("templates layout: hostile: long, script-shaped, look-alike and backwards names", () => {
  const names = [
    "x".repeat(500),
    "<script>alert(1)</script>",
    "Retгo",
    "‮otter",
    ...PROTOTYPE_WORDS.slice(0, 4),
  ];
  const mine = names.map((name, index) => ({
    id: `t${index}`,
    name,
    description: "y".repeat(2000),
    blocks: index,
  }));
  const html = drawn(mine, []);
  expectRowsBelow(html, mine.length);
  assertFalse(html.includes("<script>"), "a script-shaped name is drawn as text");
  assertFalse(html.includes("‮"), "a direction override is dropped");
});

Deno.test("templates drag: every card is a drag source with the grab cursor, hostile names included (#3431)", () => {
  const names = ["<script>alert(1)</script>", "Retro\u202e", ...PROTOTYPE_WORDS];
  const mine = names.map((name, at) => ({ id: `t${at}`, name, description: "", blocks: 1 }));
  const html = drawn(mine, []);
  assertEquals(count(html, "data-template-card="), mine.length, "one drag source per card");
  assertEquals(count(html, "cursor:grab"), mine.length);
  assertFalse(html.includes("<script>"), "script-shaped names draw as text");
});

Deno.test("templates keyboard: every card's title is a button that places, hostile names included (#3431)", () => {
  const names = ["<script>alert(1)</script>", "Retro\u202e", ...PROTOTYPE_WORDS];
  const mine = names.map((name, at) => ({ id: `t${at}`, name, description: "", blocks: 1 }));
  const html = drawn(mine, []);
  const buttons = html.match(/<button[^>]*class="[^"]*nui-list-row__hit[^"]*"[^>]*>/g) ?? [];
  assertEquals(buttons.length, mine.length, "one focus stop per card");
  for (const tag of buttons) assertFalse(tag.includes('tabindex="-1"'), "a Tab stop");
  const builtIn = drawn([]);
  assertEquals(
    (builtIn.match(/<button[^>]*class="[^"]*nui-list-row__hit[^"]*"[^>]*>/g) ?? []).length,
    BUILT_IN_LIST.length,
    "the built-in cards too",
  );
});
