/**
 * @module
 * The motion demo and the swap stack (`kitMotionDemo.ts`, `motionDemo.tsx`): their markup with hostile
 * choices, and their rules, which take every value from a token, keep the reduced and the
 * reduced form and the forced colors form, and join the kit's amendments.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { MotionDemo, SwapStack } from "../react.ts";
import { KIT_AMENDMENTS_CSS, SEGMENTED_FULL_WIDTH_CSS } from "../src/kitAmendments.ts";
import {
  MOTION_DEMO_CSS,
  MOTION_DEMO_HEIGHT,
  MOTION_DEMO_TONES,
  SWAP_STACK_CSS,
} from "../src/kitMotionDemo.ts";

Deno.test("motion demo: nine blocks of the kit's tones, hidden from assistive technology, looping unless told not to", () => {
  const markup = renderToStaticMarkup(<MotionDemo kind="pan" />);
  assertStringIncludes(markup, 'aria-hidden="true"');
  assertStringIncludes(markup, 'data-motion="pan"');
  assertStringIncludes(markup, "data-playing");
  assertEquals(markup.match(/nui-motion-demo__block/g)?.length, MOTION_DEMO_TONES.length);
  assertEquals(MOTION_DEMO_TONES.length, 9);
  assert(MOTION_DEMO_TONES.every((tone) => ["blue", "green", "signal", "neutral"].includes(tone)));
  assert(
    !renderToStaticMarkup(<MotionDemo kind="zoom" playing={false} />).includes("data-playing"),
  );
  assertStringIncludes(renderToStaticMarkup(<MotionDemo kind="zoom" />), 'data-motion="zoom"');
});

Deno.test("swap stack: the chosen layer is shown, the rest hidden, inert and unread; a hostile index shows the first", () => {
  const stack = (active: number) =>
    renderToStaticMarkup(
      <SwapStack active={active} ids={["a", "b"]}>
        <span>first</span>
        <span>second</span>
      </SwapStack>,
    );
  const second = stack(1);
  assertStringIncludes(
    second,
    'id="b" class="nui-swap-stack__layer" data-active="true" data-side="end"',
  );
  assertStringIncludes(
    second,
    'id="a" class="nui-swap-stack__layer" data-active="false" data-side="start" aria-hidden="true" inert=""',
  );
  for (const hostile of [NaN, -1, 2, 1.5, Infinity, -Infinity, Number.MAX_SAFE_INTEGER]) {
    const markup = stack(hostile);
    assertStringIncludes(markup, 'id="a" class="nui-swap-stack__layer" data-active="true"');
    assertEquals(markup.match(/data-active="true"/g)?.length, 1, String(hostile));
  }
  // No layers, or a stack with one, draws without a crash and without a layer left shown wrongly.
  assertEquals(
    renderToStaticMarkup(<SwapStack active={0}>{null}</SwapStack>).includes("layer"),
    false,
  );
  assertEquals(
    renderToStaticMarkup(
      <SwapStack active={3}>
        <i />
      </SwapStack>,
    ).match(/data-active="true"/g)?.length,
    1,
  );
});

Deno.test("motion demo rules: tokens only, loops under motion, still under reduced motion, forced colors safe", () => {
  const sheet = `${MOTION_DEMO_CSS}\n${SWAP_STACK_CSS}`;
  // No literal length, time or color: every value is a token, a keyword or a unitless factor.
  // The one hairline, 1px, is the edge every kit part draws.
  const literal = /\d(px|ms|s|rem|em)\b/.exec(sheet.replaceAll("1px", ""));
  assertEquals(literal?.[0] ?? null, null, "a literal length or time");
  assert(!/#[0-9a-f]{3,8}\b/i.test(sheet), "a literal color");
  assert(!/rgba?\(|hsla?\(|cubic-bezier|oklch\(/.test(sheet), "a literal color or curve");
  assertStringIncludes(MOTION_DEMO_HEIGHT, "--space-16");
  assertStringIncludes(sheet, "var(--duration-breath)");
  assertStringIncludes(sheet, "var(--ease-breath)");
  assertStringIncludes(sheet, "var(--duration-swap)");
  assertStringIncludes(sheet, "var(--ease-standard)");
  // The loop plays only while motion is not reduced, and only on a demo marked playing.
  const loops = MOTION_DEMO_CSS.split("\n").filter((line) =>
    line.includes("animation-name:") || line.includes("animation-duration:")
  );
  assert(
    loops.length >= 3 && loops.every((line) => line.includes(":root:not([data-reduced-motion])")),
  );
  assert(loops.every((line) => line.includes("[data-playing]")));
  // Reduced: the swap neither transitions nor slides.
  assertStringIncludes(
    SWAP_STACK_CSS,
    ":root[data-reduced-motion] .nui-swap-stack__layer { transition: none;",
  );
  assertStringIncludes(MOTION_DEMO_CSS, "@media (forced-colors: active)");
  assertStringIncludes(MOTION_DEMO_CSS, "CanvasText");
  // Logical edges only.
  assert(!/(^|[^-])(left|right):/.test(sheet.replaceAll("inset-inline", "")), "a physical edge");
  // The demo takes no press.
  assertStringIncludes(MOTION_DEMO_CSS, "pointer-events: none");
});

Deno.test("motion demo rules join the kit's amendments", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, MOTION_DEMO_CSS);
  assertStringIncludes(KIT_AMENDMENTS_CSS, SWAP_STACK_CSS);
});

Deno.test("a full width segmented control lifts the item cap and an ordinary one keeps it", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, SEGMENTED_FULL_WIDTH_CSS);
  assertStringIncludes(
    SEGMENTED_FULL_WIDTH_CSS,
    "[data-full-width] > .nui-segmented-control__item[data-full-width]",
  );
  assertStringIncludes(SEGMENTED_FULL_WIDTH_CSS, "max-width: none");
});
