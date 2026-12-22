import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  hasIcon,
  SKELETON_GAP,
  SKELETON_MOST_BARS,
  SKELETON_SHAPES,
  type SkeletonBar,
  skeletonBars,
} from "../module.ts";
import {
  ContentSwap,
  Placeholder,
  PLACEHOLDER_STATES,
  placeholderOffersAction,
  Skeleton,
  swapLayers,
} from "../react.ts";
import { MotionPolicy } from "../motion.ts";
import { assertFasterThan } from "#test-kit";

/**
 * True when every bar sits inside a box of `width` by `height`, on whole pixels.
 */
function inside(bars: readonly SkeletonBar[], width: number, height: number): boolean {
  return bars.every((bar) =>
    [bar.x, bar.y, bar.width, bar.height].every(Number.isInteger) && bar.x >= 0 && bar.y >= 0 &&
    bar.width >= 1 && bar.height >= 1 && bar.x + bar.width <= width && bar.y + bar.height <= height
  );
}

/**
 * A policy whose Reduce motion setting is `choice`, with no page around it.
 */
function policy(choice: "on" | "off"): MotionPolicy {
  const made = new MotionPolicy({ query: null, root: null });
  made.choose(choice);
  return made;
}

Deno.test("skeleton: each shape draws its count inside the box", () => {
  for (const shape of SKELETON_SHAPES) {
    const bars = skeletonBars({ shape, width: 320, height: 400, count: 3 });
    assertEquals(bars.length, 3, shape);
    assert(inside(bars, 320, 400), shape);
  }
});

Deno.test("skeleton: rows follow the owner's row height and keep the gap", () => {
  const bars = skeletonBars({ shape: "rows", width: 200, height: 200, count: 4, rowHeight: 40 });
  assertEquals(bars.map((bar) => bar.y), [8, 48, 88, 128]);
  assert(bars.every((bar) => bar.height === 40 - SKELETON_GAP && bar.x === SKELETON_GAP));
});

Deno.test("skeleton: a paragraph's last line is shorter, and nodes are round", () => {
  const lines = skeletonBars({ shape: "lines", width: 300, height: 200, count: 3 });
  assert((lines.at(-1)?.width ?? 0) < (lines[0]?.width ?? 0));
  assert(
    skeletonBars({ shape: "nodes", width: 300, height: 200, count: 2 }).every((bar) => bar.round),
  );
});

Deno.test("skeleton: cells take a column count and wrap row after row", () => {
  const cells = skeletonBars({ shape: "cells", width: 400, height: 400, count: 6, columns: 3 });
  assertEquals(new Set(cells.map((bar) => bar.y)).size, 2);
  assert(inside(cells, 400, 400));
});

Deno.test("skeleton: a count past what fits is cut to what fits", () => {
  const bars = skeletonBars({ shape: "rows", width: 200, height: 100, count: 1000 });
  assert(bars.length > 0 && bars.length <= 3);
  assert(inside(bars, 200, 100));
});

Deno.test("skeleton: a box at the boundary draws nothing rather than outside it", () => {
  assertEquals(
    skeletonBars({ shape: "lines", width: 2 * SKELETON_GAP, height: 100, count: 5 }),
    [],
  );
  assertEquals(skeletonBars({ shape: "rows", width: 200, height: 200, count: 0 }), []);
});

Deno.test("skeleton: hostile index fields draw no bars or a bounded few", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -5, Number.NEGATIVE_INFINITY]) {
    assertEquals(skeletonBars({ shape: "rows", width: value, height: 200, count: 5 }), []);
    assertEquals(skeletonBars({ shape: "rows", width: 200, height: 200, count: value }), []);
    const rows = skeletonBars({
      shape: "rows",
      width: 200,
      height: 200,
      count: 2,
      rowHeight: value,
    });
    assert(inside(rows, 200, 200));
  }
  // An oversized box and a count of a billion stay within the cap and quick.
  const started = performance.now();
  const flooded = skeletonBars({
    shape: "cells",
    width: 1e9,
    height: 1e9,
    count: 1e9,
    columns: 1e9,
  });
  assert(flooded.length <= SKELETON_MOST_BARS);
  assertFasterThan(performance.now() - started, 50, "the time limit");
});

Deno.test("skeleton: drawn hidden from assistive technology, in its box, in skeleton tone", () => {
  const html = renderToStaticMarkup(<Skeleton shape="rows" width={200} height={100} count={2} />);
  assertStringIncludes(html, `aria-hidden="true"`);
  assertStringIncludes(html, "width:200px;height:100px");
  assertStringIncludes(html, "bg-skeleton");
  assert(!html.includes("animate") && !html.includes("shimmer"), "a skeleton never shimmers");
});

Deno.test("content swap: waiting draws only the skeleton and says it is busy", () => {
  const html = renderToStaticMarkup(
    <ContentSwap
      ready={false}
      width={200}
      height={100}
      skeleton={<i>bars</i>}
      motion={policy("off")}
    >
      <b>content</b>
    </ContentSwap>,
  );
  assertStringIncludes(html, `aria-busy="true"`);
  assertStringIncludes(html, "bars");
  assert(!html.includes("content<"));
});

Deno.test("content swap: ready fades over duration-swap in the same box", () => {
  const html = renderToStaticMarkup(
    <ContentSwap ready width={200} height={100} skeleton={<i>bars</i>} motion={policy("off")}>
      <b>content</b>
    </ContentSwap>,
  );
  assertStringIncludes(html, "duration-[var(--duration-swap)]");
  assertStringIncludes(html, "ease-[var(--ease-standard)]");
  assertStringIncludes(html, "width:200px;height:100px");
  assert(html.includes("bars") && html.includes("content"));
});

Deno.test("content swap: under reduced motion the swap is one frame", () => {
  assertEquals(swapLayers(true, true, false), { skeleton: false, content: true });
  const html = renderToStaticMarkup(
    <ContentSwap ready width={200} height={100} skeleton={<i>bars</i>} motion={policy("on")}>
      <b>content</b>
    </ContentSwap>,
  );
  assert(!html.includes("bars"), "the skeleton leaves in the frame the content arrives");
  assertStringIncludes(html, "motion-reduce:transition-none");
});

Deno.test("content swap: the skeleton leaves once settled and comes back when let go", () => {
  assertEquals(swapLayers(true, false, false), { skeleton: true, content: true });
  assertEquals(swapLayers(true, false, true), { skeleton: false, content: true });
  assertEquals(swapLayers(false, false, true), { skeleton: true, content: false });
});

Deno.test("placeholder: an Unreleased block never offers Open Labs, nor a Newer one", () => {
  for (const state of ["unreleased", "newer", "arriving"] as const) {
    assert(!placeholderOffersAction(state));
    const html = renderToStaticMarkup(
      <Placeholder
        state={state}
        title="Coming in a later release: Stamps"
        description="It is kept as it is"
        width={240}
        height={120}
        action={{ label: "Open Labs", run: () => {} }}
      />,
    );
    assert(!html.includes("Open Labs"), state);
  }
  const off = renderToStaticMarkup(
    <Placeholder
      state="pluginOff"
      title="Tables is turned off"
      description="Turn it on in Labs"
      width={240}
      height={120}
      action={{ label: "Open Labs", run: () => {} }}
    />,
  );
  assertStringIncludes(off, "Open Labs");
});

Deno.test("placeholder: content newer than this build asks for the update, with Update", () => {
  assert(placeholderOffersAction("updateRequired"));
  const html = renderToStaticMarkup(
    <Placeholder
      state="updateRequired"
      title="Update Notorious to work with Tables"
      description="It is kept as it is"
      width={240}
      height={120}
      action={{ label: "Update", run: () => {} }}
    />,
  );
  assertStringIncludes(html, "Update Notorious to work with Tables");
  assertStringIncludes(html, ">Update<");
  assertStringIncludes(html, `data-placeholder-state="updateRequired"`);
});

Deno.test("placeholder: every state is named, in its box, with an icon the kit has", () => {
  for (const state of PLACEHOLDER_STATES) {
    const html = renderToStaticMarkup(
      <Placeholder state={state} title="Named" description="Words" width={240} height={120} />,
    );
    assertStringIncludes(html, `aria-label="Named"`);
    assertStringIncludes(html, `data-placeholder-state="${state}"`);
    assertStringIncludes(html, "width:240px;height:120px");
  }
  assert(["cloud", "trash-2", "triangle-alert", "puzzle", "download"].every(hasIcon));
});

Deno.test("placeholder: script-shaped and prototype words are drawn as text", () => {
  const html = renderToStaticMarkup(
    <Placeholder
      state="unreadable"
      title="<script>alert(1)</script>"
      description="__proto__ constructor"
      width={240}
      height={120}
    />,
  );
  assert(!html.includes("<script>"));
  assertStringIncludes(html, "__proto__ constructor");
});

Deno.test("placeholder: the notice fills the block's box in every state, whatever its words or size (#3188)", () => {
  for (const state of ["arriving", "pluginOff", "newer", "updateRequired"] as const) {
    for (const [width, height] of [[480, 220], [0, 0], [-5, Number.NaN], [4000, 10]] as const) {
      const html = renderToStaticMarkup(
        <Placeholder
          state={state}
          title={"Long ".repeat(40)}
          description={"word ".repeat(200)}
          width={width}
          height={height}
        />,
      );
      // The wrapper takes the box's whole width so the description wraps, not clips.
      assertStringIncludes(html, 'class="pointer-events-auto w-full min-w-0"');
      assertEquals(html.includes("NaN"), false);
      assertEquals(html.includes("-5px"), false);
    }
  }
});

Deno.test("content parts: colors and sizes come from tokens, never raw values", async () => {
  const source = await Deno.readTextFile(
    new URL("../src/react/contentParts.tsx", import.meta.url),
  );
  assert(!/#[0-9a-f]{3,8}\b/i.test(source), "a raw color");
  assert(!/\[\d+px\]/.test(source), "a raw size in a class");
  assert(!/\d+ms/.test(source), "a raw duration");
});

Deno.test("content swap: it clips what it holds unless told not to, so a card's ring shows (#3411)", () => {
  const swap = (clip?: boolean) =>
    renderToStaticMarkup(
      <ContentSwap
        ready
        width={200}
        height={100}
        clip={clip}
        skeleton={<i>bars</i>}
        motion={policy("off")}
      >
        <b>content</b>
      </ContentSwap>,
    );
  assertStringIncludes(swap(), "overflow-hidden");
  assertStringIncludes(swap(true), "overflow-hidden");
  const open = swap(false);
  assertStringIncludes(open, "overflow-visible");
  assert(!open.includes("overflow-hidden"), "an unclipped swap clips nothing");
});
