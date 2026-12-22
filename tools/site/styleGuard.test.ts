/**
 * @module
 * Tests of the style guard: the website's own CSS holds only kit tokens, never a raw color or a
 * raw pixel value. The last test runs the guard on the real site.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl } from "@std/path";
import {
  checkSiteStyles,
  describeViolations,
  htmlStyles,
  scanCss,
  valueText,
} from "./styleGuard.ts";

const found = (css: string): string[] => scanCss(css, "x.css").map((item) => item.value);

Deno.test("scanCss: flags hex colors, color functions and color names", () => {
  assertEquals(found(".a { color: #fff; }"), ["#fff"]);
  assertEquals(found(".a { color: #0A0A0AFF; }"), ["#0A0A0AFF"]);
  assertEquals(found(".a { color: rgb(0 0 0); }"), ["rgb("]);
  assertEquals(found(".a { color: RGBA(0, 0, 0, .5); }"), ["RGBA("]);
  assertEquals(found(".a { color: hsl(10 20% 30%); }"), ["hsl("]);
  assertEquals(found(".a { color: oklch(0.5 0.1 200); }"), ["oklch("]);
  assertEquals(found(".a { background: white; }"), ["white"]);
  assertEquals(found(".a { border-color: Black; }"), ["Black"]);
});

Deno.test("scanCss: flags pixel values other than 0 and the 1px hairline", () => {
  assertEquals(found(".a { padding: 8px; }"), ["8px"]);
  assertEquals(found(".a { margin: -8px; }"), ["-8px"]);
  assertEquals(found(".a { width: 1.5px; }"), ["1.5px"]);
  assertEquals(found(".a { width: 10PX; }"), ["10PX"]);
  assertEquals(found("@media (max-width: 600px) { .a { top: 0; } }"), ["600px"]);
  assertEquals(found(".a { gap: calc(var(--space-unit) * 2 + 4px); }"), ["4px"]);
});

Deno.test("scanCss: lets tokens, em units, zero and the hairline through", () => {
  const clean = `
    .a { color: var(--foreground); background: color-mix(in srgb, var(--selection) 18%, var(--card)); }
    .a { padding: var(--space-4) 0; border: 1px solid var(--border); outline: 0px; }
    .a { width: calc(var(--space-unit) * 250); margin: 0 auto; gap: 1.5rem; max-width: 60ch; }
    .a { color: transparent; border-color: currentColor; box-shadow: var(--shadow-card); }
    @media (max-width: 40em) { .b { display: none; } }
  `;
  assertEquals(found(clean), []);
});

Deno.test("scanCss: ignores comments, strings, urls, custom property names and selectors", () => {
  const css = `
    /* a #fff comment with 12px and red */
    .red-flag, #main, .white, .x-8px { content: "red 12px #fff"; background: url("a-12px.svg#red"); }
    .a { --palette-white: var(--palette-black); color: var(--palette-white); }
    .a { font-family: "Bricolage Grotesque"; }
  `;
  assertEquals(found(css), []);
});

Deno.test("scanCss: reports the line of a value", () => {
  const violations = scanCss("a {\n  color: red;\n  width: 3px;\n}", "site.css");
  assertEquals(violations.map((item) => [item.line, item.kind, item.value]), [
    [2, "color", "red"],
    [3, "pixels", "3px"],
  ]);
  assert(describeViolations(violations).includes("site.css:2 raw color red"));
});

Deno.test("scanCss: hostile input does not hang or throw", () => {
  const long = `.a { padding: ${"1px ".repeat(50_000)}; }`;
  assertEquals(found(long), []);
  assertEquals(found("{{{{ }}}} ;;;; /* unclosed"), []);
  assertEquals(found(`.a { color: ${"#".repeat(10_000)}; }`), []);
  assertEquals(valueText("a\nb\n/* c\nd */\ne").split("\n").length, 5);
});

Deno.test("htmlStyles: reads style blocks and style attributes of a page source", () => {
  const html = `<style>.a { color: red }</style><p style="margin: 5px">x</p><p class="style">y</p>`;
  assertEquals(found(htmlStyles(html)), ["red", "5px"]);
  assertEquals(htmlStyles("<p>no styles</p>"), "");
});

Deno.test("site: the site's own CSS and page styles hold no raw color and no raw pixel value", async () => {
  const siteFolder = fromFileUrl(new URL("../../site", import.meta.url));
  const violations = await checkSiteStyles(siteFolder);
  assertEquals(violations, [], `raw values:\n${describeViolations(violations)}`);
});
