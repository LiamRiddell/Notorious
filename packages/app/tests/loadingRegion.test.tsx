/**
 * @module
 * The loading region (§4.11.4, #1716): a wait under `duration-fast` draws nothing, a drawn
 * skeleton stays at least `duration-swap`, its rows fit its box and never more, the region is
 * `aria-busy` while it waits and its content lands with no busy mark, and hostile sizes and counts
 * draw nothing rather than throw.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { DURATION } from "@notorious/ui/motion";
import { translate } from "../src/language.ts";
import {
  itemCount,
  LoadingRegion,
  MOST_SKELETON_ROWS,
  regionShown,
  rowsThatFit,
} from "../src/loadingRegion.tsx";

const FAST = DURATION["duration-fast"];
const SWAP = DURATION["duration-swap"];

Deno.test("loading region: a wait under duration-fast draws nothing, and a longer one its skeleton", () => {
  assertEquals(regionShown(true, 0, null), "nothing");
  assertEquals(regionShown(true, FAST - 1, null), "nothing");
  assertEquals(regionShown(true, FAST, null), "skeleton");
  assertEquals(regionShown(true, FAST * 40, 0), "skeleton");
});

Deno.test("loading region: content that came within duration-fast is drawn at once", () => {
  assertEquals(regionShown(false, 0, null), "content");
});

Deno.test("loading region: a drawn skeleton stays at least duration-swap, then gives way", () => {
  assertEquals(regionShown(false, 0, 0), "skeleton");
  assertEquals(regionShown(false, 0, SWAP - 1), "skeleton");
  assertEquals(regionShown(false, 0, SWAP), "content");
  assertEquals(regionShown(false, 0, SWAP * 10), "content");
});

Deno.test("loading region: hostile times never throw and keep the skeleton or the content", () => {
  assertEquals(regionShown(true, Number.NaN, null), "nothing");
  assertEquals(regionShown(true, -5, null), "nothing");
  assertEquals(regionShown(true, Number.POSITIVE_INFINITY, null), "skeleton");
  // A clock that went backwards keeps the skeleton until its time is really up.
  assertEquals(regionShown(false, 0, -100), "skeleton");
  assertEquals(regionShown(false, 0, Number.NaN), "content");
});

Deno.test("loading region: as many rows as fit the box, at least one, never more", () => {
  assertEquals(rowsThatFit(400, 40), 10);
  assertEquals(rowsThatFit(419, 40), 10);
  assertEquals(rowsThatFit(39, 40), 1);
  assertEquals(rowsThatFit(40, 40), 1);
  assertEquals(rowsThatFit(1_000_000, 1), MOST_SKELETON_ROWS);
});

Deno.test("loading region: a box or a row that cannot be measured draws no rows", () => {
  for (
    const [height, row] of [
      [0, 40],
      [400, 0],
      [-1, 40],
      [400, -40],
      [Number.NaN, 40],
      [
        400,
        Number.NaN,
      ],
      [Number.POSITIVE_INFINITY, 40],
      [400, Number.POSITIVE_INFINITY],
    ]
  ) {
    assertEquals(rowsThatFit(height ?? 0, row ?? 0), 0, `${height} by ${row}`);
  }
});

Deno.test("loading region: while busy the frame paints at once, busy, with no rows yet and no words", () => {
  const html = renderToStaticMarkup(
    <LoadingRegion busy region="Activity" count={0} rowHeight={40}>
      <p>content</p>
    </LoadingRegion>,
  );
  assertStringIncludes(html, 'aria-busy="true"');
  assertStringIncludes(html, 'data-loading-region="nothing"');
  assertStringIncludes(html, 'data-region-skeleton=""');
  assertStringIncludes(html, 'aria-hidden="true"');
  assertFalse(html.includes("content</p>"));
  assertStringIncludes(html, 'role="status"');
  assert(html.includes('aria-live="polite" class="sr-only"></p>'), html);
});

Deno.test("loading region: content that is already in is drawn with no busy mark and no fade", () => {
  const html = renderToStaticMarkup(
    <LoadingRegion busy={false} region="History" count={3} rowHeight={64}>
      <p>content</p>
    </LoadingRegion>,
  );
  assertFalse(html.includes("aria-busy"));
  assertStringIncludes(html, 'data-loading-region="content"');
  assertStringIncludes(html, "content</p>");
  assertFalse(html.includes("data-region-skeleton"));
  assertFalse(html.includes("starting:opacity-0"));
  assertStringIncludes(html, "motion-reduce:transition-none");
});

Deno.test("loading region: a hostile name and count are drawn as text and never throw", () => {
  const name = '"><img src=x onerror=alert(1)><script>alert(2)</script>';
  for (const count of [Number.NaN, -3, Number.POSITIVE_INFINITY, 2.5]) {
    const html = renderToStaticMarkup(
      <LoadingRegion busy={false} region={name} count={count} rowHeight={Number.NaN}>
        {null}
      </LoadingRegion>,
    );
    assertFalse(html.includes("<script>"));
  }
});

Deno.test("loading region: the announcement names the region and a whole count of items", () => {
  assertEquals(itemCount(24), 24);
  assertEquals(itemCount(2.5), 2);
  assertEquals(itemCount(-3), 0);
  assertEquals(itemCount(Number.NaN), 0);
  assertEquals(itemCount(Number.POSITIVE_INFINITY), 0);
  assertEquals(
    translate("loading.region", { region: "Activity", count: 1 }),
    "Activity loaded, 1 item",
  );
  assertEquals(
    translate("loading.region", { region: "Comments", count: 24 }),
    "Comments loaded, 24 items",
  );
});
