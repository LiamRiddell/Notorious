import { assertEquals } from "@std/assert";
import { moreOfRow, type ScrollableTarget, scrollFocusedCardIn } from "../src/homeStartRow.tsx";

Deno.test("moreOfRow: a row that fits has nothing more either way", () => {
  assertEquals(moreOfRow(0, 800, 800), { before: false, after: false });
  assertEquals(moreOfRow(0, 800, 800.5), { before: false, after: false });
});

Deno.test("moreOfRow: at the start only the end has more, at the end only the start", () => {
  assertEquals(moreOfRow(0, 400, 900), { before: false, after: true });
  assertEquals(moreOfRow(250, 400, 900), { before: true, after: true });
  assertEquals(moreOfRow(500, 400, 900), { before: true, after: false });
});

Deno.test("moreOfRow: less than a pixel from an end is that end", () => {
  assertEquals(moreOfRow(0.4, 400, 900), { before: false, after: true });
  assertEquals(moreOfRow(499.5, 400, 900), { before: true, after: false });
});

Deno.test("moreOfRow: a right-to-left row scrolls by negative amounts", () => {
  assertEquals(moreOfRow(-250, 400, 900), { before: true, after: true });
  assertEquals(moreOfRow(-500, 400, 900), { before: true, after: false });
});

Deno.test("moreOfRow: measures that are not numbers say there is no more", () => {
  assertEquals(moreOfRow(Number.NaN, 400, 900), { before: false, after: false });
  assertEquals(moreOfRow(0, Number.POSITIVE_INFINITY, 900), { before: false, after: false });
  assertEquals(moreOfRow(0, 400, Number.NaN), { before: false, after: false });
});

/**
 * A target that records what it was asked to scroll into view.
 */
function recording(): { target: ScrollableTarget; asked: ScrollIntoViewOptions[] } {
  const asked: ScrollIntoViewOptions[] = [];
  return { target: { scrollIntoView: (options) => void asked.push(options) }, asked };
}

Deno.test("scrollFocusedCardIn: a card or an inner control is asked for the nearest edge, at once", () => {
  const one = recording();
  scrollFocusedCardIn(one.target);
  assertEquals(one.asked, [{ block: "nearest", inline: "nearest", behavior: "instant" }]);
});

Deno.test("scrollFocusedCardIn: hostile: a target that is not an element is left alone", () => {
  scrollFocusedCardIn(null);
});

Deno.test("scrollFocusedCardIn: never centers or smooths, so a shown card does not move", () => {
  const one = recording();
  scrollFocusedCardIn(one.target);
  scrollFocusedCardIn(one.target);
  for (const options of one.asked) {
    assertEquals([options.block, options.inline, options.behavior], [
      "nearest",
      "nearest",
      "instant",
    ]);
  }
});
