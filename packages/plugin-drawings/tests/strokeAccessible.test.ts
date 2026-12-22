/**
 * @module
 * What a screen reader hears after a drawing's name (#1888): how many points it was drawn through.
 * Hostile: no points, points that are not a whole number of triples, a million points.
 */
import { assertEquals } from "@std/assert";
import { inLanguage } from "#plugin-words";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import { strokeAccessibleSummary } from "../src/strokeView.ts";

/**
 * A drawing through `count` points.
 */
function drawing(count: number | undefined): SceneBlock {
  return {
    id: "d",
    kind: "stroke",
    x: 0,
    y: 0,
    w: 100,
    h: 40,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "d",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(count === undefined ? {} : { points: new Array(count * 3).fill(0) }),
  };
}

Deno.test("drawing: its points are counted in words", async () => {
  const said = await inLanguage("en", () => ({
    one: strokeAccessibleSummary(drawing(1)),
    many: strokeAccessibleSummary(drawing(120)),
    none: strokeAccessibleSummary(drawing(0)),
    unset: strokeAccessibleSummary(drawing(undefined)),
  }));
  assertEquals(said, { one: "1 point", many: "120 points", none: "", unset: "" });
});

Deno.test("drawing: a points list that is not whole triples counts the whole ones", async () => {
  const odd = { ...drawing(2), points: [0, 0, 1, 0, 0] };
  assertEquals(await inLanguage("en", () => strokeAccessibleSummary(odd)), "1 point");
  const short = { ...drawing(1), points: [0, 0] };
  assertEquals(await inLanguage("en", () => strokeAccessibleSummary(short)), "");
});

Deno.test("drawing: a million points are counted without a walk", async () => {
  const said = await inLanguage("en", () => strokeAccessibleSummary(drawing(1_000_000)));
  assertEquals(said, "1,000,000 points");
});
