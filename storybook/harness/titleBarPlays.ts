/// <reference lib="dom" />
/**
 * @module
 * The title bar's design checks (design specification 4.1, #1720), each run on the app's own bar
 * with the window frame drawn custom, so the caption buttons are there: every control shows the
 * one outer focus ring whole and unclipped on the keyboard, takes its ground's pressed fill while
 * held, holds its open fill and shows no tooltip while the navigation panel it opens is showing,
 * and Escape from that panel gives the keyboard back to the mark.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { pressWithMouse } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectPressed, tokenValue } from "./pressedChecks.ts";
import { fitsWithin, grownBy, shadowLayers, type Sides } from "./ringGeometry.ts";

/**
 * One control of the bar: how it is found, and the fills it takes. Close keeps Windows' red, held
 * a step deeper in its own token, `caption-close-pressed`, so its held fill (`held` null) is checked against that.
 */
export interface TitleBarControl {
  readonly name: string;
  readonly selector: string;
  /**
   * The token of the fill under the pointer.
   */
  readonly hover: string;
  /**
   * The token of the fill while held, or null for Close.
   */
  readonly held: string | null;
  /**
   * Whether the control sits flush to the window's edge, so its ring is drawn inside it.
   */
  readonly flush: boolean;
}

/**
 * The bar's controls, in keyboard order.
 */
export const TITLE_BAR_CONTROLS: readonly TitleBarControl[] = [
  {
    name: "the mark",
    selector: "#titlebar-menu",
    hover: "accent-on-ground",
    held: "accent-on-ground-pressed",
    flush: false,
  },
  {
    name: "Search",
    selector: "#titlebar-search",
    hover: "accent-on-ground",
    held: "accent-on-ground-pressed",
    flush: false,
  },
  {
    name: "Minimize",
    selector: ".nui-caption-buttons__button[data-action='minimize']",
    hover: "accent-on-ground",
    held: "accent-on-ground-pressed",
    flush: true,
  },
  {
    name: "Maximize",
    selector: ".nui-caption-buttons__button[data-action='maximize'], " +
      ".nui-caption-buttons__button[data-action='restore']",
    hover: "accent-on-ground",
    held: "accent-on-ground-pressed",
    flush: true,
  },
  {
    name: "Close",
    selector: ".nui-caption-buttons__button[data-action='close']",
    hover: "caption-close",
    held: null,
    flush: true,
  },
];

/**
 * The control a selector names, refused by name when the bar does not draw it.
 */
export function barControl(selector: string, name: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) {
    throw new StoryCheckError(`the title bar draws no ${name}`);
  }
  return found;
}

/**
 * Waits for the bar and its caption buttons, then for the page to settle.
 */
export async function titleBarReady(): Promise<void> {
  await waitUntil(
    () =>
      document.getElementById("titlebar-menu") !== null &&
      document.querySelector(".nui-caption-buttons__button") !== null,
    "the title bar and its caption buttons",
  );
  await animationFrames(2);
}

/**
 * The box a control's outer ring reaches: its box grown by the ring's gap and width.
 */
function ringReach(control: HTMLElement): Sides {
  const style = getComputedStyle(document.documentElement);
  const reach = Number.parseFloat(style.getPropertyValue("--focus-ring-gap")) +
    Number.parseFloat(style.getPropertyValue("--focus-ring-width"));
  return grownBy(control.getBoundingClientRect(), reach);
}

/**
 * The nearest ancestor that clips what the ring draws past the control, or null when none does.
 */
function clippingAncestor(
  control: HTMLElement,
  reach: Sides,
): HTMLElement | null {
  for (
    let each = control.parentElement;
    each !== null;
    each = each.parentElement
  ) {
    const style = getComputedStyle(each);
    const clips = [style.overflowX, style.overflowY].some((value) => value !== "visible");
    const box = each.getBoundingClientRect();
    if (clips && !fitsWithin(reach, box)) return each;
  }
  return null;
}

/**
 * Takes the keyboard to `control` and checks its ring is the one ring: a gap in the ground's
 * color, then the ring's own, and the whole of it drawn, clipped neither by an ancestor nor by
 * the window. An ordinary control draws it outside its box; a flush one (the caption buttons, at
 * the window's edge) draws it inside its box, which the window never cuts.
 */
export async function expectRing(
  control: HTMLElement,
  name: string,
  flush: boolean,
): Promise<void> {
  // Focus is taken as the keyboard takes it, so :focus-visible holds and the ring is drawn.
  control.focus({ focusVisible: true });
  expectTrue(
    control.matches(":focus-visible"),
    `${name} takes the keyboard's focus`,
  );
  const ring = tokenValue("background-color", "ring");
  const ground = tokenValue("background-color", "background");
  const drawn = () => shadowLayers(getComputedStyle(control).boxShadow);
  await waitUntil(
    () => drawn().some((layer) => layer.startsWith(ring)),
    `${name} draws its ring`,
  );
  // An ordinary control draws both layers outside its box; a flush one draws both inside it.
  expectTrue(
    drawn().every((layer) => layer.includes("inset") === flush),
    `${name}'s ring is ${flush ? "inside its box" : "outside its box"}: ${drawn().join(" | ")}`,
  );
  expectTrue(
    drawn().some((layer) => layer.startsWith(ground)),
    `${name}'s ring keeps a gap of the ground ${ground}: ${drawn().join(" | ")}`,
  );
  // The ring's whole reach must lie in the window and in every ancestor that clips.
  const reach = flush ? control.getBoundingClientRect() : ringReach(control);
  const window = {
    left: 0,
    top: 0,
    right: globalThis.innerWidth,
    bottom: globalThis.innerHeight,
  };
  expectTrue(
    fitsWithin(reach, window),
    `${name}'s ring is inside the window: ${describe(reach)}`,
  );
  const clipper = clippingAncestor(control, reach);
  expectTrue(
    clipper === null,
    `${name}'s ring is not clipped by ${clipper?.className ?? ""}`,
  );
}

/**
 * A box's four sides, for a failure's words.
 */
function describe(box: Sides): string {
  return [box.left, box.top, box.right, box.bottom].map((side) => side.toFixed(1)).join(", ");
}

/**
 * Close holds Windows' red a step deeper than its hover, `caption-close-pressed`.
 */
async function expectCloseHeld(close: HTMLElement): Promise<void> {
  const want = tokenValue("background-color", "caption-close-pressed");
  close.setAttribute("data-key-press", "true");
  try {
    await waitUntil(
      () => getComputedStyle(close).backgroundColor === want,
      "Close takes caption-close-pressed while held",
    );
  } finally {
    close.removeAttribute("data-key-press");
  }
}

/**
 * Runs `check` on every control of the bar and fails once with every control that failed, so one
 * run says all that is wrong.
 */
async function onEveryControl(
  check: (control: HTMLElement, each: TitleBarControl) => Promise<void>,
): Promise<void> {
  const failures: string[] = [];
  for (const each of TITLE_BAR_CONTROLS) {
    try {
      await check(barControl(each.selector, each.name), each);
    } catch (error) {
      if (!(error instanceof StoryCheckError)) throw error;
      failures.push(error.message);
    }
  }
  expectTrue(failures.length === 0, failures.join("; "));
}

/**
 * Every control of the bar shows the outer ring on the keyboard.
 */
export async function everyControlShowsTheOuterRing(): Promise<void> {
  await titleBarReady();
  await onEveryControl((control, each) => expectRing(control, each.name, each.flush));
}

/**
 * Under the pointer (`data-hovered`, which the kit and the amendments read beside `:hover`) every
 * control takes its hover fill.
 */
export async function everyControlTakesItsHoverFill(): Promise<void> {
  await titleBarReady();
  await onEveryControl(async (control, each) => {
    const want = tokenValue("background-color", each.hover);
    control.setAttribute("data-hovered", "true");
    try {
      await waitUntil(
        () => getComputedStyle(control).backgroundColor === want,
        `${each.name} takes ${each.hover} under the pointer`,
      );
    } finally {
      control.removeAttribute("data-hovered");
    }
  });
}

/**
 * Holding any control shows its pressed fill, `accent-on-ground-pressed`.
 */
export async function everyControlTakesItsPressedFill(): Promise<void> {
  await titleBarReady();
  await onEveryControl((control, each) =>
    each.held === null
      ? expectCloseHeld(control)
      : expectPressed(control, each.held, false, each.name)
  );
}

/**
 * The words of every tooltip the page shows now.
 */
export function tooltipsShowing(): string[] {
  return [
    ...document.querySelectorAll(
      "[data-document-tooltip], [data-island-tooltip], [data-rail-tooltip] [role='tooltip'], " +
        ".nui-title-bar__tip",
    ),
  ].map((tip) => (tip.textContent ?? "").trim());
}

/**
 * Rests the pointer on `control`, as a person does.
 */
function rest(control: HTMLElement): void {
  control.dispatchEvent(
    new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
  );
}

/**
 * The mark's tooltip shows at rest, and the panel it opens takes it away and holds the mark's
 * `accent-on-ground` fill while open.
 */
export async function noTooltipOverTheOpenPanel(): Promise<void> {
  await titleBarReady();
  const mark = barControl("#titlebar-menu", "the mark");
  // The pointer rests on the mark first, as a person's does, so there is a tooltip to take away.
  rest(mark);
  await waitUntil(
    () => tooltipsShowing().length > 0,
    "the mark's tooltip at rest",
  );
  await pressWithMouse(mark);
  await waitUntil(
    () => tooltipsShowing().length === 0,
    "no tooltip once the panel is open",
  );
  expectEqual(
    mark.getAttribute("aria-expanded"),
    "true",
    "the mark says its panel is open",
  );
  await waitUntil(
    () =>
      getComputedStyle(mark).backgroundColor ===
        tokenValue("background-color", "accent-on-ground"),
    "the mark holds accent-on-ground while its panel is open",
  );
  rest(mark);
  await animationFrames(30);
  expectEqual(
    tooltipsShowing().length,
    0,
    "resting on the open mark shows none",
  );
}

/**
 * Escape in the open panel closes it and the keyboard goes back to the mark.
 */
export async function escapeReturnsToTheMark(): Promise<void> {
  await titleBarReady();
  const mark = barControl("#titlebar-menu", "the mark");
  mark.click();
  // Escape is sent to the panel's own search field, where the keyboard is when it is open.
  await waitUntil(
    () => document.getElementById("navigation-search") !== null,
    "the panel",
  );
  const field = barControl("#navigation-search", "the panel's search field");
  field.focus();
  field.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  await waitUntil(
    () => document.activeElement === mark,
    "the keyboard back on the mark",
  );
  await waitUntil(
    () => mark.getAttribute("aria-expanded") === "false",
    "the panel closed",
  );
}

/**
 * Waits for a part of the bar to reach `color`, as the bar's color transition ends. The bar eases
 * its parts from the active ink to the dimmed one when the window goes inactive, so a read in the
 * first frames after `data-inactive` shows a color between the two; the part must still arrive.
 */
async function reachesColor(
  element: HTMLElement,
  color: string,
  words: string,
): Promise<void> {
  await waitUntil(
    () => getComputedStyle(element).color === color,
    `${words} reaches its color`,
  );
  expectEqual(getComputedStyle(element).color, color, words);
}

/**
 * An inactive window draws the mark, Search and the caption glyphs in
 * `titlebar-inactive-foreground`, and Search comes back to full ink under the pointer.
 */
export async function inactiveWindowDimsTheBar(): Promise<void> {
  await titleBarReady();
  await waitUntil(
    () =>
      document.getElementById("titlebar")?.getAttribute("data-inactive") ===
        "true",
    "the bar says the window is inactive",
  );
  // Every part reads the one dimmed color, whichever of the kit's variables carries it.
  const dimmed = tokenValue("color", "titlebar-inactive-foreground");
  const close = barControl(
    ".nui-caption-buttons__button[data-action='close']",
    "Close",
  );
  await reachesColor(close, dimmed, "Close's glyph is dimmed");
  const minimize = barControl(
    ".nui-caption-buttons__button[data-action='minimize']",
    "Minimize",
  );
  await reachesColor(minimize, dimmed, "Minimize's glyph is dimmed");
  await reachesColor(
    barControl("#titlebar-menu", "the mark"),
    dimmed,
    "the mark is dimmed",
  );
  const search = barControl("#titlebar-search", "Search");
  await reachesColor(search, dimmed, "Search's words are dimmed");
  const caps = barControl(
    "#titlebar-search .nui-kbd__key",
    "Search's key caps",
  );
  await reachesColor(caps, dimmed, "its key caps are dimmed");
  const divider = document.querySelector<HTMLElement>(".nui-title-bar__divider");
  if (divider !== null) {
    expectEqual(
      getComputedStyle(divider).backgroundColor,
      tokenValue("background-color", "border"),
      "the divider falls back to border",
    );
  }
  search.setAttribute("data-hovered", "true");
  try {
    await waitUntil(
      () => getComputedStyle(search).color === tokenValue("color", "foreground"),
      "Search comes back to the ink under the pointer",
    );
  } finally {
    search.removeAttribute("data-hovered");
  }
}

/**
 * A window that cannot be resized draws Maximize disabled as Windows does: its glyph in
 * `titlebar-inactive-foreground`, announced disabled, and no fill under the pointer or held.
 */
export async function disabledMaximizeTakesNoFill(): Promise<void> {
  await waitUntil(
    () =>
      document.querySelector(
        ".nui-caption-buttons__button[data-action='maximize']",
      ) !== null,
    "the caption buttons",
  );
  const maximize = barControl(
    ".nui-caption-buttons__button[data-action='maximize']",
    "Maximize",
  );
  expectEqual(
    maximize.getAttribute("aria-disabled"),
    "true",
    "Maximize says it is disabled",
  );
  expectEqual(
    getComputedStyle(maximize).color,
    tokenValue("color", "titlebar-inactive-foreground"),
    "its glyph is dimmed",
  );
  // The pointer rests on it and a key holds it: still no fill, and nothing left set after.
  maximize.setAttribute("data-key-press", "true");
  maximize.setAttribute("data-hovered", "true");
  try {
    await animationFrames(4);
    const clear = "rgba(0, 0, 0, 0)";
    expectEqual(
      getComputedStyle(maximize).backgroundColor,
      clear,
      "no fill under the pointer or held",
    );
  } finally {
    maximize.removeAttribute("data-key-press");
    maximize.removeAttribute("data-hovered");
  }
}

/**
 * The keyboard on a control with words of its own shows its tooltip, whole inside the window: the
 * mark sits 8 from the window's edge, where a tooltip centered under it lost its first letters.
 */
async function expectTooltipInWindow(name: string): Promise<void> {
  await waitUntil(
    () => tooltipsShowing().length > 0,
    `${name} shows its tooltip on the keyboard`,
  );
  await animationFrames(2);
  const window = {
    left: 0,
    top: 0,
    right: globalThis.innerWidth,
    bottom: globalThis.innerHeight,
  };
  for (const bubble of document.querySelectorAll(".nui-tooltip__bubble")) {
    const box = bubble.getBoundingClientRect();
    expectTrue(
      fitsWithin(box, window),
      `${name}'s tooltip is inside the window: ${describe(box)}`,
    );
  }
}

/**
 * A state one control of the bar is drawn in for its picture.
 */
export type BarState = "hover" | "pressed" | "focus" | "focus-hover";

/**
 * Puts the control called `name` in `state` and checks it, leaving it so, for the story's picture:
 * hover is the pointer over it (`data-hovered`), pressed is a held key (`data-key-press`), focus
 * is the keyboard on it, and focus-hover is both at once (the ring on Close's red fill).
 */
export async function controlInState(
  name: string,
  state: BarState,
): Promise<void> {
  await titleBarReady();
  const each = TITLE_BAR_CONTROLS.find((control) => control.name === name);
  if (each === undefined) {
    throw new StoryCheckError(`the bar has no control called ${name}`);
  }
  const control = barControl(each.selector, each.name);
  if (state === "focus" || state === "focus-hover") {
    if (state === "focus-hover") control.setAttribute("data-hovered", "true");
    await expectRing(control, each.name, each.flush);
    if (!each.flush) await expectTooltipInWindow(each.name);
    return;
  }
  const token = state === "hover" ? each.hover : each.held ?? "caption-close-pressed";
  const want = tokenValue("background-color", token);
  control.setAttribute(
    state === "hover" ? "data-hovered" : "data-key-press",
    "true",
  );
  await waitUntil(
    () => getComputedStyle(control).backgroundColor === want,
    `${each.name} takes ${token} when ${state === "hover" ? "hovered" : "held"}`,
  );
}
