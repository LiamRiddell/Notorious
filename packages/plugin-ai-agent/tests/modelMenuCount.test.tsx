/**
 * @module
 * A model list longer than the rows in view (issue #3929): the menu says how many models there are,
 * draws only a window of the rows, and every model is a row that scrolling reaches and a search
 * finds, whatever the count. The count counts each model once, though Favorites and Recent repeat
 * some, follows the search, and is said to a screen reader once.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelMenu } from "../src/modelMenu.tsx";
import { type MenuChoices, type MenuProvider, menuRows, rowWindow } from "../src/modelMenuRows.ts";

const OPEN = "01JABCDEFGHJKMNPQRSTVWXYZ0";

/**
 * A provider that lists `count` models, named `model-0` and on.
 */
function listing(count: number): MenuProvider {
  return {
    id: OPEN,
    label: "OpenRouter",
    status: "reachable",
    models: Array.from({ length: count }, (_, index) => `model-${index}`),
    cut: false,
    read: 1_000,
  };
}

const NONE: MenuChoices = { favorites: [], recents: [], current: null };

/**
 * The menu as the server draws it over `providers`.
 */
function menuHtml(providers: readonly MenuProvider[], choices: MenuChoices = NONE): string {
  return renderToStaticMarkup(
    <ModelMenu
      id="m"
      providers={providers}
      choices={choices}
      now={2_000}
      closing={false}
      onGone={() => {}}
      onClose={() => {}}
      onPick={() => {}}
      onFavorite={() => {}}
      onRefresh={() => {}}
      onManage={() => {}}
      outside={createRef<HTMLElement>()}
    />,
  );
}

/**
 * What the visible count says, or null when the menu draws none.
 */
function countOf(html: string): string | null {
  return /data-model-count="" [^>]*>([^<]*)</.exec(html)?.[1] ?? null;
}

Deno.test("a list of 40 models says there are 40 though only a window of rows is drawn", () => {
  const html = menuHtml([listing(40)]);
  assertEquals(countOf(html), "40 models");
  const drawn = html.split("data-model-row=").length - 1;
  assert(drawn > 0 && drawn < 40, `only the rows in view are drawn: ${drawn}`);
  assertFalse(html.includes("model-39"), "the last model is below the window");
});

Deno.test("every model of a long list is a row, and scrolling to the end draws the last", () => {
  for (const count of [13, 40, 500]) {
    const rows = menuRows([listing(count)], NONE, "", () => "");
    const models = rows.filter((row) => row.kind === "model");
    assertEquals(models.length, count);
    const last = rows.length;
    // At the foot of the scroll the window ends at the last row, so the last model is drawn.
    const window = rowWindow((last - 12) * 32, 12 * 32, 32, last, 4);
    assertEquals(window.end, last);
    assert(
      rows.slice(window.start, window.end).some((row) =>
        row.kind === "model" && row.model === `model-${count - 1}`
      ),
    );
  }
});

Deno.test("the count says one model, none and each provider once, and counts a favorite once", () => {
  assertEquals(countOf(menuHtml([listing(1)])), "1 model");
  const choices: MenuChoices = {
    favorites: [{ provider: OPEN, model: "model-1" }],
    recents: [{ provider: OPEN, model: "model-1" }],
    current: null,
  };
  assertEquals(countOf(menuHtml([listing(5)], choices)), "5 models");
  const empty = menuHtml([{ ...listing(0), models: [] }]);
  assertEquals(countOf(empty), null);
  assertStringIncludes(empty, "This provider lists no models.");
});

Deno.test("the visible count is hidden from a screen reader, which hears the same words once", () => {
  const html = menuHtml([listing(40)]);
  assertStringIncludes(html, 'data-model-count="" aria-hidden="true"');
  assertEquals(html.split("40 models").length - 1, 2, "the live region and the visible line");
});
