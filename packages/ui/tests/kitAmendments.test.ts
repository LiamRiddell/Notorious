import { GLASS_HOVER_CSS } from "../src/kitGlassHover.ts";
import { REDUCED_MOTION_CSS } from "../src/kitReducedMotion.ts";
import {
  CASCADE_STEPS,
  CHECKBOX_TARGET_CSS,
  DIALOG_CSS,
  DIALOG_MOTION_CSS,
  HOME_CASCADE_CSS,
  OVERLAY_CSS,
  PANEL_DRAG_CSS,
  SHORTCUTS_SHEET_CSS,
  SIDEBAR_THUMB_CSS,
  TOOLS_PANEL_CSS,
  TOOLTIP_CSS,
  UNAVAILABLE_TOOL_CSS,
} from "../src/kitAmendments.ts";
import { SETTINGS_SWAP_CSS } from "../src/kitSettings.ts";
import {
  NAVIGATION_PANEL_CSS,
  RADIO_TARGET_CSS,
  SETTINGS_SIDEBAR_CSS,
} from "../src/kitNavigation.ts";
import {
  HOME_CARD_PRESS_CSS,
  HOME_CARDS_CSS,
  HOME_CHIPS_CSS,
  HOME_MOTION_CSS,
  HOME_START_CSS,
} from "../src/kitHome.ts";
import { ROW_DRAG_CSS } from "../src/kitRowDrag.ts";
import { ROW_STATUS_CSS } from "../src/kitRowStatus.ts";
import { SIZE_TOKENS } from "../src/sizeTokens.ts";
import { cascadeDelay, EMPTY_STATE_CASCADE, EMPTY_STATE_CSS } from "../src/kitEmptyState.ts";
import {
  MEDIA_PANEL_CSS,
  MEDIA_PANEL_DARK_VEIL_PERCENT,
  MEDIA_PANEL_VEIL_PERCENT,
} from "../src/kitMediaPanel.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { boardPaletteCss, densityCss, KIT_AMENDMENTS_CSS, tokensCss } from "../module.ts";
import {
  FLUSH_RING_CONTROLS,
  FOCUS_CSS,
  focusRing,
  focusRingInside,
  INSIDE_RING_CONTROLS,
} from "../src/kitFocus.ts";
import { MATERIAL_CSS, RAISED_SURFACES, RESTING_SURFACES } from "../src/kitMaterial.ts";
import { DISABLED_CSS, held, PRESSED_CSS } from "../src/kitPressed.ts";
import { Z_TOKENS } from "../src/tokens.ts";

const kitCss = await Deno.readTextFile(new URL("../src/kit/bundle.css", import.meta.url));

/**
 * One rule of a style sheet: the at-rules it sits in, its selectors and its declarations.
 */
interface Rule {
  readonly within: string;
  readonly selectors: readonly string[];
  readonly body: string;
}

/**
 * The innermost rules of a sheet, each with the at-rules around it. Comments are dropped first.
 */
function rulesOf(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  const open: { readonly head: string; readonly at: number }[] = [];
  let start = 0;
  for (const match of text.matchAll(/[{}]/g)) {
    const at = match.index;
    if (match[0] === "{") {
      open.push({ head: text.slice(start, at).trim(), at: at + 1 });
    } else {
      const head = open.pop();
      const body = text.slice(head?.at ?? at, at);
      if (head !== undefined && !body.includes("{")) {
        const selectors = head.head.split(",").map((part) => part.trim().replace(/\s+/g, " "));
        rules.push({ within: open.map((outer) => outer.head).join(" "), selectors, body });
      }
    }
    start = at + 1;
  }
  return rules;
}

const kit = rulesOf(kitCss);
const amendedSelectors = new Set(rulesOf(KIT_AMENDMENTS_CSS).flatMap((rule) => rule.selectors));

/**
 * Whether the amendments carry `selector`, one step more specific.
 */
const amended = (selector: string) => amendedSelectors.has(`:root ${selector}`);

Deno.test("kit amendments: every inset focus ring and focus halo of the kit's sheet is replaced", () => {
  const inset = /inset[^,;]*var\(--(focus-ring-width|ring)\)|focus-halo-width/;
  const focused = kit.filter((rule) =>
    !rule.within.includes("forced-colors") && inset.test(rule.body) &&
    rule.selectors.some((selector) => /focus|data-state="open"/.test(selector))
  );
  assert(focused.length >= 15, `the kit draws its inset rings in ${focused.length} rules`);
  const missing = focused.flatMap((rule) => rule.selectors).filter((selector) =>
    !amended(selector)
  );
  assertEquals(missing, [], "each is drawn as the one outer ring");
  // What replaces them is the outer ring, never an inset one or the halo; the one exception is a
  // control flush to the window's edge, whose ring is drawn inside its box (ADR-0516).
  const flush = new Set(FLUSH_RING_CONTROLS.map((selector) => `:root ${selector}`));
  // The other is a region inside a parent that clips (#3194): an outline inside its box, whatever the ground.
  const inside = new Set(INSIDE_RING_CONTROLS.map((selector) => `:root ${selector}`));
  for (const rule of rulesOf(FOCUS_CSS)) {
    if (rule.selectors.every((selector) => flush.has(selector))) {
      assertStringIncludes(rule.body, focusRingInside("var(--background)"));
      continue;
    }
    if (rule.selectors.every((selector) => inside.has(selector))) {
      assertStringIncludes(rule.body, "outline: var(--focus-ring-width) solid var(--ring)");
      assertStringIncludes(
        rule.body,
        "outline-offset: calc((var(--focus-ring-gap) + var(--focus-ring-width)) * -1)",
      );
      assert(!rule.body.includes("box-shadow"), "no ground color is assumed");
      continue;
    }
    assert(!inset.test(rule.body), rule.selectors.join());
  }
  assertEquals(
    rulesOf(FOCUS_CSS).filter((rule) => rule.selectors.some((selector) => flush.has(selector)))
      .length,
    1,
    "one rule draws the flush ring",
  );
});

Deno.test("kit amendments: every outer ring the kit draws with no gap is replaced", () => {
  const gapless = /(?<!inset )0 0 0 var\(--focus-ring-width\) var\(--ring\)/;
  const flat = kit.filter((rule) =>
    !rule.within.includes("forced-colors") && gapless.test(rule.body) &&
    rule.selectors.some((selector) => selector.includes("focus"))
  );
  assert(flat.length >= 1, "the kit draws a list row's ring with no gap");
  const missing = flat.flatMap((rule) => rule.selectors).filter((selector) => !amended(selector));
  assertEquals(missing, [], "each is drawn as the one outer ring");
});

Deno.test("kit amendments: every disabled control takes opacity-disabled in place of 0.5", () => {
  const dimmed = kit.filter((rule) =>
    rule.selectors.some((selector) => selector.includes("disabled")) &&
    /opacity:\s*0?\.\d/.test(rule.body)
  );
  assert(dimmed.length >= 15, `the kit dims ${dimmed.length} disabled controls by hand`);
  const missing = dimmed.flatMap((rule) => rule.selectors).filter((selector) => !amended(selector));
  assertEquals(missing, []);
  assertStringIncludes(DISABLED_CSS, "opacity: var(--opacity-disabled)");
  assert(!/opacity:\s*0?\.\d/.test(KIT_AMENDMENTS_CSS), "no opacity written by hand");
});

Deno.test("kit amendments: every floating part takes the material at its elevation", () => {
  for (const surface of RESTING_SURFACES) assert(amended(surface), surface);
  for (const surface of RAISED_SURFACES) assert(amended(surface), surface);
  assertStringIncludes(MATERIAL_CSS, "background: var(--material-float-fill)");
  assertStringIncludes(
    MATERIAL_CSS,
    "backdrop-filter: blur(var(--material-float-blur)) saturate(var(--material-float-saturate))",
  );
  assertStringIncludes(MATERIAL_CSS, "border-radius: var(--radius-island)");
  // A menu reads over the rail it opened from: the raised shadow is the later, stronger rule.
  assert(MATERIAL_CSS.indexOf("--shadow-float-raised") > MATERIAL_CSS.indexOf("--shadow-float)"));
  // A contrast theme drops shadows, so the ring becomes a border there.
  assertStringIncludes(MATERIAL_CSS, "border: 1px solid CanvasText");
});

Deno.test("kit amendments: pressed fills by ground, scale on buttons and none under reduced motion", () => {
  assertEquals(
    held(".nui-x"),
    `:root .nui-x:is(:active, [data-key-press="true"])`,
  );
  for (const fill of ["accent-pressed", "accent-on-ground-pressed", "selection-soft-pressed"]) {
    assertStringIncludes(PRESSED_CSS, `var(--${fill})`);
  }
  assertStringIncludes(PRESSED_CSS, "scale: var(--scale-pressed)");
  assertStringIncludes(PRESSED_CSS, "scale: var(--scale-swatch-hover)");
  // Rows take the fill only: no row scales.
  const scaled = rulesOf(PRESSED_CSS).filter((rule) => rule.body.includes("var(--scale-pressed)"));
  for (const selector of scaled.flatMap((rule) => rule.selectors)) {
    assert(!/menu__item|list-row|sidebar-item|select__option/.test(selector), selector);
  }
  // The motion policy marks the root whether the setting or the system reduces motion.
  const reduced = rulesOf(PRESSED_CSS).filter((rule) =>
    rule.selectors.some((selector) => selector.startsWith(":root[data-reduced-motion]"))
  );
  assertEquals(reduced.length, 1);
  for (const rule of reduced) assertStringIncludes(rule.body, "scale: none");
  assert(!PRESSED_CSS.includes("prefers-reduced-motion"), "only the policy reads the system");
});

Deno.test("kit amendments: the ring is a gap of the ground then the ring color, outside", () => {
  assertEquals(
    focusRing("var(--card)"),
    "0 0 0 var(--focus-ring-gap) var(--card), " +
      "0 0 0 calc(var(--focus-ring-gap) + var(--focus-ring-width)) var(--ring)",
  );
  assertStringIncludes(FOCUS_CSS, focusRing("var(--background)"));
  assertStringIncludes(FOCUS_CSS, focusRing("var(--card)", "var(--danger)"));
});

Deno.test("kit amendments: hostile: the sheet reads only tokens and cannot leave its element", () => {
  // Every custom property it reads is one the kit declares, or one of the kit's own part
  // variables it sets.
  const sheets = tokensCss() + densityCss() + boardPaletteCss();
  const declared = new Set([...sheets.matchAll(/--([a-z0-9-]+):/g)].map((match) => match[1]));
  const read = [...KIT_AMENDMENTS_CSS.matchAll(/var\(--([a-z0-9-]+)\)/g)].map((match) => match[1]);
  // A kit part's own variable (`--nui-tone-ring`) is the kit's to declare on the part.
  const partVariables = new Set(
    [...kitCss.matchAll(/--(nui-[a-z0-9-]+):/g)].map((match) => match[1]),
  );
  const unknown = read.filter((name) =>
    name !== undefined && !declared.has(name) && !partVariables.has(name)
  );
  assertEquals(unknown, []);
  assert(!/<\/style|@import|url\(|expression\(/i.test(KIT_AMENDMENTS_CSS));
  // Only the kit's reduced forms, mirrored under the policy's mark, carry `!important`.
  assert(!KIT_AMENDMENTS_CSS.replace(REDUCED_MOTION_CSS, "").includes("!important"));
  // No color, duration or length written by hand: only 0 and 1px.
  assert(!/#[0-9a-f]{3,8}\b|rgba?\(|\d+ms\b|cubic-bezier/i.test(KIT_AMENDMENTS_CSS));
  assertEquals([...KIT_AMENDMENTS_CSS.matchAll(/\b([2-9]|\d{2,})px\b/g)].length, 0);
  assertEquals(KIT_AMENDMENTS_CSS.split("{").length, KIT_AMENDMENTS_CSS.split("}").length);
});

Deno.test("kit amendments: every reduced form of the kit's sheet also applies under the policy's mark", () => {
  const forms = kit.filter((rule) => rule.within.includes("prefers-reduced-motion: reduce"));
  assert(forms.length >= 13, `the kit writes ${forms.length} reduced forms`);
  const missing = forms.flatMap((rule) => rule.selectors).filter((selector) =>
    !amendedSelectors.has(`:root[data-reduced-motion] ${selector}`)
  );
  assertEquals(missing, []);
});

Deno.test("kit amendments: an empty state cascades in a stagger apart, and not under reduced motion", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, EMPTY_STATE_CSS);
  assertEquals(EMPTY_STATE_CASCADE.length, 5);
  for (const [step, part] of EMPTY_STATE_CASCADE.entries()) {
    const rule = EMPTY_STATE_CSS.split("\n").find((line) => line.includes(` ${part} {`)) ?? "";
    assertStringIncludes(rule, ":root:not([data-reduced-motion]) .nui-empty-state");
    assertStringIncludes(rule, "var(--duration-entrance) var(--ease-out-strong)");
    assertStringIncludes(rule, `animation-delay: ${cascadeDelay(step)};`);
  }
  assertStringIncludes(EMPTY_STATE_CSS, "translateY(var(--space-2))");
  // Only the reduced mark's absence turns the cascade on: no rule animates under the mark.
  assert(!EMPTY_STATE_CSS.includes(":root[data-reduced-motion]"));
});

Deno.test("kit amendments: the cascade's delay is a whole number of staggers, hostile steps read as none", () => {
  assertEquals(cascadeDelay(0), "0s");
  assertEquals(cascadeDelay(1), "calc(var(--duration-stagger) * 1)");
  assertEquals(cascadeDelay(3.7), "calc(var(--duration-stagger) * 3)");
  assertEquals(cascadeDelay(-2), "0s");
  assertEquals(cascadeDelay(Number.NaN), "0s");
  assertEquals(cascadeDelay(Number.POSITIVE_INFINITY), "0s");
});

Deno.test("kit amendments: every dialog takes the reference whiteboard's box, title, close and scrim from tokens (#1713)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, DIALOG_CSS);
  for (
    const token of [
      "radius-dialog",
      "shadow-dialog",
      "dialog-padding-top",
      "dialog-padding",
      "dialog-close-inset",
      "control-lg",
      "dialog-width-lg",
      "scrim-dialog",
      "text-dialog-title-size",
      "text-dialog-title-line",
      "text-dialog-title-weight",
    ]
  ) assertStringIncludes(DIALOG_CSS, `var(--${token})`);
  // The reference whiteboard's three widths, and no blur behind a dialog.
  assertEquals(
    [
      SIZE_TOKENS["dialog-width-sm"],
      SIZE_TOKENS["dialog-width-md"],
      SIZE_TOKENS["dialog-width-lg"],
    ],
    [400, 520, 600],
  );
  assertStringIncludes(DIALOG_CSS, "backdrop-filter: none;");
});

Deno.test("kit amendments: a dialog's and a sheet's surface is the window below the title bar (#4176)", () => {
  assertStringIncludes(
    DIALOG_CSS,
    ":root .nui-overlay:has(> .nui-dialog, > .nui-sheet) { position: fixed; inset: var(--window-cover-top, 0px) 0 0 0; }",
  );
  // One rule places it: no screen has its own (#3879 had one for the workspace).
  assert(!DIALOG_CSS.includes(".nui-workspace"));
});

Deno.test("kit amendments: the palette's backdrop starts where a dialog's does, its card stays at overlay-top", () => {
  const rule =
    OVERLAY_CSS.split("\n").find((line) => line.startsWith(":root .nui-overlay-backdrop {")) ?? "";
  assertStringIncludes(rule, "position: fixed; inset: var(--window-cover-top, 0px) 0 0 0;");
  assertStringIncludes(
    rule,
    "padding: calc(var(--overlay-top) - var(--window-cover-top, 0px)) var(--space-4) var(--space-4);",
  );
});

Deno.test("kit amendments: no covering surface is placed by the title bar's token, which a maximized bar does not keep", () => {
  for (const rule of [...DIALOG_CSS.split("\n"), ...OVERLAY_CSS.split("\n")]) {
    assert(!rule.includes("--topbar-height"), rule);
  }
});

Deno.test("kit amendments: a leaving dialog's scrim only fades, and the overlay takes no menu exit", () => {
  const rules = DIALOG_MOTION_CSS.split("\n");
  const leaving =
    rules.find((rule) => rule.includes("[data-menu-closing]:has(") && rule.includes("::before")) ??
      "";
  assertStringIncludes(leaving, "nui-dialog-scrim-out");
  assertStringIncludes(DIALOG_MOTION_CSS, "@keyframes nui-dialog-scrim-out { to { opacity: 0; } }");
  const host =
    rules.find((rule) => rule.startsWith(":root .nui-overlay[data-menu-closing]:has(")) ?? "";
  assertStringIncludes(host, "animation: none;");
  // The enter and the exit mirror each other: scale-dialog with a fade, over duration-dialog.
  assertStringIncludes(
    DIALOG_MOTION_CSS,
    "@keyframes nui-dialog-in { from { opacity: 0; transform: scale(var(--scale-dialog)); } }",
  );
  assertStringIncludes(
    DIALOG_MOTION_CSS,
    "@keyframes nui-dialog-out { to { opacity: 0; transform: scale(var(--scale-dialog)); } }",
  );
  assertEquals(DIALOG_MOTION_CSS.split("var(--duration-dialog) var(--ease-dialog)").length - 1, 4);
  // The leaving scrim's rule outranks its enter: one class more.
  const specificity = (rule: string) =>
    (rule.split("{")[0]?.match(/\.|\[|:has|:root/g) ?? []).length;
  const entering = rules.find((rule) => rule.includes("nui-dialog-scrim-in var")) ?? "";
  assert(specificity(leaving) > specificity(entering));
});

Deno.test("kit amendments: under reduced motion a dialog and a sheet only fade, in and out, never move or scale (#1713, 4.9)", () => {
  const rules = DIALOG_MOTION_CSS.split("\n");
  // By the system's setting and by the app's mark, an enter and an exit each.
  const reduced = rules.filter((rule) =>
    rule.includes("prefers-reduced-motion") || rule.startsWith(":root[data-reduced-motion] ") ||
    (rule.startsWith("  :root .nui-overlay") && rule.includes("--duration-fast"))
  );
  assertEquals(reduced.filter((rule) => rule.includes("nui-flyout-fade")).length, 2);
  assertEquals(reduced.filter((rule) => rule.includes("nui-dialog-scrim-out")).length, 2);
  // Opacity only: the keyframes they use set nothing but opacity, and no reduced rule names one
  // that moves or scales.
  assertStringIncludes(DIALOG_MOTION_CSS, "@keyframes nui-dialog-scrim-out { to { opacity: 0; } }");
  for (const rule of reduced) {
    assert(!/nui-(dialog|sheet)-(in|out)/.test(rule), rule);
    assert(!rule.includes("transform") && !rule.includes("!important"), rule);
  }
  // The kit's reduced form leaves the dialog and the sheet out, so the fade is not stopped.
  assertStringIncludes(
    REDUCED_MOTION_CSS,
    ":root[data-reduced-motion] [data-slot]:not(.nui-dialog):not(.nui-sheet) {",
  );
  assert(!REDUCED_MOTION_CSS.includes(":root[data-reduced-motion] [data-slot] {"));
});

Deno.test("kit amendments: a tooltip's arrow is the reference whiteboard's triangle, 8 along the bubble and 6 out, on every side", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, TOOLTIP_CSS);
  const rules = rulesOf(TOOLTIP_CSS);
  const arrow = (side: string) =>
    rules.find((rule) =>
      rule.selectors.some((selector) =>
        selector.includes(`[data-side="${side}"] > .nui-tooltip__arrow`)
      )
    );
  // The kit's square turned 45 degrees is gone: it drew 11 along the edge.
  const base = rules.find((rule) => rule.selectors.includes(":root .nui-tooltip__arrow"));
  assertStringIncludes(base?.body ?? "", "transform: none");
  assertStringIncludes(base?.body ?? "", "border-radius: 0");
  for (const side of ["top", "bottom", "left", "right"]) {
    const body = arrow(side)?.body ?? "";
    assertStringIncludes(body, "clip-path: polygon(", side);
    // One side is 8 (space-2), the other 6 (space-1-5), and the 6 is also how far it sits out.
    assertStringIncludes(body, "var(--space-1-5) * -1", side);
    const sides = side === "top" || side === "bottom"
      ? ["width: var(--space-2)", "height: var(--space-1-5)"]
      : ["width: var(--space-1-5)", "height: var(--space-2)"];
    for (const part of sides) assertStringIncludes(body, part, side);
    // Hostile: only tokens, no pixel value and nothing that can leave the element.
    assert(!/\d+px/.test(body), `${side} arrow writes a pixel value`);
    assert(
      !/url\(|expression|@import/i.test(body),
      `${side} arrow writes something outside tokens`,
    );
  }
  // The offsets along the bubble's edge stay the kit's own, so the title bar, caption buttons and
  // side panel (which move the arrow under their button) keep working.
  for (const side of ["top", "bottom", "left", "right"]) {
    const body = arrow(side)?.body ?? "";
    if (side === "top" || side === "bottom") {
      assert(!/left:|right:/.test(body), `${side} sets its place along the edge`);
    } else assert(!/top:|bottom:/.test(body), `${side} sets its place along the edge`);
  }
});

Deno.test("kit amendments: a More tools row's title is 600 by a rule that beats the type class, in the panel and its order list", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, TOOLS_PANEL_CSS);
  const title = rulesOf(TOOLS_PANEL_CSS).find((rule) =>
    rule.selectors.includes(":root .nui-tools-row__title")
  );
  assertEquals(title?.body.trim(), "font-weight: 600;");
  // The rule starts at :root, so it outranks the unlayered `.text-small` at weight 400.
  assert(!/!important/.test(title?.body ?? ""));
});

Deno.test("kit amendments: the shortcuts sheet slides from its edge on tokens, leaves marked closing and fades under reduced motion (#1736)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, SHORTCUTS_SHEET_CSS);
  const rules = rulesOf(SHORTCUTS_SHEET_CSS);
  const bodyOf = (selector: string) =>
    rules.find((rule) => rule.selectors.includes(selector))?.body ?? "";
  const enter = bodyOf(":root:not([data-reduced-motion]) [data-shortcuts-sheet]");
  assertStringIncludes(enter, "var(--duration-base)");
  assertStringIncludes(enter, "var(--ease-in-out-sharp)");
  const leave = bodyOf(":root:not([data-reduced-motion]) [data-shortcuts-sheet][data-closing]");
  assertStringIncludes(leave, "var(--duration-swap)");
  assertStringIncludes(leave, "var(--ease-exit)");
  // A sheet that is leaving takes no press.
  assertStringIncludes(
    bodyOf(":root [data-shortcuts-sheet][data-closing]"),
    "pointer-events: none",
  );
  // Reduced motion fades it in over duration-fast and the page takes it away at once.
  assertStringIncludes(
    bodyOf(":root[data-reduced-motion] [data-shortcuts-sheet]"),
    "var(--duration-fast)",
  );
  // Nothing is a literal: every length, time and curve is a token.
  assert(!/\d+(ms|px|s)|cubic-bezier/.test(rules.map((rule) => rule.body).join(" ")));
});

Deno.test("kit amendments: Home's cards cascade one stagger apart within 600 ms and fade together under reduced motion (#1722)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, HOME_CASCADE_CSS);
  const rules = rulesOf(HOME_CASCADE_CSS);
  const bodyOf = (selector: string) =>
    rules.find((rule) => rule.selectors.includes(selector))?.body ?? "";
  const motion = ":root:not([data-reduced-motion]) [data-cascade]";
  const base = bodyOf(motion);
  assertStringIncludes(base, "var(--duration-entrance)");
  assertStringIncludes(base, "var(--ease-out-strong)");
  // `backwards` holds the card at its start only until it begins, so hover and press are free.
  assertStringIncludes(base, "backwards");
  assert(!base.includes("forwards") && !base.includes("both"));
  // Each step is a multiple of the stagger, and the last ends within 600 ms.
  assertEquals(CASCADE_STEPS * 50 <= 600, true);
  for (let step = 1; step <= CASCADE_STEPS; step++) {
    assertStringIncludes(
      bodyOf(`${motion.replace("[data-cascade]", `[data-cascade="${step}"]`)}`),
      `calc(${step} * var(--duration-stagger))`,
    );
  }
  assert(rules.every((rule) => !rule.body.includes("px") && !/\d+ms/.test(rule.body)));
  const reduced = bodyOf(":root[data-reduced-motion] [data-cascade]");
  assertStringIncludes(reduced, "nui-card-cascade-fade");
  assertStringIncludes(reduced, "var(--duration-fast)");
  assert(!reduced.includes("translate"), "no rise under reduced motion");
});

Deno.test("kit amendments: Settings' column cross fades on blur-swap over duration-swap and is a plain swap under reduced motion (#1722)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, SETTINGS_SWAP_CSS);
  assertStringIncludes(SETTINGS_SWAP_CSS, "filter: blur(var(--blur-swap))");
  const rules = rulesOf(SETTINGS_SWAP_CSS);
  const play = rules.find((rule) => rule.selectors.some((each) => each.includes("data-swap")));
  assertStringIncludes(play?.body ?? "", "var(--duration-swap)");
  assertStringIncludes(play?.body ?? "", "var(--ease-standard)");
  // Nothing animates under reduced motion: the rule is only for a root that is not marked.
  assert(play?.selectors.every((each) => each.startsWith(":root:not([data-reduced-motion])")));
});

Deno.test("kit amendments: the sidebar's ground slides to the current row on tokens, jumps under reduced motion and hides under forced colors (#1722)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, SIDEBAR_THUMB_CSS);
  const rules = rulesOf(SIDEBAR_THUMB_CSS);
  const bodyOf = (selector: string) =>
    rules.find((rule) => rule.selectors.includes(selector))?.body ?? "";
  assertStringIncludes(bodyOf(":root .nui-sidebar-group__thumb"), "var(--selection-soft)");
  // The slide is only for a root not marked for reduced motion, over duration-base.
  const slide = bodyOf(":root:not([data-reduced-motion]) .nui-sidebar-group__thumb");
  assertStringIncludes(slide, "var(--duration-base)");
  assertStringIncludes(slide, "var(--ease-standard)");
  assert(
    rules.every((rule) =>
      !rule.selectors.some((each) => each.includes(":root[data-reduced-motion]"))
    ),
  );
  // The current row hands its fill to the thumb, and forced colors keep the kit's own look.
  assertStringIncludes(
    rules.find((rule) => rule.within.includes("forced-colors: none"))?.body ?? "",
    "background: transparent",
  );
  assertStringIncludes(
    rules.find((rule) => rule.within.includes("forced-colors: active"))?.body ?? "",
    "display: none",
  );
  assert(!rules.some((rule) => /\d+(ms|px|s)/.test(rule.body.replace(/0px/g, ""))), "no literals");
});

Deno.test("kit amendments: a board added scales in, one removed fades out held, and reduced motion fades or goes at once (#1722)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, HOME_MOTION_CSS);
  const rules = rulesOf(HOME_MOTION_CSS);
  const bodyOf = (selector: string) =>
    rules.find((rule) => rule.selectors.includes(selector))?.body ?? "";
  const added = bodyOf(":root:not([data-reduced-motion]) [data-added]");
  assertStringIncludes(added, "var(--duration-base)");
  assertStringIncludes(added, "var(--ease-out-strong)");
  assert(HOME_MOTION_CSS.includes("scale(var(--scale-menu-enter))"));
  const leaving = bodyOf(":root:not([data-reduced-motion]) [data-leaving]");
  assertStringIncludes(leaving, "var(--duration-swap)");
  assertStringIncludes(leaving, "var(--ease-exit)");
  assertStringIncludes(leaving, "pointer-events: none");
  // Reduced motion fades an added board over duration-fast and has no rule for a removed one.
  const reduced = bodyOf(":root[data-reduced-motion] [data-added]");
  assertStringIncludes(reduced, "var(--duration-fast)");
  assert(!HOME_MOTION_CSS.includes(":root[data-reduced-motion] [data-leaving]"));
  assert(!rules.some((rule) => /\d+(ms|px)/.test(rule.body)), "no literals");
});

Deno.test("kit amendments: Home's Sort and Starred only chips are full radius, text-small at weight 500, with kit tokens only (#1732)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, HOME_CHIPS_CSS);
  const rules = rulesOf(HOME_CHIPS_CSS);
  const bodyOf = (selector: string) =>
    rules.find((rule) => rule.selectors.includes(selector))?.body ?? "";
  const select = bodyOf(".nui-select.nui-home-chip");
  assertStringIncludes(select, "border-radius: var(--radius-full)");
  assertStringIncludes(select, "font-size: var(--text-small-size)");
  assertStringIncludes(select, "font-weight: 500");
  const button = bodyOf(".nui-button.nui-home-chip");
  assertStringIncludes(button, "font-size: var(--text-small-size)");
  // The list the chip opens is as wide as its words, and no narrower than the chip.
  const list = bodyOf(".nui-select__root:has(> .nui-home-chip) > .nui-select__list");
  assertStringIncludes(list, "inline-size: max-content");
  assertStringIncludes(list, "min-inline-size: 100%");
  assert(!rules.some((rule) => /\d+px/.test(rule.body)), "no pixel literals");
});

Deno.test("kit amendments: the start row fades over space-8 at the end that has more, at the start, or at both (#1732)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, HOME_START_CSS);
  const rules = rulesOf(HOME_START_CSS);
  const fades = rules.filter((rule) => rule.body.includes("mask-image"));
  // Three fades for the writing from the left and the same three turned for the right.
  assertEquals(fades.length, 6);
  for (const rule of fades) assertStringIncludes(rule.body, "var(--space-8)");
  const turned = fades.filter((rule) => rule.selectors.some((one) => one.includes(":dir(rtl)")));
  assertEquals(turned.length, 3, "one fade turned for each of the three");
  for (const rule of turned) {
    assertStringIncludes(rule.body, "to left");
    assert(!rule.body.includes("to right"), "a turned fade is not drawn to the right");
  }
  for (const rule of fades.filter((one) => !turned.includes(one))) {
    assertStringIncludes(rule.body, "to right");
  }
  // The row scrolls smoothly and snaps clear of the fade, and the policy's reduced motion (the
  // mark on the root, not the system's query) turns the smooth scroll and the arrows' fade off.
  const bodyOf = (selector: string) =>
    rules.find((rule) => rule.selectors.includes(selector))?.body ?? "";
  assertStringIncludes(bodyOf("[data-start-row]"), "scroll-padding-inline: var(--space-8)");
  assertStringIncludes(
    bodyOf(":root[data-reduced-motion] [data-start-row]"),
    "scroll-behavior: auto",
  );
  assertStringIncludes(
    bodyOf(":root[data-reduced-motion] [data-start-arrows]"),
    "transition: none",
  );
  assert(!HOME_START_CSS.includes("prefers-reduced-motion"), "the policy's mark, not the query");
  assert(!HOME_START_CSS.includes("data-start-row]:not"), "a row that fits has no rule");
  assert(!rules.some((rule) => /\d+px/.test(rule.body)), "no pixel literals");
});

Deno.test("kit amendments: the boards of a changed view fade in over duration-swap, with no blur on the tall wrapper (#1732)", () => {
  const rules = rulesOf(HOME_MOTION_CSS);
  const bodyOf = (selector: string) =>
    rules.find((rule) => rule.selectors.includes(selector))?.body ?? "";
  const swap = bodyOf(":root:not([data-reduced-motion]) [data-home-swap]");
  assertStringIncludes(swap, "var(--duration-swap)");
  assertStringIncludes(swap, "var(--ease-standard)");
  // A fade alone: a blur over a wrapper as tall as a thousand boards costs a frame.
  assert(!HOME_MOTION_CSS.includes("filter: blur"));
  // Under reduced motion there is no rule that animates the swap.
  assert(!HOME_MOTION_CSS.includes(":root[data-reduced-motion] [data-home-swap]"));
});

Deno.test("kit amendments: the overlay panel draws above the board's islands, a docked one stays in the flow (ADR-0575)", () => {
  const rules = rulesOf(NAVIGATION_PANEL_CSS);
  const overlay = rules.find((rule) =>
    rule.selectors.some((selector) =>
      selector.includes('data-mode="overlay"') && selector.endsWith(".nui-dock__slot")
    )
  );
  assert(overlay !== undefined, "the overlay has its own rule");
  assertStringIncludes(overlay.body, "z-index: var(--z-popover)");
  // The board's islands and docked panels sit at z-panel, so the overlay must be higher, and still
  // under tooltips.
  assert(Z_TOKENS["z-raised"] < Z_TOKENS["z-popover"], "above the chat bar and the raised chrome");
  assert(Z_TOKENS["z-panel"] < Z_TOKENS["z-raised"], "the islands are under the raised chrome");
  assert(Z_TOKENS["z-popover"] < Z_TOKENS["z-tooltip"], "under tooltips");
  const flow = rules.find((rule) =>
    rule.selectors.some((selector) => selector.includes('[data-flow="true"]'))
  );
  assertStringIncludes(flow?.body ?? "", "z-index: auto");
});

Deno.test("the navigation panel's list holds the whole ring of a focused row (#3263)", () => {
  const rules = rulesOf(NAVIGATION_PANEL_CSS);
  const named = (selector: string) =>
    rules.find((rule) => rule.selectors.includes(selector))?.body ?? "";
  const list = named(":root .nui-nav-panel__list");
  // A scroll box cuts a ring drawn outside a row, so the list pads by the ring's reach and pulls
  // back by the same, which leaves the rows and the window's offsets where they were.
  assertStringIncludes(list, "overflow-y: auto");
  assertStringIncludes(
    list,
    "margin: calc(-1 * (var(--focus-ring-gap) + var(--focus-ring-width)))",
  );
  assertStringIncludes(list, "padding: calc(var(--focus-ring-gap) + var(--focus-ring-width))");
  assertStringIncludes(named(":root .nui-nav-panel__row"), "height: var(--control-lg)");
});

Deno.test("kit amendments: Settings' sidebar keeps its full form from bp-narrow to bp-sidebar-full and the drawer below (#3310)", () => {
  const rules = rulesOf(SETTINGS_SIDEBAR_CSS);
  // The sheet writes widths in rem (a length written by hand is only 0 or 1px), the root's 16.
  const narrowest = SIZE_TOKENS["bp-narrow"] / 16;
  const full = SIZE_TOKENS["bp-sidebar-full"] / 16;
  const middle = rules.filter((rule) =>
    rule.within === `@media (${narrowest}rem <= width < ${full}rem)`
  );
  assertEquals(middle.length, 3, "the full form shown, the rail hidden, the width kept");
  assert(
    middle.some((rule) => rule.body.includes("display: none")) &&
      middle.some((rule) => rule.body.includes("width: var(--sidebar-width)")),
    "the rail is hidden and the sidebar keeps its width",
  );
  // Below bp-narrow no rule of ours touches the sidebar's box, so the kit's drawer is the kit's.
  for (const rule of rules) {
    assert(rule.within.startsWith("@media"), `${rule.selectors.join(",")} is inside a width query`);
    assert(
      rule.within.includes(`width >= ${narrowest}rem`) ||
        rule.within.includes(`${narrowest}rem <=`),
      "nothing below bp-narrow",
    );
  }
  // The page's menu button is the kit's, drawn only below bp-narrow.
  assert(
    kit.some((rule) =>
      rule.within.includes(`width < ${SIZE_TOKENS["bp-narrow"]}px`) &&
      rule.selectors.some((selector) => selector.startsWith(".nui-page__menu"))
    ),
    "the kit draws the menu button below bp-narrow",
  );
});

Deno.test("kit amendments: a radio reaches the 24 px target with a centered ::before and no other part is touched (#3311)", () => {
  const rules = rulesOf(RADIO_TARGET_CSS);
  const before = rules.find((rule) =>
    rule.selectors.some((selector) => selector.endsWith("::before"))
  );
  assert(before !== undefined, "the radio has a ::before rule");
  assertStringIncludes(before.body, "var(--hit-target-min)");
  assertStringIncludes(before.body, "position: absolute");
  // Never a fixed size: the token is the only length, so a change of the token follows.
  assert(!/\d+px\)/.test(before.body.replace("0px", "")), "no pixel length in the extension");
  // Only the radio's own class is named, so a checkbox, a switch or a button keeps its box.
  for (const rule of rules) {
    for (const selector of rule.selectors) {
      assert(selector.includes(".nui-radio-group__radio"), `${selector} names only the radio`);
    }
  }
  // It sits in the sheet the page loads.
  assertStringIncludes(KIT_AMENDMENTS_CSS, RADIO_TARGET_CSS);
  // The token the extension reaches for is the WCAG 2.5.8 least target.
  assertEquals(SIZE_TOKENS["hit-target-min"], 24);
});

Deno.test("kit amendments: a labeled checkbox reaches the 24 px target with a centered ::before and no other part is touched (#3071)", () => {
  const rules = rulesOf(CHECKBOX_TARGET_CSS);
  const before = rules.find((rule) =>
    rule.selectors.some((selector) => selector.endsWith("::before"))
  );
  assert(before !== undefined, "the labeled checkbox has a ::before rule");
  assertStringIncludes(before.body, "var(--hit-target-min)");
  assertStringIncludes(before.body, "position: absolute");
  assert(!/\d+px\)/.test(before.body.replace("0px", "")), "no pixel length in the extension");
  // Only a labeled checkbox's box is named: the unlabeled one has its own `nui-hit` growth.
  for (const rule of rules) {
    for (const selector of rule.selectors) {
      assert(selector.includes(".nui-checkbox[data-labeled]"), `${selector} names a labeled one`);
      assert(selector.includes(".nui-checkbox__box"), `${selector} names the box`);
    }
  }
  assertStringIncludes(KIT_AMENDMENTS_CSS, CHECKBOX_TARGET_CSS);
});

Deno.test("kit amendments: a card dragged out of a dialog fades the dialog out and lets the press through (#3431)", () => {
  const rules = rulesOf(PANEL_DRAG_CSS);
  const hide = rules.find((rule) => rule.body.includes("pointer-events: none"));
  assert(hide !== undefined, "the dialog takes no press while a card is dragged");
  assertStringIncludes(hide.body, "opacity: 0");
  for (const rule of rules) {
    for (const selector of rule.selectors) {
      assert(selector.includes("[data-panel-drag]"), `${selector} waits for the drag's mark`);
      assert(selector.includes(".nui-overlay:has(.nui-dialog)"), `${selector} names dialogs only`);
    }
  }
  // Over duration-fast on a token, and none under reduced motion.
  const fade = rules.find((rule) => rule.body.includes("transition"));
  assert(fade !== undefined, "the dialog fades");
  assertStringIncludes(fade.body, "var(--duration-fast)");
  assert(fade.selectors.every((selector) => selector.includes(":not([data-reduced-motion])")));
  assertStringIncludes(KIT_AMENDMENTS_CSS, PANEL_DRAG_CSS);
});

Deno.test("row drag amendments: the held row is pressed, the line has its handle-size dot and fades in (#3436)", () => {
  assertStringIncludes(ROW_DRAG_CSS, 'data-dragging="true"] { background: var(--accent-pressed)');
  assertStringIncludes(ROW_DRAG_CSS, "width: var(--handle-size); height: var(--handle-size)");
  assertStringIncludes(ROW_DRAG_CSS, "animation: nui-drop-line-in var(--duration-fast)");
  // A project row a board can drop on lights with the selection's soft ground and hairline edge (#3441).
  assertStringIncludes(
    ROW_DRAG_CSS,
    'data-drop-over="true"] { background: var(--selection-soft); box-shadow: inset 0 0 0 var(--stroke-hairline) var(--selection); }',
  );
  // The fade is behind no-preference, so reduced motion shows the line at once.
  assert(ROW_DRAG_CSS.indexOf("no-preference") < ROW_DRAG_CSS.indexOf("nui-drop-line-in var("));
  // No value of its own: every length, color and time is a token.
  assertEquals(/\d+(px|ms|rem)/.test(ROW_DRAG_CSS), false);
  assertEquals(/#[0-9a-f]{3,8}\b/i.test(ROW_DRAG_CSS), false);
  assertStringIncludes(KIT_AMENDMENTS_CSS, ROW_DRAG_CSS);
  // The dot is placed against the line, so the line must stay the positioned box it is drawn in.
  const line = rulesOf(kitCss).find((rule) => rule.selectors.includes(".nui-sidebar-item__drop"));
  assertStringIncludes(line?.body ?? "", "position: absolute");
  // The kit draws the line this amends.
  assertStringIncludes(kitCss, ".nui-sidebar-item__drop");
});

Deno.test("kit amendments: the mark of a row's reason stands on its first line (#4415)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, ROW_STATUS_CSS);
  const [line, mark, ...more] = rulesOf(ROW_STATUS_CSS);
  assertEquals(more, []);
  assertEquals(line?.selectors, [":root .nui-list-row__status"]);
  assertStringIncludes(line?.body ?? "", "align-items: flex-start");
  assertEquals(mark?.selectors, [":root .nui-list-row__status-icon"]);
  // Half of what the line is taller than the mark, so the mark is in the middle of the first line.
  assertStringIncludes(
    mark?.body ?? "",
    "margin-block-start: calc((var(--text-small-line) - var(--icon-xs)) / 2)",
  );
  // No value of its own: every length and color is a token.
  assertEquals(/\d+(px|ms|rem)/.test(ROW_STATUS_CSS), false);
  assertEquals(/#[0-9a-f]{3,8}\b/i.test(ROW_STATUS_CSS), false);
  // The kit still draws the line this amends, with the mark in the middle of every line.
  const amends = kit.find((rule) => rule.selectors.includes(".nui-list-row__status"));
  assertStringIncludes(amends?.body ?? "", "align-items: center");
});

Deno.test("kit amendments: Home's cards press to a fill and a scale, and a starter's name wraps (#3503)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, HOME_CARDS_CSS);
  const rules = rulesOf(HOME_CARDS_CSS);
  assertEquals(rules.length, 4);
  const pressedSelectors = rules[0]?.selectors.join(",") ?? "";
  const pressedBody = rules[0]?.body ?? "";
  const reducedSelectors = rules[1]?.selectors.join(",") ?? "";
  const reducedBody = rules[1]?.body ?? "";
  const titleBody = rules[2]?.body ?? "";
  const starterBody = rules[3]?.body ?? "";
  assertStringIncludes(rules[2]?.selectors.join(",") ?? "", ".nui-page__title-button");
  assertStringIncludes(titleBody, "background: var(--accent-on-ground-pressed)");
  // Held by the pointer on the card or its title link, or by a key on that link.
  for (const hold of [":active", 'data-key-press="true"', ".nui-board-card__link"]) {
    assert(pressedSelectors.includes(hold), `a card is held by ${hold}`);
  }
  assertStringIncludes(pressedBody, "background: var(--accent-pressed)");
  assertStringIncludes(pressedBody, "scale: var(--scale-pressed)");
  // Reduced motion keeps the fill and drops the scale only.
  assertStringIncludes(reducedSelectors, ":root[data-reduced-motion]");
  assertEquals(reducedBody.trim(), "scale: none;");
  // The name is never shortened, even one long word.
  assertStringIncludes(starterBody, "white-space: normal");
  assertStringIncludes(starterBody, "overflow-wrap: anywhere");
  assert(!starterBody.includes("ellipsis"), "no ellipsis on a starter's name");
  assert(!rules.some((rule) => /\d+px/.test(rule.body)), "no pixel literals");
  assert(!HOME_CARDS_CSS.includes("!important"), "no important");
});

Deno.test("a navigation row's count keeps its own room beside the More button and stays drawn (#3504)", () => {
  const rules = rulesOf(NAVIGATION_PANEL_CSS);
  const counts = rules.filter((rule) =>
    rule.selectors.some((selector) => selector.endsWith("> .nui-sidebar-item__count"))
  );
  assertEquals(counts.length, 2, "the room, and the count kept on show");
  const room = counts.find((rule) => rule.body.includes("margin-inline-end"));
  // The same room a trailing control keeps: the button's width and its two gaps, less the padding.
  assertStringIncludes(
    room?.body ?? "",
    "calc(var(--control-sm) + var(--space-1) * 2 - var(--row-padding-x))",
  );
  const shown = counts.find((rule) => rule.body.includes("opacity"));
  assertStringIncludes(shown?.body ?? "", "opacity: 1");
  for (const rule of counts) {
    assertStringIncludes(rule.selectors.join(","), 'data-menu="true"');
    assert(!/\d+px/.test(rule.body), "no pixel literals");
  }
});

Deno.test("kit amendments: an unavailable icon button is dimmed whole, once, and a labeled one keeps the kit's treatment (#3503)", () => {
  const rules = rulesOf(UNAVAILABLE_TOOL_CSS);
  const icon = rules.filter((rule) =>
    rule.selectors.some((selector) => selector.includes('[data-size^="icon"]'))
  );
  assertEquals(icon.length, 2, "the button and its content");
  const whole = icon.find((rule) => rule.selectors.every((selector) => !selector.endsWith("> *")));
  const inside = icon.find((rule) => rule.selectors.every((selector) => selector.endsWith("> *")));
  assertStringIncludes(whole?.body ?? "", "opacity: var(--opacity-disabled)");
  assertStringIncludes(inside?.body ?? "", "opacity: 1", "not dimmed twice");
  for (const rule of icon) {
    assertStringIncludes(rule.selectors.join(","), 'data-unavailable="true"');
    assertStringIncludes(rule.selectors.join(","), ".nui-button");
  }
});

Deno.test("home card press: a held card scales to scale-pressed and takes the strong edge, the scale gone under reduced motion (#3461)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, HOME_CARD_PRESS_CSS);
  const lines = HOME_CARD_PRESS_CSS.split("\n");
  const scaled = lines.filter((line) => line.includes("scale: var(--scale-pressed)"));
  assertEquals(scaled.length, 1);
  assert(scaled.every((line) => line.startsWith(":root:not([data-reduced-motion])")));
  const edge = lines.filter((line) => line.includes("border-color: var(--border-strong)"));
  assertEquals(edge.length, 1);
  assert(!edge.some((line) => line.includes("data-reduced-motion")), "the edge stays when reduced");
  // A held Enter or Space presses a card as the pointer does, and nothing is forced.
  assert(HOME_CARD_PRESS_CSS.includes('[data-key-press="true"]'));
  assert(!HOME_CARD_PRESS_CSS.includes("prefers-reduced-motion"));
  assert(!HOME_CARD_PRESS_CSS.includes("!important"));
});

Deno.test("a sidebar item's text trailing keeps its own room beside the More button (#3606)", () => {
  const rules = rulesOf(NAVIGATION_PANEL_CSS);
  const room = rules.find((rule) =>
    rule.selectors.some((selector) =>
      selector.endsWith('.nui-sidebar-item__trailing[data-text="true"]') &&
      !selector.includes(":is(")
    )
  );
  assert(room !== undefined, "text trailing has a rule");
  // The button is 32 wide with a space-1 either side; the row's own padding already takes part.
  assertStringIncludes(room.body, "margin-inline-end: calc(var(--control-sm)");
  const kept = rules.find((rule) => {
    const selector = rule.selectors.join(",");
    return selector.includes(":is(:hover") && selector.includes('[data-text="true"]');
  });
  assert(kept !== undefined, "the hover rule that keeps the text drawn exists");
  assertStringIncludes(kept.body, "opacity: 1");
});

Deno.test("a sidebar item's label button with a menu is as tall as the row, its text where it was (#3600)", () => {
  const rule = rulesOf(NAVIGATION_PANEL_CSS).find((each) =>
    each.selectors.some((selector) =>
      selector.includes('[data-split="true"]') && selector.endsWith(".nui-sidebar-item__label")
    )
  );
  assert(rule !== undefined, "the label button has a rule");
  // The button fills the row's height, and its line height is the row's so the text stays centered.
  assertStringIncludes(rule.body, "align-self: stretch");
  assertStringIncludes(rule.body, "line-height: var(--control-lg)");
});

Deno.test("a glass button's hover mixes the accent in, not the aliased glass-strong (#3687)", () => {
  assertStringIncludes(GLASS_HOVER_CSS, 'data-variant="glass"]:hover');
  assertStringIncludes(
    GLASS_HOVER_CSS,
    "color-mix(in srgb, var(--accent) 70%, var(--glass-strong))",
  );
  // A button that cannot be used, or is pressed, does not lift.
  assertStringIncludes(GLASS_HOVER_CSS, ':not(:disabled, [aria-disabled="true"], :active');
  // It reaches the page after the kit's own sheet.
  assert(KIT_AMENDMENTS_CSS.includes(GLASS_HOVER_CSS));
});

Deno.test("kit amendments: the media panel is a square with a backdrop, a veil and a fitted picture", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, MEDIA_PANEL_CSS);
  assertStringIncludes(MEDIA_PANEL_CSS, "aspect-ratio: 1 / 1");
  assertStringIncludes(MEDIA_PANEL_CSS, "width: min(var(--media-panel-size), 100%)");
  assertStringIncludes(MEDIA_PANEL_CSS, "object-fit: cover");
  assertStringIncludes(MEDIA_PANEL_CSS, `var(--canvas) ${MEDIA_PANEL_VEIL_PERCENT}%`);
  // The dark theme veils the bright backdrop more, through light-dark(), so no theme selector is needed.
  assertStringIncludes(MEDIA_PANEL_CSS, `light-dark(color-mix(`);
  assertStringIncludes(MEDIA_PANEL_CSS, `var(--canvas) ${MEDIA_PANEL_DARK_VEIL_PERCENT}%`);
  assertStringIncludes(MEDIA_PANEL_CSS, "max-width: calc(100cqw - var(--space-6) * 2)");
  assertStringIncludes(MEDIA_PANEL_CSS, "box-shadow: var(--shadow-lift)");
  // The fill panel crops to cover the square with no backdrop; the plain one keeps proportions.
  assertStringIncludes(
    MEDIA_PANEL_CSS,
    ".nui-media-panel--fill .nui-media-panel__media { position: absolute; inset: 0;",
  );
  assertStringIncludes(MEDIA_PANEL_CSS, "object-fit: cover; }");
  // The panel's hairline draws over the picture, so the cropped panel has an edge on any ground.
  assertStringIncludes(MEDIA_PANEL_CSS, ".nui-media-panel--fill::after { z-index: 2;");
  assertStringIncludes(
    MEDIA_PANEL_CSS,
    ".nui-media-panel--plain { width: 100%; aspect-ratio: auto;",
  );
  // The blur is made ahead of time: nothing in the panel filters at paint time.
  assert(!MEDIA_PANEL_CSS.includes("blur("));
  assertEquals([...MEDIA_PANEL_CSS.matchAll(/\b([2-9]|\d{2,})px\b/g)].length, 0);
  assert(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(MEDIA_PANEL_CSS), "a raw color");
});
