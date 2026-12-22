/**
 * The History panel's lane graph drawing only the points on screen (#1446): each point's height
 * before it is measured, each choosable point's place in the whole history (labels have none),
 * and the graph drawn with a screenful of points, padded to where they sit, whatever the
 * history holds.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { HistoryWindow, optionPlaces, pointHeight } from "../src/historyWindow.tsx";
import type { GraphPoint } from "../src/historyView.ts";

/**
 * `count` change points with a day label every tenth.
 */
function points(count: number): GraphPoint[] {
  return Array.from(
    { length: count },
    (_, at) =>
      at % 10 === 0
        ? { id: `day-${at}`, kind: "label" as const, lane: 0, text: "Today" }
        : { id: `change-${at}`, kind: "change" as const, lane: at % 3, text: `moved ${at}` },
  );
}

Deno.test("history window: a label is 32 high and every other point 64 until measured", () => {
  assertEquals(pointHeight({ id: "a", kind: "label", lane: 0, text: "" }), 32);
  for (const kind of ["change", "merge", "branch"] as const) {
    assertEquals(pointHeight({ id: "a", kind, lane: 0, text: "" }), 64, kind);
  }
});

Deno.test("history window: each point a person can choose has its place, labels none", () => {
  const { places, total } = optionPlaces(points(25));
  assertEquals(total, 22);
  assertEquals(places.slice(0, 4), [0, 1, 2, 3]);
  assertEquals(places[10], 0);
  assertEquals(places[11], 10);
  assertEquals(optionPlaces([]), { places: [], total: 0 });
});

Deno.test("history window: 600 points draw a screenful, padded to the whole history's height", () => {
  const all = points(600);
  const html = renderToStaticMarkup(
    <HistoryWindow points={all} label="Board history" onSelect={() => {}} />,
  );
  const drawn = (html.match(/role="option"/g) ?? []).length;
  assert(drawn > 0 && drawn <= 30, `a screenful, not ${drawn}`);
  assertStringIncludes(html, 'data-points="600"');
  // Below the drawn points, the padding stands for every point not drawn.
  const padding = /padding-bottom:(\d+)px/.exec(html)?.[1];
  assert(padding !== undefined && Number(padding) > 500 * 32, `padding ${padding}`);
});

Deno.test("history window: no points, and ids and words that read as markup or properties", () => {
  const empty = renderToStaticMarkup(
    <HistoryWindow points={[]} label="Board history" onSelect={() => {}} />,
  );
  assertStringIncludes(empty, 'data-points="0"');
  const hostile = PROTOTYPE_WORDS.map((word, at) => ({
    id: word,
    kind: "change" as const,
    lane: at,
    author: "<img src=x onerror=alert(1)>",
    text: `<script>${word}</script>`,
  }));
  const html = renderToStaticMarkup(
    <HistoryWindow points={hostile} label="Board history" onSelect={() => {}} />,
  );
  assert(!html.includes("<script>"));
  assert(!html.includes("<img"));
});
