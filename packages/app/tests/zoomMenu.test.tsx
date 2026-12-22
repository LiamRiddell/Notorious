/**
 * @module
 * The zoom menu (#137): its rows run view commands with their keys in a design tool's order, Zoom
 * to selection is dimmed with nothing selected, the preset at the level shown is checked, and the
 * field reads a typed level strictly: a number of percent with decimals and an optional %, brought
 * inside 1% to 400% with a hint that marks nothing (#1321), and anything else refused with the
 * field marked invalid.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { PageCall } from "../src/toolSlots.ts";
import {
  LEVEL_HINT,
  levelText,
  MAX_LEVEL_TEXT,
  readTypedLevel,
  submitLevel,
} from "../src/zoomLevel.ts";
import { ZOOM_PRESETS, zoomEntries, ZoomMenu } from "../src/zoomMenu.tsx";

/**
 * The rows' labels, separators as "|".
 */
function labels(rows: ReturnType<typeof zoomEntries>): string[] {
  return rows.map((row) => row.separator === true ? "|" : row.label);
}

Deno.test("zoom menu: the rows in order, each running its view command with its key", () => {
  const calls: PageCall[] = [];
  const rows = zoomEntries((call) => calls.push(call), {
    percent: 100,
    selected: true,
    startView: true,
  });
  assertEquals(labels(rows), [
    "Zoom in",
    "Zoom out",
    "|",
    "Zoom to fit",
    "Zoom to selection",
    "|",
    "Zoom to 50%",
    "Zoom to 100%",
    "Zoom to 200%",
    "|",
    "Go to start view",
    "|",
    "Show minimap",
    // The wheel choice is a submenu, which runs nothing itself (#2664).
    "Scroll wheel",
  ]);
  for (const row of rows) row.run?.();
  assertEquals(calls.map((call) => call.command), [
    "app.view.zoom_in",
    "app.view.zoom_out",
    "app.view.fit",
    "app.view.fit_selection",
    "app.view.zoom_to",
    "app.view.zoom_to",
    "app.view.zoom_to",
    "app.view.home",
    "app.view.minimap",
  ]);
  assertEquals(calls.slice(4, 7).map((call) => call.input), [
    { zoom: 0.5 },
    { zoom: 1 },
    { zoom: 2 },
  ]);
  const byLabel = new Map(rows.map((row) => [row.label, row]));
  assertEquals(byLabel.get("Zoom to fit")?.kbd, "Shift 1");
  assertEquals(byLabel.get("Zoom to selection")?.kbd, "Shift 2");
  assertEquals(byLabel.get("Zoom to 100%")?.kbd, "Ctrl 0");
  assertEquals(byLabel.get("Zoom to selection")?.disabled, false);
  assertEquals(byLabel.get("Go to start view")?.disabled, false);
});

Deno.test("zoom menu: the preset at the level shown is checked, and only that one", () => {
  for (const percent of [...ZOOM_PRESETS, 1, 99, 120, 400, Number.NaN]) {
    const presets = zoomEntries(() => {}, { percent }).filter((row) => row.type === "radio");
    assertEquals(presets.length, 3);
    for (const row of presets) {
      assertEquals(row.checked, row.label === `Zoom to ${percent}%`, `${percent} ${row.label}`);
    }
  }
});

Deno.test("zoom menu: Zoom to selection and Go to start view are dimmed when there is none", () => {
  const rows = zoomEntries(() => {});
  const byLabel = new Map(rows.map((row) => [row.label, row]));
  assertEquals(byLabel.get("Zoom to selection")?.disabled, true);
  assertEquals(byLabel.get("Go to start view")?.disabled, true);
});

Deno.test("zoom menu: Show minimap is a checked row that shows or hides it, with M", () => {
  const calls: PageCall[] = [];
  const hidden = zoomEntries((call) => calls.push(call), { minimap: false });
  const shown = zoomEntries((call) => calls.push(call), { minimap: true });
  const rowOf = (rows: ReturnType<typeof zoomEntries>) =>
    rows.find((row) => row.label === "Show minimap");
  assertEquals(rowOf(hidden)?.checked, false);
  assertEquals(rowOf(shown)?.checked, true);
  assertEquals(rowOf(hidden)?.kbd, "M");
  rowOf(hidden)?.run?.();
  rowOf(shown)?.run?.();
  assertEquals(calls, [
    { command: "app.view.minimap", input: { visible: true } },
    { command: "app.view.minimap", input: { visible: false } },
  ]);
  // Nothing said about the minimap reads as hidden.
  assertEquals(rowOf(zoomEntries(() => {}))?.checked, false);
});

Deno.test("zoom level: numbers of percent, with decimals and an optional %", () => {
  const cases: [string, number][] = [
    ["250", 2.5],
    ["250%", 2.5],
    [" 75 % ", 0.75],
    ["33.3", 0.333],
    [".5", 0.01],
    ["100", 1],
    ["1", 0.01],
    ["400", 4],
  ];
  for (const [text, zoom] of cases) {
    const read = readTypedLevel(text);
    assert(read.ok, text);
    assertEquals(Math.round(read.zoom * 10_000) / 10_000, zoom, text);
  }
});

Deno.test("zoom level: outside 1% to 400% is brought inside and says so", () => {
  assertEquals(readTypedLevel("1000"), { ok: true, zoom: 4, clamped: true });
  assertEquals(readTypedLevel("0"), { ok: true, zoom: 0.01, clamped: true });
  assertEquals(readTypedLevel("0.5%"), { ok: true, zoom: 0.01, clamped: true });
  assertEquals(readTypedLevel("400"), { ok: true, zoom: 4, clamped: false });
  assertEquals(readTypedLevel("999999"), { ok: true, zoom: 4, clamped: true });
});

Deno.test("zoom level: anything that is not a level is refused", () => {
  const refused: unknown[] = [
    "",
    " ",
    "%",
    "abc",
    "-20",
    "+20",
    "1e309",
    "1e2",
    "NaN",
    "Infinity",
    "__proto__",
    "constructor",
    "２５０", // full-width 250
    "٢٥٠", // Arabic-Indic 250
    "25 0",
    "250%%",
    "2.5.0",
    "0x10",
    "<script>",
    "x".repeat(10_000),
    "1".repeat(MAX_LEVEL_TEXT + 1),
    "1234567",
    null,
    undefined,
    250,
    {},
  ];
  for (const text of refused) assertEquals(readTypedLevel(text), { ok: false }, String(text));
});

Deno.test("zoom field: a level inside the range glides there and closes, with no hint", () => {
  assertEquals(submitLevel("250"), { kind: "applied", zoom: 2.5 });
  assertEquals(submitLevel("400%"), { kind: "applied", zoom: 4 });
  assertEquals(submitLevel(" 1 % "), { kind: "applied", zoom: 0.01 });
});

Deno.test("zoom field: a level brought inside the range is a status, the field not marked", () => {
  // The level was taken, so the hint says the range without marking the field (#1321).
  assertEquals(submitLevel("1000"), {
    kind: "clamped",
    zoom: 4,
    text: "400%",
    hint: { text: LEVEL_HINT, invalid: false },
  });
  assertEquals(submitLevel("0"), {
    kind: "clamped",
    zoom: 0.01,
    text: "1%",
    hint: { text: LEVEL_HINT, invalid: false },
  });
  assertEquals(submitLevel("999999.9999%"), {
    kind: "clamped",
    zoom: 4,
    text: "400%",
    hint: { text: LEVEL_HINT, invalid: false },
  });
});

Deno.test("zoom field: anything that is not a level marks the field and moves nothing", () => {
  const refused: unknown[] = [
    "abc",
    "",
    "-1000",
    "1e3",
    "__proto__",
    "１０００", // full-width 1000
    "<img src=x onerror=alert(1)>",
    "9".repeat(100_000),
    null,
    1000,
  ];
  for (const text of refused) {
    assertEquals(
      submitLevel(text),
      { kind: "refused", hint: { text: LEVEL_HINT, invalid: true } },
      String(text).slice(0, 32),
    );
  }
});

Deno.test("zoom level: the field starts at the level in whole percent, inside the range", () => {
  assertEquals(levelText(1), "100%");
  assertEquals(levelText(1.204), "120%");
  assertEquals(levelText(0.0001), "1%");
  assertEquals(levelText(9), "400%");
  assertEquals(levelText(Number.NaN), "100%");
  assertEquals(levelText(Number.POSITIVE_INFINITY), "100%");
  assert(LEVEL_HINT.includes("1%") && LEVEL_HINT.includes("400%"));
});

Deno.test("zoom menu: drawn with the level field named and holding the level", () => {
  const markup = renderToStaticMarkup(
    <ZoomMenu
      percent={150}
      run={() => {}}
      selected={false}
      startView={false}
      opener={null}
      onClose={() => {}}
    />,
  );
  assertStringIncludes(markup, 'aria-label="Zoom level"');
  assertStringIncludes(markup, 'value="150%"');
  assertStringIncludes(markup, "data-zoom-menu");
  assertStringIncludes(markup, "Zoom to selection");
  // Opened, the field is neither marked nor described by a hint.
  assert(!markup.includes("aria-invalid"), "the field not marked");
  assert(!markup.includes("data-invalid"), "no danger edge");
  assert(!markup.includes("aria-describedby"), "no hint to describe it");
  assert(!markup.includes("data-level-hint"), "no hint line");
});
