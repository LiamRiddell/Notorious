/**
 * @module
 * Tests for the floating chrome over a board (../src/boardChrome.tsx, ADR-0076): the zoom card is
 * the kit's ZoomControl card, named Canvas controls, with Fit to screen, Zoom out, the level, Zoom
 * in and Help, and no minimap button (the zoom menu and M show it, ADR-0462); Help's menu opens
 * Keyboard shortcuts; the
 * minimap shows the board's own map, the kit's empty map or nothing; the zoom menu's rows run
 * view commands with their keys; and who else is here is drawn only while someone is (the
 * people bar itself is tested in peopleBar.test.tsx).
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardPresence, helpEntries, ZoomCard } from "../src/boardChrome.tsx";
import type { PageCall } from "../src/toolSlots.ts";

/**
 * The zoom card drawn as the page would at 150%, its presses recorded.
 */
function zoomMarkup(minimap: boolean, map = <div data-own-map="" />) {
  const calls: PageCall[] = [];
  const markup = renderToStaticMarkup(
    <ZoomCard percent={150} minimap={minimap} run={(call) => calls.push(call)} map={map} />,
  );
  return { markup, calls };
}

Deno.test("board chrome: the canvas controls with Fit, the level and Help, and no minimap button", () => {
  const { markup } = zoomMarkup(true);
  assertStringIncludes(markup, 'data-slot="zoom-control"');
  assertStringIncludes(markup, 'data-variant="card"');
  assertStringIncludes(markup, 'aria-label="Fit to screen"');
  assertStringIncludes(markup, ">150%<");
  assertStringIncludes(markup, 'id="board-zoom-level"');
  assert(!markup.includes("board-zoom-minimap"), "no minimap button in the card");
  assertStringIncludes(markup, "data-own-map");
  assertStringIncludes(markup, 'aria-label="Canvas controls"');
  assertStringIncludes(markup, 'aria-label="Help"');
  // The minimap hidden: the card alone, still without the button.
  const hidden = zoomMarkup(false).markup;
  assert(!hidden.includes("data-own-map"), "no map while hidden");
  assert(!hidden.includes("board-zoom-minimap"), "no minimap button while hidden");
});

Deno.test("board chrome: who else is here, drawn only while someone is", () => {
  const nobody = renderToStaticMarkup(
    <BoardPresence insets={null} surface={{ current: null }} run={() => {}} />,
  );
  assertEquals(nobody, "", "nobody else here draws nothing");
});

Deno.test("board chrome: Help's menu opens the keyboard shortcuts with F1", () => {
  const calls: PageCall[] = [];
  const entries = helpEntries((call) => calls.push(call));
  assertEquals(entries.map((entry) => entry.label), ["Keyboard shortcuts"]);
  assertEquals(entries[0]?.kbd, "F1");
  entries[0]?.run?.();
  assertEquals(calls, [{ command: "app.help.shortcuts", input: {} }]);
});

Deno.test("board chrome: a card whose board has not arrived draws skeletons in place of the guess (#3372)", () => {
  const waiting = renderToStaticMarkup(
    <ZoomCard percent={100} pending minimap run={() => {}} map={<div data-own-map="" />} />,
  );
  // The map is not mounted yet and its skeleton holds its box; the level carries the bar's classes.
  assertStringIncludes(waiting, 'data-content-swap="waiting"');
  assertStringIncludes(waiting, 'data-skeleton="nodes"');
  assert(!waiting.includes("data-own-map"), "the map is not drawn before the board arrives");
  assertStringIncludes(waiting, "[data-level]]:text-transparent!");
  // Arrived: the map is drawn, no skeleton waits and the level reads its number.
  const arrived = renderToStaticMarkup(
    <ZoomCard percent={33} minimap run={() => {}} map={<div data-own-map="" />} />,
  );
  assertStringIncludes(arrived, 'data-content-swap="ready"');
  assertStringIncludes(arrived, "data-own-map");
  assertStringIncludes(arrived, ">33%<");
  assert(!arrived.includes("text-transparent"), "no hidden number once the board has arrived");
});

Deno.test("board chrome: a waiting card with the minimap hidden draws no map and still holds the level skeleton", () => {
  const markup = renderToStaticMarkup(
    <ZoomCard percent={Number.NaN} pending minimap={false} run={() => {}} map={null} />,
  );
  assert(!markup.includes("data-skeleton"), "no minimap skeleton while the minimap is hidden");
  assertStringIncludes(markup, "[data-level]]:after:opacity-100!");
});

Deno.test("board chrome: the minimap's box does not clip the card's 1px ring, waiting or arrived (#3411)", () => {
  for (const pending of [true, false]) {
    const markup = renderToStaticMarkup(
      <ZoomCard percent={100} pending={pending} minimap run={() => {}} map={<div />} />,
    );
    const swap = markup.slice(markup.indexOf("data-minimap-swap"));
    assertStringIncludes(swap, "overflow-visible");
  }
});

Deno.test("board chrome: the level's swap duration and easing are important, so the kit's 120 ms button rule cannot win (#3651)", () => {
  const markup = renderToStaticMarkup(
    <ZoomCard percent={33} minimap run={() => {}} map={null} />,
  );
  assertStringIncludes(markup, "[data-level]]:duration-[var(--duration-swap)]!");
  assertStringIncludes(markup, "[data-level]]:ease-[var(--ease-standard)]!");
  assert(!markup.includes("duration-[var(--duration-fast)]"), "no fast duration on the level");
});
