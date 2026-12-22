import { REDUCED_MOTION_CSS } from "../src/kitReducedMotion.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  BREATH_CSS,
  DURATION,
  DURATION_TOKENS,
  EASING,
  ISLAND_PRESS_CSS,
  KIT_AMENDMENTS_CSS,
  OPACITY,
  SCALE,
  SIZE_TOKENS,
  SPACING,
  tokensCss,
} from "../module.ts";

const css = tokensCss();

Deno.test("token families: opacities and scales are written as bare numbers", () => {
  assertStringIncludes(css, "--opacity-disabled: 0.45;");
  assertStringIncludes(css, "--opacity-dimmed: 0.5;");
  assertStringIncludes(css, "--scale-pressed: 0.97;");
  assertStringIncludes(css, "--scale-swatch-hover: 1.07;");
  // The material's saturate is a multiple beside its blur, which stays in px.
  assertStringIncludes(css, "--material-float-saturate: 4;");
  assertStringIncludes(css, "--material-float-blur: 8px;");
  assert(!css.includes("--material-float-saturate: 4px"));
  assert(!/--(opacity|scale)-[a-z-]+: [\d.]+px;/.test(css), "no unit on a unitless token");
});

Deno.test("token families: code reads motion, opacity and scale as numbers", () => {
  assertEquals(DURATION["duration-fast"], 120);
  assertEquals(DURATION["duration-base"], 200);
  assertEquals(DURATION["duration-slow"], 300);
  assertEquals(DURATION["duration-breath"], 1300);
  assertEquals(DURATION["duration-toast-hold"], 7000);
  assertEquals(DURATION, DURATION_TOKENS);
  assertEquals(EASING["ease-exit"], "cubic-bezier(0.4, 0, 1, 1)");
  assertEquals(OPACITY["opacity-disabled"], 0.45);
  assertEquals(SCALE["scale-menu-enter"], 0.96);
  // Every opacity is in 0 to 1 and every scale in 0 to 2, as the generator checks.
  assert(Object.values(OPACITY).every((value) => value >= 0 && value <= 1));
  assert(Object.values(SCALE).every((value) => value >= 0 && value <= 2));
});

Deno.test("token families: hostile: the tables are frozen and inherited names find nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const table of [DURATION, EASING, OPACITY, SCALE]) {
      assert(Object.isFrozen(table));
      for (const word of PROTOTYPE_WORDS) assert(!Object.hasOwn(table, word), word);
    }
  });
});

Deno.test("kit amendments: the working mark breathes over duration-breath, not five duration-slow", () => {
  assertStringIncludes(BREATH_CSS, "animation-duration: var(--duration-breath)");
  assertStringIncludes(KIT_AMENDMENTS_CSS, BREATH_CSS);
  // The rule out-ranks the kit's one-class rule whatever the order, and cannot leave its element.
  assert(BREATH_CSS.startsWith(":root .nui-breathe"));
  assert(!/<\/style/i.test(KIT_AMENDMENTS_CSS));
  assert(!KIT_AMENDMENTS_CSS.replace(REDUCED_MOTION_CSS, "").includes("!important"));
  assertEquals(KIT_AMENDMENTS_CSS.split("{").length, KIT_AMENDMENTS_CSS.split("}").length);
});

Deno.test("kit amendments: the zoom control's wrappers pass presses through and its cards take them", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, ISLAND_PRESS_CSS);
  const [passing = "", taking = ""] = ISLAND_PRESS_CSS.split("}");
  // Every wrapper the kit draws around the card and the minimap passes presses through.
  for (const wrapper of ["control", "control__row", "control__map", "control__menu"]) {
    assertStringIncludes(passing, `:root .nui-zoom-${wrapper}`);
  }
  assertStringIncludes(passing, "pointer-events: none");
  // The visible material inside them takes presses again, and nothing else does.
  assertStringIncludes(taking, ":root .nui-zoom-control > .nui-toolbar");
  assertStringIncludes(taking, ":root .nui-zoom-control__map > *");
  assertStringIncludes(taking, "pointer-events: auto");
  // Every selector starts at :root, so it out-ranks the kit's one-class rules in any order.
  for (const selector of ISLAND_PRESS_CSS.replace(/\{[^}]*\}/g, ",").split(",")) {
    if (selector.trim() !== "") assert(selector.trim().startsWith(":root "), selector);
  }
});

Deno.test("chat tokens: the panel is the bar's width plus two insets, and its travel is the ladder's 4", () => {
  const spacing = SPACING["space-2"];
  assertEquals(SIZE_TOKENS["chat-panel-width"], SIZE_TOKENS["ask-bar-width"] + 2 * spacing);
  assertEquals(SIZE_TOKENS["chat-panel-max-height"], 600);
  assertEquals(SIZE_TOKENS["menu-enter-travel"], 4);
  assertStringIncludes(css, "--chat-panel-width: 536px;");
  assertStringIncludes(css, "--menu-enter-travel: 4px;");
  // The floor the screen keeps beside the chat's strip leaves a docked column room at 1280.
  assertEquals(SIZE_TOKENS["screen-min-width"], 480);
  assertStringIncludes(css, "--screen-min-width: 480px;");
  // The chat's entrance and breath are the repo's values, not the specification's draft numbers.
  assertEquals(DURATION["duration-entrance"], 260);
  assertEquals(DURATION["duration-breath"], 1300);
});

Deno.test("chat tokens: hostile: a prototype word names none of them", () => {
  for (const word of PROTOTYPE_WORDS) assert(!Object.hasOwn(SIZE_TOKENS, word), word);
});
