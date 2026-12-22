/**
 * @module
 * The examples held back for now (ADR-0564, ADR-0421): with the core's snapshot holding
 * `templates.examples`, Home offers Blank board alone, the new board menu and the board prompt's
 * More offer no example, the Templates dialog leaves out its Built in section, and a stale saved
 * state or an address that names an example makes a blank board. With nothing held, all are back.
 * Hostile names open nothing and hold nothing.
 */
import "#every-plugin-page";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { featureOf, featureOfCommand, FEATURES, PLUGIN_IDS } from "@notorious/plugins";
import { applyPagePlugins, EXAMPLES_FEATURE } from "../src/pagePlugins.ts";
import { shownStartingPoints, startingCalls, startingPoint } from "../src/startingPoints.ts";
import { builtInShown } from "../src/templateList.ts";
import { startingMenu } from "../src/vaultHome/vaultHome.tsx";
import { moreOfRow, StartRow, StartRowArrows } from "../src/homeStartRow.tsx";

/**
 * Runs `body` with every plugin on and every feature held back, as the shipped core says.
 */
function withHeld(body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: FEATURES.map((feature) => feature.id) },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

Deno.test("the table holds the examples until later, owning no command", () => {
  const row = featureOf(EXAMPLES_FEATURE);
  assert(row !== undefined);
  assertEquals([row.plugin, row.release, row.returnsIn], ["templates", "unreleased", "later"]);
  assertEquals(row.commands, []);
  assertEquals(row.choices, []);
});

Deno.test("held, Home offers Blank board alone and no built-in template", () => {
  const shown = shownStartingPoints().map((point) => point.id);
  assert(shown.includes("budget") && shown.includes("plan") && shown.includes("brainstorm"));
  assert(builtInShown().length > 0, "offered while open");
  withHeld(() => {
    assertEquals(shownStartingPoints().map((point) => point.id), ["blank"]);
    assertEquals(builtInShown(), []);
  });
  assertEquals(shownStartingPoints().map((point) => point.id), shown, "opened again");
});

Deno.test("held, the start row draws the one Blank card with no Previous and Next, and no example", () => {
  const open = renderToStaticMarkup(<StartRow start={() => {}} />);
  assertStringIncludes(open, "home-start-title");
  // The arrows appear where the row measures more past an end (homeStartRow), never in a static draw.
  assertEquals(
    open.split('role="listitem"').length - 1,
    shownStartingPoints().length,
    "every card",
  );
  withHeld(() => {
    const html = renderToStaticMarkup(<StartRow start={() => {}} />);
    assertStringIncludes(html, "home-start-title");
    assertEquals(html.split('role="listitem"').length - 1, 1, "Blank board alone");
    assertFalse(html.includes("chevron-"), "nothing to page through");
    for (const word of ["budget", "plan", "brainstorm"]) assertFalse(html.includes(word), word);
  });
});

Deno.test("held, the new board menu lists Blank alone, and From a template only for the vault's own", () => {
  withHeld(() => {
    assertEquals(startingMenu(() => {}, [], () => {}).map((entry) => entry.label).length, 1);
    const own = { id: "t1", name: "Mine", description: "", blocks: 2 };
    const entries = startingMenu(() => {}, [own], () => {});
    assertEquals(entries.length, 3);
    const submenu = entries[2]?.items?.map((entry) => entry.label);
    assertEquals(submenu, ["Mine"]);
  });
});

Deno.test("held, a stale saved state or an address naming an example makes a blank board", () => {
  withHeld(() => {
    for (const id of ["budget", "plan", "brainstorm", "mind-map"]) {
      const point = startingPoint(id);
      assertEquals(point.id, "blank", id);
      assertEquals(startingCalls(point, () => "b", () => "c"), [], id);
    }
  });
  assertEquals(startingPoint("budget").id, "budget", "back with the switch");
});

Deno.test("hostile: no command or look-alike name opens or holds an example", () => {
  const lookAlike = `templ${String.fromCodePoint(0x430)}tes.examples`;
  for (
    const odd of [
      "",
      " ",
      "templates.examples ",
      "Templates.examples",
      lookAlike,
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(featureOf(odd), undefined, odd);
    assertEquals(featureOfCommand(odd), undefined, odd);
    withHeld(() => assertEquals(startingPoint(odd).id, "blank", odd));
  }
});

Deno.test("the start row's arrows: none where the row fits, as the held row of Blank alone does", () => {
  // The measures the held row has: one card of 160 in a row of 800 fits, so there is no more.
  const held = moreOfRow(0, 800, 160);
  const none = renderToStaticMarkup(<StartRowArrows more={held} page={() => {}} />);
  assertFalse(none.includes("chevron-"), "no arrow where nothing lies past an end");
  assertFalse(none.includes("<button"), "no button at all");
  // Five cards in a row narrowed to 420: Next only, with Previous there and disabled.
  const open = renderToStaticMarkup(
    <StartRowArrows more={moreOfRow(0, 420, 880)} page={() => {}} />,
  );
  assertStringIncludes(open, "chevron-right");
  assertStringIncludes(open, "chevron-left");
  assertStringIncludes(open, 'aria-disabled="true"');
  assertFalse(/sdisabled(=|s|>)/.test(open), "an end with nothing past stays a target");
  assertStringIncludes(open, `data-tip-note="These are the first starting points"`);
});
