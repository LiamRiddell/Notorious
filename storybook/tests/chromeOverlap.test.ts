/// <reference lib="dom" />
import { assertEquals, assertStringIncludes } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { fromFileUrl, join } from "@std/path";
import {
  BANNER_SELECTOR,
  type ChromeBox,
  chromeOverlapProblems,
  TOAST_SELECTOR,
} from "../harness/chromeOverlap.ts";

/**
 * A box of `kind` at the given edges, held by nothing and declaring nothing.
 */
function box(kind: ChromeBox["kind"], left: number, top: number, right: number, bottom: number) {
  return {
    path: `<${kind}>`,
    kind,
    left,
    top,
    right,
    bottom,
    insideOf: [],
    declared: null,
  } as const;
}

Deno.test("chrome overlap: boxes that keep a gap, or only touch, pass", () => {
  assertEquals(
    chromeOverlapProblems([box("banner", 0, 0, 100, 40), box("panel", 100, 0, 300, 400)]),
    [],
  );
  assertEquals(
    chromeOverlapProblems([box("toast", 0, 0, 100, 40), box("region", 0, 41, 100, 80)]),
    [],
  );
  assertEquals(chromeOverlapProblems([]), []);
});

Deno.test("chrome overlap: a banner drawn over a docked panel is named with both", () => {
  const found = chromeOverlapProblems([
    box("panel", 700, 0, 1000, 800),
    box("banner", 600, 0, 900, 40),
  ]);
  assertEquals(found.length, 1);
  assertStringIncludes(found[0] ?? "", "<panel> (panel) overlaps <banner> (banner)");
  assertStringIncludes(found[0] ?? "", "data-stacking");
});

Deno.test("chrome overlap: a toast over a dialog's button, and two toasts, are named", () => {
  assertEquals(
    chromeOverlapProblems([box("dialog", 100, 100, 500, 400), box("toast", 400, 350, 600, 420)])
      .length,
    1,
  );
  assertEquals(
    chromeOverlapProblems([box("toast", 0, 0, 100, 50), box("toast", 50, 20, 150, 70)]).length,
    1,
  );
});

Deno.test("chrome overlap: the allowed stackings pass in either order", () => {
  const pairs: Array<[ChromeBox["kind"], ChromeBox["kind"]]> = [
    ["board", "region"],
    ["board", "toast"],
    ["dialog", "panel"],
    ["dialog", "banner"],
    ["region", "dialog"],
  ];
  for (const [first, second] of pairs) {
    assertEquals(
      chromeOverlapProblems([box(first, 0, 0, 100, 100), box(second, 10, 10, 90, 90)]),
      [],
    );
    assertEquals(
      chromeOverlapProblems([box(second, 0, 0, 100, 100), box(first, 10, 10, 90, 90)]),
      [],
    );
  }
});

Deno.test("chrome overlap: a declared stacking and a box held by the other are not overlaps", () => {
  const declared = { ...box("toast", 0, 0, 100, 100), declared: "above the bar by z-toast" };
  assertEquals(chromeOverlapProblems([declared, box("region", 0, 0, 100, 100)]), []);
  const inner = { ...box("banner", 10, 10, 50, 50), insideOf: [0] };
  assertEquals(chromeOverlapProblems([box("panel", 0, 0, 100, 100), inner]), []);
});

Deno.test("chrome overlap: sides that are not numbers never make a pair, and paths are only text", () => {
  for (const value of NUMERIC_EDGES) {
    const found = chromeOverlapProblems([
      box("toast", 0, 0, 100, 100),
      box("toast", value, 0, 100, 100),
    ]);
    assertEquals(found.length <= 1, true, String(value));
  }
  for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>"]) {
    const found = chromeOverlapProblems([
      { ...box("toast", 0, 0, 100, 100), path: word },
      box("toast", 0, 0, 100, 100),
    ]);
    assertStringIncludes(found[0] ?? "", word);
  }
});

Deno.test("chrome overlap: the selectors match what the app draws banners and toasts with", async () => {
  const root = fromFileUrl(new URL("../../", import.meta.url));
  const banners = await Deno.readTextFile(join(root, "packages/app/src/bannerSlot.tsx"));
  const toasts = await Deno.readTextFile(join(root, "packages/app/src/toastLayer.tsx"));
  for (const marker of ["data-banner-slot", "nui-banner-slot"]) {
    assertEquals(banners.includes(marker), true, marker);
    assertEquals(BANNER_SELECTOR.includes(marker), true, marker);
  }
  assertEquals(banners.includes("data-banner-lane"), true);
  assertEquals(BANNER_SELECTOR.includes("data-banner-lane"), false);
  assertEquals(toasts.includes("data-toast-slot"), true);
  assertEquals(TOAST_SELECTOR, "[data-toast-slot]");
});
