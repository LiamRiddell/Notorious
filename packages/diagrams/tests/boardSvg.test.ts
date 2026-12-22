/**
 * @module
 * The check the board's SVG picture passes before it is written into a person's folder or handed
 * to an agent (#1735, ADR-0513): the drawing check, with one exception, a raster picture embedded
 * as a `data:` address on an `image` element. Everything else that could run or load is refused
 * whole.
 */
import { assert, assertEquals } from "@std/assert";
import { boardSvgProblem, MAX_BOARD_SVG } from "../module.ts";
import { assertFasterThan } from "#test-kit";

const OPEN =
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="9" height="9">';

Deno.test("the board's SVG may embed a raster picture as a data address, and a plain drawing passes", () => {
  assertEquals(boardSvgProblem(`${OPEN}<path d="M0 0L9 9"/></svg>`), null);
  for (const type of ["png", "jpeg", "gif", "webp"]) {
    const image =
      `<image x="0" y="0" width="4" height="4" xlink:href="data:image/${type};base64,AAAA"/>`;
    assertEquals(boardSvgProblem(`${OPEN}${image}</svg>`), null, type);
  }
});

Deno.test("hostile: a data SVG, an outside address, a script or a handler is refused whole", () => {
  const refused = [
    `<image xlink:href="data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4="/>`,
    `<image xlink:href="data:text/html;base64,AAAA"/>`,
    `<image xlink:href="https://example.com/a.png"/>`,
    `<image xlink:href="file:///C:/secret.png"/>`,
    `<image xlink:href="javascript:alert(1)"/>`,
    `<image href="https://example.com/a.png"/>`,
    `<a xlink:href="data:image/png;base64,AAAA"><path d="M0 0"/></a>`,
    `<use xlink:href="data:image/png;base64,AAAA"/>`,
    `<image xlink:href="data:image/png;base64,AAAA" onload="alert(1)"/>`,
    `<script>alert(1)</script>`,
    `<foreignObject><iframe src="x"></iframe></foreignObject>`,
    `<path style="fill:url(https://example.com/x)" d="M0 0"/>`,
    `<style>@import "x.css";</style>`,
  ];
  for (const element of refused) {
    const problem = boardSvgProblem(`${OPEN}${element}</svg>`);
    assert(problem !== null, element);
  }
});

Deno.test("hostile: a document that is no SVG, or past 16 MB, is refused", () => {
  assert(boardSvgProblem("<html></html>") !== null);
  assert(boardSvgProblem("") !== null);
  assert(boardSvgProblem(`${OPEN}${" ".repeat(MAX_BOARD_SVG)}</svg>`) !== null);
  // Pictures are set aside before the vector part is measured, so a board of large pictures passes
  // and a vector drawing of 9 MB passes too: the board has its own limit.
  const big = `data:image/png;base64,${"A".repeat(10 * 1024 * 1024)}`;
  assertEquals(boardSvgProblem(`${OPEN}<image xlink:href="${big}"/></svg>`), null);
  assertEquals(boardSvgProblem(`${OPEN}${" ".repeat(9 * 1024 * 1024)}</svg>`), null);
});

Deno.test("hostile: sixteen megabytes of unclosed image tags are read in well under a second", () => {
  const open = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">';
  const hostile = open + "<image ".repeat(Math.floor((MAX_BOARD_SVG - open.length) / 7));
  const started = performance.now();
  boardSvgProblem(hostile);
  assertFasterThan(performance.now() - started, 1_000, "the scan is linear in the document");
});

Deno.test("a board's SVG between 8 and 16 MB of drawing is the board's own size to judge, not a diagram's", () => {
  const open = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">';
  const path = '<path d="M0 0L9 9"/>';
  const drawing = open + path.repeat(Math.floor((12 * 1024 * 1024) / path.length)) + "</svg>";
  assertEquals(boardSvgProblem(drawing), null);
});
