import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { color, KIT_AMENDMENTS_CSS, SIZE } from "../module.ts";
import {
  FLUSH_RING_CONTROLS,
  FOCUS_CSS,
  focusRing,
  focusRingInside,
  GROUND_RING_CONTROLS,
} from "../src/kitFocus.ts";
import { held, PRESSED_CSS } from "../src/kitPressed.ts";
import {
  TITLE_BAR_FORCED_COLORS_CSS,
  TITLE_BAR_INACTIVE_CSS,
  TITLE_BAR_SIZE_CSS,
  TITLE_BAR_STATES_CSS,
} from "../src/kitTitleBar.ts";

const tokens = await Deno.readTextFile(new URL("../tokens/tokens.css", import.meta.url));

/**
 * A pixel token of the kit's `tokens.css`, as a number.
 */
function pixels(name: string): number {
  const found = tokens.match(new RegExp(`--${name}: (\\d+)px;`));
  assert(found?.[1] !== undefined, `${name} is a pixel token`);
  return Number(found[1]);
}

/**
 * The ring's reach past a control: its gap and its width.
 */
const reach = (): number => pixels("focus-ring-gap") + pixels("focus-ring-width");

/**
 * What the size rule makes a control of a bar `bar` tall: `control-sm`, or what the bar leaves
 * past the ring's reach on both sides when it is shorter.
 */
function controlIn(bar: number): number {
  return Math.max(pixels("hit-target-min"), Math.min(SIZE["control-sm"], bar - 2 * reach()));
}

Deno.test("title bar: every control's ring fits above and below it in the strip (4.1, ADR-0516)", () => {
  const room = (SIZE["topbar-height"] - SIZE["control-sm"]) / 2;
  assert(room >= reach(), `${room} of ground clears a ring that reaches ${reach()}`);
  // The old size did not: the ring was cut by two pixels at the window's edge.
  assert((SIZE["topbar-height"] - SIZE["control-md"]) / 2 < reach(), "control-md would be clipped");
  assertStringIncludes(TITLE_BAR_SIZE_CSS, "min(var(--control-sm), calc(var(--topbar-height)");
});

Deno.test("title bar: the ring is whole in every window state, the frame Windows keeps above the page included", () => {
  // A maximized or snapped window reports 7 device pixels of frame, 5.6 at 125% and 4.7 at 150%,
  // and the bar is that much shorter (windowFrame.ts): the control gives the ring its room.
  for (const frame of [0, 1, 2, 4.7, 5.6, 7, 8]) {
    const bar = SIZE["topbar-height"] - frame;
    const control = controlIn(bar);
    assert(control > 0, `a ${bar} bar leaves a control`);
    assert((bar - control) / 2 >= reach() - 1e-9, `frame ${frame}: ${bar} bar, ${control} control`);
  }
  assertEquals(controlIn(40), 32, "the whole strip keeps control-sm");
  assertEquals(controlIn(33), 25, "a strip short of the frame shrinks the control");
  assertStringIncludes(
    TITLE_BAR_SIZE_CSS,
    "max(var(--hit-target-min), min(var(--control-sm), " +
      "calc(var(--topbar-height) - (var(--focus-ring-gap) + var(--focus-ring-width)) * 2)))",
  );
});

Deno.test("title bar: a bar shortened beyond any frame the shell reports still keeps a control of 24 or more", () => {
  // The shell reports up to 64 device pixels (windowFrame.ts) though Windows keeps 7 or 8: the
  // control never falls under hit-target-min, whatever the frame, and a ring cut then is the
  // lesser fault than a target no one can press.
  for (const frame of [9, 12, 16, 32, 64]) {
    assert(controlIn(SIZE["topbar-height"] - frame) >= pixels("hit-target-min"), String(frame));
  }
});

Deno.test("title bar: the mark keeps its center when the bar is shorter, the start padded by half of what it lost", () => {
  assertStringIncludes(
    TITLE_BAR_SIZE_CSS,
    "margin-inline-start: calc((var(--control-sm) - max(var(--hit-target-min), min(var(--control-sm), ",
  );
  const lost = (bar: number) => SIZE["control-sm"] - controlIn(bar);
  // The center is the start plus half the control: 32 / 2 at rest, and (32 - lost) / 2 + lost / 2.
  for (const bar of [40, 33, 28]) {
    assertEquals((SIZE["control-sm"] - lost(bar)) / 2 + lost(bar) / 2, SIZE["control-sm"] / 2);
  }
});

Deno.test("title bar: Search takes the same height as the mark and fills the field it sits in", () => {
  const search = TITLE_BAR_SIZE_CSS.split("\n").filter((rule) => rule.includes("nui-title-search"));
  assertEquals(search.length, 2);
  assertStringIncludes(search.join("\n"), "height: 100%");
  assert(!/[0-9]px|#[0-9a-f]{3,6}/i.test(TITLE_BAR_SIZE_CSS), "tokens only");
});

Deno.test("title bar: hover, open and held fills are the ground's tokens, held after hover", () => {
  const rules = TITLE_BAR_STATES_CSS.split("\n").filter((rule) => !rule.startsWith("//"));
  const at = (words: string) => rules.findIndex((rule) => rule.includes(words));
  assert(at("--nui-button-bg: var(--accent-on-ground)") >= 0, "Search hovers on the ground");
  assert(at('[aria-expanded="true"]') >= 0, "the mark holds its fill while its panel is open");
  assert(at("var(--accent-on-ground-pressed)") > at(":hover"), "held settles after hover");
  assertStringIncludes(TITLE_BAR_STATES_CSS, "var(--caption-close-pressed)");
  assert(!/[0-9]px|#[0-9a-f]{3,6}|%/i.test(TITLE_BAR_STATES_CSS), "tokens only");
});

Deno.test("title bar: a key held is a press for every caption button but a disabled Maximize", () => {
  assertStringIncludes(
    TITLE_BAR_STATES_CSS,
    held('.nui-caption-buttons__button:not([data-action="close"]):not([aria-disabled="true"])'),
  );
  const hover = TITLE_BAR_STATES_CSS.split("\n").filter((rule) => rule.includes(":hover"));
  assert(
    hover.filter((rule) => rule.includes("caption-buttons")).every((rule) =>
      rule.includes(':not([aria-disabled="true"])')
    ),
    "a disabled button takes no hover fill",
  );
});

Deno.test("title bar: held, Search's words take the ink so they keep 4.5:1 on the held fill", () => {
  assertStringIncludes(
    TITLE_BAR_STATES_CSS,
    `${held(".nui-title-search .nui-search-trigger")} { --nui-button-fg: var(--foreground); }`,
  );
  assertStringIncludes(PRESSED_CSS, ".nui-title-search .nui-search-trigger");
});

Deno.test("title bar: an inactive window steps Search and the divider down with the mark, and a pointer over Search brings it back", () => {
  const inactive = '.nui-title-bar[data-inactive="true"] .nui-title-search';
  assertStringIncludes(TITLE_BAR_INACTIVE_CSS, inactive);
  const dimmed = "--nui-button-fg: var(--titlebar-inactive-foreground)";
  assertStringIncludes(TITLE_BAR_INACTIVE_CSS, dimmed);
  assertStringIncludes(TITLE_BAR_INACTIVE_CSS, "--nui-kbd-fg: var(--titlebar-inactive-foreground)");
  assertStringIncludes(
    TITLE_BAR_INACTIVE_CSS,
    ".nui-title-bar__divider { background: var(--border)",
  );
  const rules = TITLE_BAR_INACTIVE_CSS.split("\n");
  const rest = rules.findIndex((rule) => rule.includes(dimmed));
  const hover = rules.findIndex((rule) => rule.includes(":hover"));
  assert(hover > rest, "the pointer's rule comes after the resting one");
  assert(!/[0-9]px|#[0-9a-f]{3,6}/i.test(TITLE_BAR_INACTIVE_CSS), "tokens only");
});

Deno.test("title bar: under contrast themes the open mark, Search and held Close each draw an outline inside their box", () => {
  assert(TITLE_BAR_FORCED_COLORS_CSS.startsWith("@media (forced-colors: active) {"));
  for (const part of ['[aria-expanded="true"]', ".nui-search-trigger", "caption-buttons__button"]) {
    assertStringIncludes(TITLE_BAR_FORCED_COLORS_CSS, part);
  }
  assertStringIncludes(
    TITLE_BAR_FORCED_COLORS_CSS,
    "outline: var(--focus-ring-width) solid Highlight",
  );
  assertStringIncludes(
    TITLE_BAR_FORCED_COLORS_CSS,
    "outline-offset: calc(var(--focus-ring-width) * -1)",
  );
  assert(KIT_AMENDMENTS_CSS.includes(TITLE_BAR_FORCED_COLORS_CSS), "among the amendments");
});

Deno.test("title bar: the states come before the pressed rules and the focus ring in the sheet", () => {
  const states = KIT_AMENDMENTS_CSS.indexOf(TITLE_BAR_STATES_CSS);
  assert(states >= 0, "the states are among the amendments");
  assert(states < KIT_AMENDMENTS_CSS.indexOf(PRESSED_CSS), "before the pressed rules");
  assert(states < KIT_AMENDMENTS_CSS.indexOf(FOCUS_CSS), "before the ring");
  assert(KIT_AMENDMENTS_CSS.includes(TITLE_BAR_SIZE_CSS), "the sizes are among the amendments");
  assert(KIT_AMENDMENTS_CSS.includes(TITLE_BAR_INACTIVE_CSS), "the inactive look is too");
});

Deno.test("title bar: ground controls take a gap of the background, flush ones draw it inside", () => {
  assert(GROUND_RING_CONTROLS.some((rule) => rule.includes("nui-title-bar__button")), "the mark");
  assert(GROUND_RING_CONTROLS.some((rule) => rule.includes("nui-search-trigger")), "Search");
  assert(
    !GROUND_RING_CONTROLS.some((rule) => rule.includes("nui-caption-buttons")),
    "the caption buttons are not drawn outside their box",
  );
  // Every other button on the ground keeps its ring as before: the change is the bar's alone.
  assert(
    !GROUND_RING_CONTROLS.some((rule) => rule.includes('data-surface="ground"')),
    "no other ground button changes",
  );
  assertEquals(FLUSH_RING_CONTROLS, [".nui-caption-buttons__button:focus-visible"]);
  const inside = focusRingInside("var(--background)");
  assertEquals(
    inside,
    "inset 0 0 0 var(--focus-ring-gap) var(--background), " +
      "inset 0 0 0 calc(var(--focus-ring-gap) + var(--focus-ring-width)) var(--ring)",
  );
  // The same two layers as the outer ring, one inside the box and one outside it.
  assertEquals(inside.replaceAll("inset ", ""), focusRing("var(--background)"));
  assertStringIncludes(FOCUS_CSS, inside);
});

Deno.test("title bar: a flush control keeps its contrast-theme outline inside the box, where the ring is", () => {
  const first = `:root ${FLUSH_RING_CONTROLS[0]}`;
  const rule = FOCUS_CSS.split("\n}\n").find((block) => block.includes(first));
  assert(rule !== undefined, "the flush rule");
  assertStringIncludes(
    rule,
    "outline-offset: calc((var(--focus-ring-gap) + var(--focus-ring-width)) * -1)",
  );
  assert(!rule.includes("outline-offset: var(--focus-ring-gap)"), "never the outward offset");
});

/**
 * The relative luminance of a `#rrggbb` color.
 */
function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0);
}

Deno.test("title bar: Close's held red is a token, the same in both themes and deeper than its hover", () => {
  for (const theme of ["light", "dark"] as const) {
    const hover = color("caption-close", theme);
    const pressed = color("caption-close-pressed", theme);
    assert(luminance(pressed) < luminance(hover), `${theme}: held is deeper than hover`);
    // The close red 10 percent toward black.
    const mixed = [1, 3, 5].map((at) =>
      Math.round(Number.parseInt(hover.slice(at, at + 2), 16) * 0.9)
    );
    const got = [1, 3, 5].map((at) => Number.parseInt(pressed.slice(at, at + 2), 16));
    assertEquals(got, mixed, `${theme} is the close red mixed toward black`);
  }
  assertEquals(color("caption-close-pressed", "light"), color("caption-close-pressed", "dark"));
});
