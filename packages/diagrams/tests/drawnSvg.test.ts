/**
 * @module
 * The check every drawing passes before it is shown (#1263, ADR-0334): a plain Mermaid drawing
 * passes and keeps its own parts (`url(#marker)`, `xmlns`); a script, an event handler, an
 * embedded page, a script address however it is spelled, and any outside address are refused
 * whole. Its natural size is read from its `viewBox` and written on its root.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, TEXT_EDGES } from "#test-kit";
import {
  drawnSize,
  drawnSvgProblem,
  MAX_DRAWN_SIDE,
  MAX_DRAWN_SVG,
  sizedSvg,
  UNSAFE_DRAWING,
} from "../module.ts";

/**
 * A drawing shaped as Mermaid writes one: a root at 100% wide with a max-width and a viewBox, a
 * style, a marker the lines point at with `url(#...)`, and labels as SVG text.
 */
const DRAWN = '<svg id="notorious-diagram-1" width="100%" xmlns="http://www.w3.org/2000/svg" ' +
  'xmlns:xlink="http://www.w3.org/1999/xlink" style="max-width: 240.5px; background-color: white;" ' +
  'viewBox="0 0 240.5 120" role="graphics-document document" aria-roledescription="flowchart-v2">' +
  "<style>#notorious-diagram-1{font-family:trebuchet ms;}</style>" +
  '<marker id="arrow"><path d="M 0 0 L 10 5"/></marker>' +
  '<path d="M 10 10 L 100 10" marker-end="url(#arrow)"/>' +
  "<text>Plan &lt;b&gt; on time</text></svg>";

Deno.test("drawn svg: a plain drawing passes and keeps its own parts", () => {
  assertEquals(drawnSvgProblem(DRAWN), null);
  assertEquals(drawnSize(DRAWN), { width: 241, height: 120 });
});

Deno.test("drawn svg: its size is written on its root, keeping the rest of its style", () => {
  const sized = sizedSvg(DRAWN, { width: 241, height: 120 });
  assert(sized.startsWith('<svg width="241" height="120" id="notorious-diagram-1"'), sized);
  assert(!sized.includes("100%") && !sized.includes("max-width"), sized);
  assert(sized.includes("background-color: white;"), sized);
  assertEquals(drawnSvgProblem(sized), null);
  assertEquals(drawnSize(sized), { width: 241, height: 120 });
});

Deno.test("drawn svg: a size from width and height when there is no viewBox", () => {
  assertEquals(drawnSize('<svg width="300" height="200px"></svg>'), { width: 300, height: 200 });
  assertEquals(drawnSize('<svg width="100%"></svg>'), null);
  assertEquals(drawnSize('<svg viewBox="0 0 0 10"></svg>'), null);
  assertEquals(drawnSize(`<svg viewBox="0 0 ${MAX_DRAWN_SIDE + 1} 10"></svg>`), null);
  assertEquals(drawnSize('<svg viewBox="0 0 NaN 10"></svg>'), null);
  assertEquals(drawnSize("<div></div>"), null);
});

Deno.test("hostile: script, handlers and embedded pages are refused whole", () => {
  const unsafe = [
    "<script>alert(1)</script>",
    "<SCRIPT >alert(1)</SCRIPT>",
    '<g onload="alert(1)"></g>',
    "<g/onclick=alert(1)></g>",
    '<text ONMOUSEOVER = "x">a</text>',
    '<foreignObject><iframe src="x"></iframe></foreignObject>',
    "<object data=x></object>",
    "<embed src=x>",
    '<a href="javascript:alert(1)">x</a>',
    '<a xlink:href=" java\tscript:alert(1)">x</a>',
    '<a href="&#106;avascript:alert(1)">x</a>',
    '<a href="&#x6A;avascript:alert(1)">x</a>',
    "<link rel=stylesheet href=x>",
    "<meta http-equiv=refresh>",
  ];
  for (const part of unsafe) {
    const svg = DRAWN.replace("</svg>", `${part}</svg>`);
    assertEquals(drawnSvgProblem(svg)?.message, UNSAFE_DRAWING, part);
  }
});

Deno.test("hostile: any address outside the drawing is refused, its own parts are not", () => {
  const outside = [
    '<image href="https://evil.example/x.png"/>',
    '<image xlink:href="//evil.example/x.png"/>',
    '<image href="file:///C:/Users/x.png"/>',
    '<image href="data:text/html,x"/>',
    "<image src=http://evil.example/x.png />",
    "<style>@import 'https://evil.example/x.css';</style>",
    '<rect style="fill: url(https://evil.example/x.svg#a)"/>',
    "<rect style=\"fill: url('//evil.example/x.svg')\"/>",
    '<use href="other.svg#a"/>',
  ];
  for (const part of outside) {
    const svg = DRAWN.replace("</svg>", `${part}</svg>`);
    assertEquals(drawnSvgProblem(svg)?.message, UNSAFE_DRAWING, part);
  }
  // Words in labels are text the library encoded, never read as addresses or handlers.
  const own = [
    '<use href="#arrow"/>',
    '<rect fill="url(#gradient)"/>',
    "<text>on = off</text>",
    "<text>&lt;img src=x onerror=alert(1)&gt;</text>",
    "<text>javascript: the good parts, url(https://example.com)</text>",
  ];
  for (const part of own) {
    assertEquals(drawnSvgProblem(DRAWN.replace("</svg>", `${part}</svg>`)), null, part);
  }
});

Deno.test("hostile: what is not SVG, or past the size limit, is refused", () => {
  assertEquals(drawnSvgProblem("<html><svg></svg></html>")?.message, "The library drew no SVG");
  assertEquals(drawnSvgProblem("")?.message, "The library drew no SVG");
  const huge = `<svg>${"x".repeat(MAX_DRAWN_SVG)}</svg>`;
  assert(drawnSvgProblem(huge)?.message.includes("too large"));
  for (const edge of TEXT_EDGES) assert(drawnSvgProblem(edge) !== null, edge.slice(0, 20));
});

Deno.test("hostile: a million style tags before one closing tag cost one read of the sheet, not one each", () => {
  // Each `<style>` once opened a read to the closing tag: a million of them were a million reads
  // of megabytes, a stalled core. The sheet is read once and the walk goes on after it.
  const many = "<style>".repeat(Math.floor(MAX_DRAWN_SVG / 8));
  const started = performance.now();
  assertEquals(drawnSvgProblem(`<svg>${many}</style></svg>`), null);
  // The same document with something outside the drawing in the sheet is refused, as it was.
  assertEquals(
    drawnSvgProblem(`<svg>${many}@import 'https://evil.example/x.css';</style></svg>`)?.message,
    UNSAFE_DRAWING,
  );
  // No closing tag: the sheet runs to the end of the text and is read once too.
  assertEquals(drawnSvgProblem(`<svg>${many}`), null);
  assertFasterThan(performance.now() - started, 5_000, "a few reads of the text, not a million");
});

Deno.test("a style sheet is read whole and the tags after it are still read", () => {
  const sheet = "<style>.a{fill:red}</style>";
  assertEquals(drawnSvgProblem(DRAWN.replace("</svg>", `${sheet}</svg>`)), null);
  // What follows a sheet is checked as it always was.
  for (const after of ['<rect onclick="x()"/>', '<use href="https://evil.example/a.svg#b"/>']) {
    assertEquals(
      drawnSvgProblem(DRAWN.replace("</svg>", `${sheet}${after}</svg>`))?.message,
      UNSAFE_DRAWING,
      after,
    );
  }
  // Tags written inside a sheet are its text: they are not read as elements of the drawing.
  assertEquals(
    drawnSvgProblem(DRAWN.replace("</svg>", "<style>.a{content:'<b onclick=x>'}</style></svg>")),
    null,
  );
});
