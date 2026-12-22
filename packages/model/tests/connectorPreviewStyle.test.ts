/**
 * @module
 * The style of the connector line drawn while a connector is dragged out (#515): the chosen style
 * read field by field, defaults for what is missing or malformed, the opacity floor, and a
 * hostile value that must never throw or reach `Object.prototype`.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, reportsOf } from "#test-kit";
import {
  CONNECTOR_STYLE_DEFAULTS,
  DEFAULT_PREVIEW_STYLE,
  MIN_PREVIEW_OPACITY,
  previewConnectorStyle,
} from "../blocks.ts";

Deno.test("nothing chosen is the default style", () => {
  assertEquals(previewConnectorStyle(undefined), { ...CONNECTOR_STYLE_DEFAULTS });
  assertEquals(previewConnectorStyle({}), DEFAULT_PREVIEW_STYLE);
  assertEquals(DEFAULT_PREVIEW_STYLE, { ...CONNECTOR_STYLE_DEFAULTS });
});

Deno.test("a chosen style is shown, each field left out at its default", () => {
  const style = previewConnectorStyle({
    width: 6,
    stroke: "dashed",
    color: "#ff0000",
    endCap: "none",
  });
  assertEquals(style.width, 6);
  assertEquals(style.stroke, "dashed");
  assertEquals(style.color, "#ff0000");
  assertEquals(style.endCap, "none");
  assertEquals(style.startCap, CONNECTOR_STYLE_DEFAULTS.startCap);
  assertEquals(style.opacity, 1);
});

Deno.test("one malformed field costs only itself", () => {
  const style = previewConnectorStyle({ width: "wide", stroke: "dotted", color: "teal-ish" });
  assertEquals(style.width, CONNECTOR_STYLE_DEFAULTS.width);
  assertEquals(style.color, "auto");
  assertEquals(style.stroke, "dotted");
});

Deno.test("opacity is raised to the floor, and the floor itself and above are kept", () => {
  assertEquals(previewConnectorStyle({ opacity: 0 }).opacity, MIN_PREVIEW_OPACITY);
  assertEquals(previewConnectorStyle({ opacity: -0 }).opacity, MIN_PREVIEW_OPACITY);
  assertEquals(previewConnectorStyle({ opacity: 0.1 }).opacity, MIN_PREVIEW_OPACITY);
  assertEquals(
    previewConnectorStyle({ opacity: MIN_PREVIEW_OPACITY }).opacity,
    MIN_PREVIEW_OPACITY,
  );
  assertEquals(previewConnectorStyle({ opacity: 0.6 }).opacity, 0.6);
});

Deno.test("numbers that are not widths read as the default width", () => {
  for (const width of [NaN, Infinity, -Infinity, 0, -0, -3, 25, 1e308, Number.MAX_VALUE, 2 ** 53]) {
    assertEquals(
      previewConnectorStyle({ width }).width,
      CONNECTOR_STYLE_DEFAULTS.width,
      `${width}`,
    );
  }
  assertEquals(previewConnectorStyle({ width: 1 }).width, 1);
  assertEquals(previewConnectorStyle({ width: 24 }).width, 24);
});

Deno.test("an opacity that is not a number reads as the default, never as NaN", () => {
  for (const opacity of [NaN, Infinity, -Infinity, 2, 1e308, "0.5", null]) {
    assertEquals(previewConnectorStyle({ opacity }).opacity, 1, `${opacity}`);
  }
});

Deno.test("values that are not a style read as the default", () => {
  for (const value of [null, 0, NaN, "", "width", true, [], [{ width: 6 }], () => 1, Symbol("x")]) {
    assertEquals(previewConnectorStyle(value), DEFAULT_PREVIEW_STYLE);
  }
});

Deno.test("the result is a fresh object, so a caller cannot change the default", () => {
  const first = previewConnectorStyle(undefined);
  assertEquals(first === DEFAULT_PREVIEW_STYLE, false);
  assertEquals(Object.isFrozen(DEFAULT_PREVIEW_STYLE), true);
});

Deno.test("prototype words as keys or values are no style and change nothing", () => {
  const before = Object.getOwnPropertyNames(Object.prototype).sort();
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(previewConnectorStyle({ [word]: 9 }), DEFAULT_PREVIEW_STYLE, word);
    assertEquals(
      previewConnectorStyle({ stroke: word, color: word, endCap: word }),
      DEFAULT_PREVIEW_STYLE,
      word,
    );
  }
  assertEquals(
    previewConnectorStyle(JSON.parse('{"__proto__": {"width": 9}}')),
    DEFAULT_PREVIEW_STYLE,
  );
  assertEquals(Object.getOwnPropertyNames(Object.prototype).sort(), before);
  assertEquals(Reflect.get({}, "width"), undefined);
});

Deno.test("an inherited field is not read", () => {
  const inherited = Object.create({ width: 9, stroke: "dashed" });
  assertEquals(previewConnectorStyle(inherited), DEFAULT_PREVIEW_STYLE);
});

Deno.test("a value whose getter throws, or a revoked proxy, reads as the default", async () => {
  const hostile = {
    get width(): number {
      throw new Error("boom");
    },
  };
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  // What each threw is reported to the watchdog of the thread, never dropped.
  const reports = await reportsOf(() => {
    assertEquals(previewConnectorStyle(hostile), DEFAULT_PREVIEW_STYLE);
    assertEquals(previewConnectorStyle(proxy), DEFAULT_PREVIEW_STYLE);
  });
  assertEquals(reports.length, 2);
  assertEquals(reports[0] instanceof Error && reports[0].message, "boom");
});

Deno.test("markup and look-alike text is a refused value, not a style", () => {
  const texts = ["<script>alert(1)</script>", "#ff00００", "‮#ff0000", "#ff0000​", "red; x"];
  for (const color of texts) {
    assertEquals(previewConnectorStyle({ color }).color, "auto", color);
  }
});

Deno.test("a huge object is read within the fields it knows", () => {
  const big: Record<string, number> = {};
  for (let i = 0; i < 20_000; i++) big[`key${i}`] = i;
  big["width"] = 5;
  assertEquals(previewConnectorStyle(big).width, 5);
});
