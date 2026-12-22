import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  BRAND_COLORS,
  BrandError,
  CLOVER,
  MARK_MAX_PX,
  MARK_MIN_PX,
  markSvg,
  usesSmallCut,
} from "../module.ts";

const brand = new URL("../brand/", import.meta.url);

Deno.test("brand: colors match the exported tokens", async () => {
  const tokens = JSON.parse(await Deno.readTextFile(new URL("tokens.json", brand)));
  assertEquals({ ...BRAND_COLORS }, tokens.color);
});

Deno.test("brand: geometry matches the exported mark and small cut", async () => {
  const full = await Deno.readTextFile(new URL("svg/mark/clover-accent.svg", brand));
  const small = await Deno.readTextFile(new URL("svg/mark/clover-small-accent.svg", brand));
  for (const svg of [full, small]) {
    assertStringIncludes(svg, `viewBox="${CLOVER.viewBox}"`);
    assertStringIncludes(svg, `d="${CLOVER.outline}"`);
    assertStringIncludes(svg, `stroke-width="${CLOVER.stroke}"`);
  }
  assertStringIncludes(full, `r="${CLOVER.ringRadius}"`);
  assertStringIncludes(small, `r="${CLOVER.smallCutRingRadius}"`);
});

Deno.test("brand: draws the mark in each color", () => {
  assertStringIncludes(markSvg({ size: 32 }), `stroke="${BRAND_COLORS.accent}"`);
  assertStringIncludes(markSvg({ size: 32, color: "ink" }), `stroke="${BRAND_COLORS.ink}"`);
  assertStringIncludes(markSvg({ size: 32, color: "white" }), `stroke="${BRAND_COLORS.white}"`);
});

Deno.test("brand: the small cut starts below 24 px", () => {
  assert(usesSmallCut(16));
  assert(usesSmallCut(23.99));
  assert(!usesSmallCut(24));
  assertStringIncludes(markSvg({ size: 23 }), `r="${CLOVER.smallCutRingRadius}"`);
  assertStringIncludes(markSvg({ size: 24 }), `r="${CLOVER.ringRadius}"`);
});

Deno.test("brand: sizes at and beyond the limits", () => {
  assertStringIncludes(markSvg({ size: MARK_MIN_PX }), `width="16"`);
  assertStringIncludes(markSvg({ size: MARK_MAX_PX }), `width="4096"`);
  assertThrows(() => markSvg({ size: 15.99 }), BrandError, "between 16 and 4096");
  assertThrows(() => markSvg({ size: 4096.01 }), BrandError);
});

Deno.test("brand: a decorative mark is hidden, a labeled one is named", () => {
  assertStringIncludes(markSvg({ size: 20 }), `aria-hidden="true"`);
  const named = markSvg({ size: 20, label: "Notorious" });
  assertStringIncludes(named, `role="img" aria-label="Notorious"`);
  assertStringIncludes(named, "<title>Notorious</title>");
});

Deno.test("brand: every edge number is drawn or refused by name", () => {
  for (const size of NUMERIC_EDGES) {
    if (size >= MARK_MIN_PX && size <= MARK_MAX_PX) {
      assert(markSvg({ size }).startsWith("<svg"));
    } else {
      assertThrows(() => markSvg({ size }), BrandError);
    }
  }
});

Deno.test("brand: hostile input is refused or escaped", async () => {
  await expectPrototypeUntouched(() => {
    // Values the types forbid go in as a hostile caller's would.
    for (const size of ["32", null, undefined, {}, 32n]) {
      assertThrows(() => Reflect.apply(markSvg, undefined, [{ size }]), BrandError);
    }
    for (const word of [...PROTOTYPE_WORDS, "paper", "night", "#FF0000"]) {
      assertThrows(
        () => Reflect.apply(markSvg, undefined, [{ size: 32, color: word }]),
        BrandError,
      );
    }
    for (const label of TEXT_EDGES) {
      const svg = markSvg({ size: 32, label });
      assert(!svg.includes("<script"), "script-shaped label is escaped");
      assert(!svg.includes("<img"), "markup-shaped label is escaped");
      assertEquals(svg.match(/<svg/g)?.length, 1);
    }
  });
});
