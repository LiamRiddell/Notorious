/**
 * @module
 * Tests for the measurement harness (../measure/, fiveStars 05): every target table in the
 * repository reads through the schema; hostile tables (a prototype name, a 10 MB file, a selector
 * or part with script-shaped text, an unknown property, a row with no place, a value of the
 * wrong kind) are refused with a ValidationError; the comparison passes within the rubric's
 * tolerances and fails just past them; the page script carries rows as data; and the report
 * lines and sheet index say Pass or Fail with what was measured.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes, assertThrows } from "@std/assert";
import { ValidationError } from "@notorious/validation";
import {
  deltaE,
  matches,
  parseColor,
  parseDuration,
  verdictLine,
  verdictOf,
} from "../measure/comparison.ts";
import {
  failuresOf,
  loadTargets,
  picturePath,
  reportLines,
  surfaceNames,
  zoomArgument,
} from "../measure/measure.ts";
import { questionOf, readingScript } from "../measure/pageReading.ts";
import { rowsFor } from "../measure/rows.ts";
import { escapeHtml, indexText, sheetHtml } from "../measure/sheet.ts";
import { MAX_TARGET_BYTES, readTargets, type TargetRow } from "../measure/targets.ts";

/**
 * A small valid table with one row, its fields overridden by `row`.
 */
function table(row: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 1,
    surface: "rail",
    description: "A test table",
    stories: [{ id: "board-toolrail--default" }],
    rows: [{
      name: "Island radius",
      selector: ".nui-toolbar",
      property: "radius",
      expect: 16,
      source: "The reference whiteboard audit §1",
      ...row,
    }],
    ...extra,
  });
}

/**
 * The one row of a table read from `row`.
 */
function rowOf(row: Record<string, unknown>): TargetRow {
  const [only] = readTargets(table(row)).rows;
  if (only === undefined) throw new ValidationError({ path: "test", message: "has no row" });
  return only;
}

Deno.test("measure: every target table in the repository reads, and the five surfaces are there", async () => {
  const names = await surfaceNames();
  for (
    const surface of ["rail", "contextToolbar", "titleBar", "itemMenu", "blockHeader", "fixture"]
  ) {
    assert(names.includes(surface), surface);
  }
  for (const name of names) {
    const file = await loadTargets(name);
    assertEquals(file.surface, name, "each table is named for its file");
    for (const row of file.rows) {
      assert(row.source.length > 0, `${name}: ${row.name} cites a source`);
    }
  }
});

Deno.test("measure: a hostile table is refused by the schema with a named error", () => {
  const refused = (source: string, why: string) =>
    assertThrows(() => readTargets(source), ValidationError, undefined, why);
  // Prototype names, at the top, in a row and in a story's arguments.
  refused(table().replace('{"version"', '{"__proto__":{},"version"'), "a prototype name");
  refused(table({ constructor: "x" }), "a prototype name in a row");
  refused(
    table({}, { stories: [{ id: "board-toolrail--default", args: { constructor: 1 } }] }),
    "in the arguments",
  );
  // Size, script-shaped text and markup.
  refused(" ".repeat(10 * 1024 * 1024) + table(), "a 10 MB file");
  refused(table({ selector: 'button"]);alert(1)//' }), "a script-shaped selector");
  refused(table({ selector: "<script>alert(1)</script>" }), "markup as a selector");
  refused(table({ selector: undefined, part: "Rail<img onerror=x>" }), "a script-shaped part");
  refused(table({ name: "<b>Island</b>" }), "markup in a name");
  // Rows that do not make sense.
  refused(table({ property: "behavior" }), "an unknown property");
  refused(table({ selector: undefined }), "a row with no place");
  refused(table({ part: "rail-island" }), "a row with both places");
  refused(table({ expect: "16px" }), "words for a length");
  refused(table({ property: "color", expect: 16 }), "a number for a color");
  refused(table({ property: "color", expect: "javascript:alert(1)" }), "a color that is not one");
  refused(table({}, { stories: [{ id: "Board Tool Rail" }] }), "a story id Storybook cannot make");
  refused(table({}, { version: 2 }), "a version it does not know");
  refused(table({}, { referenceShot: "../../secrets.png" }), "a shot outside the shots folder");
  refused("{ not json", "text that is not JSON");
  refused(table({ selector: "а.nui-toolbar" }), "a look-alike character in a selector");
});

Deno.test("measure: a table at the size limit still reads, one byte over is refused", () => {
  const source = table();
  const padded = source.padEnd(MAX_TARGET_BYTES, " ");
  assertEquals(readTargets(padded).rows.length, 1);
  assertThrows(() => readTargets(padded + " "), ValidationError, "larger than");
});

Deno.test("measure: a surface name that is not one is refused before any file is read", async () => {
  for (const name of ["../deno", "rail/../../x", "", "Rail", "__proto__", "x".repeat(41)]) {
    let refused = false;
    try {
      await loadTargets(name);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("not a surface name")) throw error;
      refused = true;
    }
    assert(refused, name);
  }
});

Deno.test("measure: lengths pass within 1 px and fail past it", () => {
  const row = rowOf({});
  assert(matches(row, 16));
  assert(matches(row, 15));
  assert(matches(row, 17));
  assert(matches(row, "16.5"));
  assertFalse(matches(row, 17.1));
  assertFalse(matches(row, 14.9));
  for (const hostile of [Number.NaN, Infinity, "", "normal", "16px; color: red"]) {
    assertFalse(matches(row, hostile), String(hostile));
  }
});

Deno.test("measure: a center passes within half a pixel of its container's and fails past it", () => {
  const row = rowOf({ property: "center-x", expect: 0, from: { selector: ".nui-toolbar" } });
  for (const near of [0, 0.5, -0.5, "0.25"]) assert(matches(row, near), String(near));
  for (const far of [0.51, -0.51, 1, Number.NaN, "", "centered"]) {
    assertFalse(matches(row, far), String(far));
  }
  // A center is read from a container: the question carries it, and words are not a center.
  assertEquals(questionOf(row).from, { part: null, selector: ".nui-toolbar" });
  assertThrows(() => rowOf({ property: "center-y", expect: "middle" }), ValidationError);
  assertThrows(() => rowOf({ property: "center-z", expect: 0 }), ValidationError);
});

Deno.test("measure: durations pass within one frame, in seconds or milliseconds", () => {
  const row = rowOf({ property: "transition-duration", expect: 120 });
  assert(matches(row, "0.12s"));
  assert(matches(row, "120ms"));
  assert(matches(row, "0.12s, 0.2s"), "the first of a list");
  assert(matches(row, "136ms"));
  assertFalse(matches(row, "0.2s"));
  assertFalse(matches(row, "0s"));
  assertEquals(parseDuration("fast"), null);
  assertEquals(parseDuration("1e999s"), null);
  assertEquals(parseDuration(Number.NaN), null);
});

Deno.test("measure: colors pass within delta E 2 and alpha 0.02", () => {
  const row = rowOf({ property: "background-color", expect: "#0d0c07" });
  assert(matches(row, "rgb(13, 12, 7)"));
  assert(matches(row, "rgb(14, 13, 8)"), "one step off on every channel");
  assertFalse(matches(row, "rgb(40, 40, 40)"));
  assertFalse(matches(row, "rgba(13, 12, 7, 0.5)"), "the right color at half alpha");
  assertFalse(matches(row, "transparent"));
  const glass = rowOf({ property: "background-color", expect: "rgba(255, 255, 255, 0.89)" });
  assert(matches(glass, "rgba(255, 255, 255, 0.9)"));
  assert(matches(glass, "rgb(255 255 255 / 89%)"));
  assertEquals(parseColor("#fff"), null, "three digits are not read");
  assertEquals(parseColor("rgb(300, 0, 0)"), null);
  assertEquals(parseColor("rgba(0, 0, 0, 2)"), null);
  const white = parseColor("#ffffff");
  const black = parseColor("#000000");
  if (white === null || black === null) {
    throw new ValidationError({ path: "test", message: "colors" });
  }
  assert(Math.abs(deltaE(white, black) - 100) < 0.01, "white to black is 100");
  assertEquals(deltaE(white, white), 0);
});

Deno.test("measure: words match exactly, counts and weights by number", () => {
  const shadow = rowOf({ property: "box-shadow", expect: "none" });
  assert(matches(shadow, "none"));
  assert(matches(shadow, " none "));
  assertFalse(matches(shadow, "rgba(0, 0, 0, 0.1) 0px 2px 4px 0px"));
  const count = rowOf({ property: "count", expect: 0 });
  assert(matches(count, 0));
  assertFalse(matches(count, 1));
  const weight = rowOf({ property: "font-weight", expect: 500 });
  assert(matches(weight, "500"));
  assertFalse(matches(weight, "400"));
});

Deno.test("measure: a verdict names what was measured, and a missing part fails", () => {
  const row = rowOf({ token: "radius-island" });
  const missing = verdictOf(row, { found: false });
  assertFalse(missing.pass);
  assertEquals(missing.measured, "not on the page");
  const off = verdictOf(row, { found: true, value: 10.004 });
  assertFalse(off.pass);
  assertEquals(off.measured, "10");
  assertStringIncludes(
    verdictLine(off),
    "Fail  Island radius: radius expected 16 (radius-island), measured 10",
  );
  assertStringIncludes(verdictLine(verdictOf(row, { found: true, value: 16 })), "Pass");
  const long = verdictOf(rowOf({ property: "box-shadow", expect: "none" }), {
    found: true,
    value: "x".repeat(10_000),
  });
  assertEquals(long.measured.length, 200, "a long reading is cut in the report");
});

Deno.test("measure: rows hold in their story and theme only", () => {
  const file = readTargets(JSON.stringify({
    version: 1,
    surface: "rail",
    description: "Rows by story and theme",
    stories: [{ id: "a--one" }, { id: "a--two" }],
    rows: [
      { name: "Every", selector: ".x", property: "width", expect: 1, source: "s" },
      { name: "Dark", selector: ".x", property: "width", expect: 1, source: "s", theme: "dark" },
      { name: "Two", selector: ".x", property: "width", expect: 1, source: "s", story: "a--two" },
    ],
  }));
  assertEquals(rowsFor(file, "a--one", "light").map((row) => row.name), ["Every"]);
  assertEquals(rowsFor(file, "a--two", "dark").map((row) => row.name), ["Every", "Dark", "Two"]);
});

Deno.test("measure: the page script carries rows as data, never as code", () => {
  const row = rowOf({ name: 'Quote " and backslash \\ in a name', selector: "[aria-label='x']" });
  const script = readingScript([row]);
  assertStringIncludes(script, JSON.stringify([questionOf(row)]));
  assert(script.startsWith("(") && script.includes("querySelectorAll"));
  assertFalse(script.includes("Quote"), "a row's name never reaches the page");
  assertEquals(questionOf(rowOf({ from: { selector: ".board" } })).from, {
    part: null,
    selector: ".board",
  });
});

Deno.test("measure: the report says Pass or Fail per row and counts the failures", () => {
  const row = rowOf({});
  const report = {
    surface: "rail",
    stories: [{
      story: "board-toolrail--default",
      theme: "light" as const,
      zoom: 25,
      failure: null,
      verdicts: [verdictOf(row, { found: true, value: 16 }), verdictOf(row, { found: false })],
      picture: "rail/board-toolrail--default-light-25.png",
    }, {
      story: "board-toolrail--missing",
      theme: "dark" as const,
      zoom: null,
      failure: "not in the build",
      verdicts: [verdictOf(row, { found: false })],
      picture: null,
    }],
  };
  // One story read with its picture, one missing from the build with none.
  const lines = reportLines(report);
  assertEquals(lines[0], "Surface rail");
  assertStringIncludes(lines.join("\n"), "board-toolrail--default (light at 25%): 1 of 2 pass");
  assertStringIncludes(lines.join("\n"), "The story could not be read: not in the build");
  assertStringIncludes(
    lines.join("\n"),
    "Picture: dist/measure/rail/board-toolrail--default-light-25.png",
  );
  assertEquals(failuresOf(report), 2);
});

Deno.test("measure: the sheet escapes every word it shows", () => {
  assertEquals(
    escapeHtml(`<img src=x onerror="a">&'`),
    "&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;",
  );
  const verdict = { ...verdictOf(rowOf({}), { found: true, value: "<script>alert(1)</script>" }) };
  const html = sheetHtml("rail", "board-toolrail--default", [verdict]);
  assertFalse(html.includes("<script>alert"), "measured text is shown as text");
  const file = readTargets(table({}, { referenceShot: "28-frame-flyout.png" }));
  const index = indexText(file, {
    story: "board-toolrail--default",
    theme: "light",
    zoom: null,
    failure: null,
    verdicts: [{ ...verdict, measured: "a | b" }],
    picture: null,
  }, "2026-11-19");
  assertStringIncludes(index, "0 of 1 rows pass.");
  assertStringIncludes(index, "a / b", "a bar in a reading cannot break the table");
  assertStringIncludes(index, "`28-frame-flyout.png`");
});

Deno.test("measure: a table's zoom in percent opens the story at its factor, and each picture is named by story, theme and zoom", () => {
  assertEquals([25, 100, 400].map(zoomArgument), [0.25, 1, 4]);
  assertEquals(
    picturePath("comments", "board-comments--pin-and-card-measured", "dark", 400),
    "comments/board-comments--pin-and-card-measured-dark-400.png",
  );
  assertEquals(
    picturePath("rail", "board-toolrail--default", "light", null),
    "rail/board-toolrail--default-light.png",
  );
});

Deno.test("measure: the comments table reads the pin, chip, leader and card at 25, 100 and 400%", async () => {
  const file = await loadTargets("comments");
  assertEquals(file.stories.map((story) => story.zooms), [[25, 100, 400]]);
  const names = file.rows.map((row) => row.name).join("\n");
  for (const part of ["Pin", "chip", "Leader", "Card", "Composer"]) {
    assertStringIncludes(names, part);
  }
});
