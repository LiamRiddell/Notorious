/// <reference lib="dom" />
/**
 * @module
 * The checks of the window layer stories (agent chat step 2): what the window draws with a layer
 * absent, empty, holding the end strip and throwing, where the keyboard goes when a layer that
 * held it goes away, that the F6 ring is the one it was, and that the title bar's buttons sit
 * between the mark and Search without overlapping either.
 */
import { REGION_ORDER, regionsOf } from "./windowLayersRegions.ts";
import { expectEqual, expectTrue } from "./assertions.ts";
import { waitForSteadyCamera } from "./gestures.ts";
import { waitForHarness } from "./harnessState.ts";
import type { PlayContext } from "./storyTypes.ts";
import type { WindowLayersArgs } from "./windowLayersStory.tsx";

type Context = PlayContext<WindowLayersArgs>;

/**
 * Waits until `check` holds or about a second has passed, since a screen may draw late.
 */
export async function until(check: () => boolean): Promise<boolean> {
  for (let tries = 0; tries < 20; tries++) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

/**
 * What the window drew of the layers, read from the story's element.
 */
function layers(context: Context) {
  const root = context.canvasElement;
  return {
    drawn: [...root.querySelectorAll("[data-window-layer]")],
    strip: root.querySelector("[data-window-dock]"),
    content: root.querySelector(".nui-dock__content"),
  };
}

/**
 * With the layer absent the window has no layer, no strip and no chat button, and the title bar's
 * extension slot, which is always drawn while a vault is open, holds nothing.
 */
export async function drawsNothing(context: Context): Promise<void> {
  expectTrue(
    await until(() => context.canvasElement.querySelector(".nui-dock__content") !== null),
    "the screen is drawn",
  );
  const found = layers(context);
  expectEqual(found.drawn.length, 0, "no layer is drawn");
  expectTrue(found.strip === null, "no end strip");
  expectTrue(
    context.canvasElement.querySelector("[data-chat-button]") === null,
    "no chat button",
  );
  const slot = context.canvasElement.querySelector("[data-title-items]");
  expectTrue(slot === null || slot.childNodes.length === 0, "the title bar slot holds nothing");
}

/**
 * A layer that draws nothing a person sees takes no room: the screen is the width it is without it.
 */
export async function drawsNothingAPersonSees(context: Context): Promise<void> {
  expectTrue(await until(() => layers(context).drawn.length === 1), "the layer is drawn");
  const found = layers(context);
  expectTrue(found.strip === null, "the layer holds no strip");
  expectEqual(
    found.drawn[0]?.getBoundingClientRect().width,
    0,
    "the layer is no wider than nothing",
  );
  expectEqual(
    found.content?.getBoundingClientRect().right,
    context.canvasElement.ownerDocument.documentElement.clientWidth,
    "the screen reaches the window's end",
  );
  const host = context.canvasElement.querySelector("[data-window-layer-host]");
  expectEqual(
    host === null ? "none" : getComputedStyle(host).display,
    "contents",
    "the layer's host has no box of its own",
  );
}

/**
 * The strip is there, the screen ends where it starts and keeps the card's gutter, and on a board
 * the frame the layer is given follows the canvas.
 */
export async function screenLaysOutBesideTheStrip(context: Context): Promise<void> {
  // The strip is drawn, and the screen ends where it starts.
  expectTrue(await until(() => layers(context).strip !== null), "the strip is drawn");
  const { strip, content } = layers(context);
  const stripBox = strip?.getBoundingClientRect();
  const contentBox = content?.getBoundingClientRect();
  expectTrue(stripBox !== undefined && contentBox !== undefined, "both are on screen");
  const mirrored = context.canvasElement.ownerDocument.dir === "rtl";
  const beside = mirrored
    ? Math.abs((contentBox?.left ?? 0) - (stripBox?.right ?? 1)) <= 1
    : Math.abs((contentBox?.right ?? 0) - (stripBox?.left ?? 1)) <= 1;
  expectTrue(beside, "the screen ends where the strip starts");
  expectTrue((stripBox?.width ?? 0) > 0, "the strip has a width");
  const bar = context.canvasElement.querySelector("[data-titlebar]")?.getBoundingClientRect();
  expectTrue((stripBox?.top ?? 0) >= (bar?.bottom ?? 0) - 1, "the strip is clear of the title bar");
  if (context.args.screen !== "board") return;
  const canvas = context.canvasElement.querySelector(".nui-canvas");
  const canvasBox = canvas?.getBoundingClientRect();
  expectTrue(
    (canvasBox?.right ?? Infinity) <= (stripBox?.left ?? 0) + 1 || mirrored,
    "the canvas shrank to the room beside the strip",
  );
  expectTrue(
    await until(() => {
      const given = context.canvasElement.querySelector("[data-frame-width]")
        ?.getAttribute("data-frame-width");
      return given !== undefined && given !== null && given !== "none" &&
        Math.abs(Number(given) - (canvas?.getBoundingClientRect().width ?? 0)) <= 1;
    }),
    "the frame the layer is given is the canvas's width beside the strip",
  );
}

/**
 * A layer that threw is replaced by its own card, and the screen under it still works.
 */
export async function aLayerThatThrowsIsCaught(context: Context): Promise<void> {
  expectTrue(
    await until(() => context.canvasElement.querySelector("[role='alert']") !== null),
    "the layer's card is drawn",
  );
  const text = context.canvasElement.textContent ?? "";
  expectTrue(text.includes("Your work is saved"), "it says the work is safe");
  expectTrue(layers(context).strip === null, "a layer that threw holds no strip");
  expectTrue(
    context.canvasElement.querySelector(".nui-dock__content") !== null,
    "the screen is still drawn",
  );
  expectTrue(
    context.canvasElement.querySelector("[data-titlebar]") !== null,
    "so is the title bar",
  );
  expectCardClearOfBars(context);
}

/**
 * The card a failed part leaves covers neither Search nor the navigation button.
 */
function expectCardClearOfBars(context: Context): void {
  const card = context.canvasElement.querySelector("[role='alert']")?.getBoundingClientRect();
  for (const id of ["titlebar-search", "titlebar-menu"]) {
    const control = context.canvasElement.ownerDocument.getElementById(id)?.getBoundingClientRect();
    if (control === undefined || card === undefined) continue;
    const apart = card.right <= control.left || card.left >= control.right ||
      card.bottom <= control.top || card.top >= control.bottom;
    expectTrue(apart, `the card does not cover ${id}`);
  }
}

/**
 * Break the layer with the keyboard inside it: focus goes to the board or the title bar, never to
 * the page's body, the strip is given back, and Try again draws the layer and its strip afresh.
 */
export async function aLayerThatThrowsGivesTheKeyboardBack(context: Context): Promise<void> {
  // Put the keyboard inside the layer, then break the layer.
  expectTrue(await until(() => layers(context).strip !== null), "the layer holds its strip");
  const page = context.canvasElement.ownerDocument;
  const button = context.canvasElement.querySelector<HTMLButtonElement>("[data-break]");
  button?.focus();
  expectTrue(page.activeElement === button, "the keyboard is inside the layer");
  button?.click();
  expectTrue(
    await until(() => context.canvasElement.querySelector("[role='alert']") !== null),
    "the card replaces the layer",
  );
  expectTrue(
    page.activeElement !== page.body && page.activeElement !== null,
    "focus is not dropped to the body",
  );
  expectTrue(
    page.activeElement?.closest("[data-region='board'], [data-region='title']") !== null,
    "the keyboard is in the board or the title bar",
  );
  expectTrue(layers(context).strip === null, "the strip was given back");
  const again = [...page.querySelectorAll("button")].find((one) =>
    one.textContent?.trim() === "Try again"
  );
  again?.click();
  expectTrue(
    await until(() => layers(context).strip !== null),
    "Try again draws the layer and its strip afresh",
  );
  // The board fits the width the strip leaves it, and its picture is taken once that camera has
  // stopped (#3096): the scene fitted before the strip was back would end at 100%, not the fit.
  const state = await waitForHarness(globalThis);
  state.fitBoard();
  await waitForSteadyCamera(() => state.camera());
  // Where the keyboard landed after the card gave it back depends on the last input, so a focus
  // ring on the board card came and went between runs; the picture is taken with none.
  if (page.activeElement instanceof HTMLElement) page.activeElement.blur();
  expectTrue(page.activeElement === page.body, "the keyboard ends on the page, the same each run");
}

/**
 * The layers join no F6 stop of their own and the ring is made of the regions it always was.
 */
export async function theRingIsUnchanged(context: Context): Promise<void> {
  expectTrue(await until(() => layers(context).drawn.length > 0), "a layer is drawn");
  for (const layer of layers(context).drawn) {
    expectTrue(
      !layer.hasAttribute("data-region"),
      "a layer has no region of its own before step 4",
    );
  }
  const stops = regionsOf(context.canvasElement.ownerDocument).map((stop) => stop.name);
  expectTrue(stops.length > 0, "the ring has stops");
  for (const name of stops) {
    expectTrue(
      REGION_ORDER.some((region) => region === name),
      `${name} is a region of the ring`,
    );
    expectTrue(name !== "chat", "no chat stop is added by a layer alone");
  }
}

/**
 * The title bar's buttons sit between the mark and Search without overlapping either, at the
 * window's width, in the order the keyboard walks, and as no part of the drag area.
 */
export async function titleItemsSitBesideSearch(context: Context): Promise<void> {
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-title-items]") !== null),
    "the slot is drawn",
  );
  const page = context.canvasElement.ownerDocument;
  // Measure the slot against the mark and Search, and read its place in the keyboard order.
  const slot = context.canvasElement.querySelector("[data-title-items]");
  const slotBox = slot?.getBoundingClientRect();
  const apart = (other: Element | null, name: string) => {
    const box = other?.getBoundingClientRect();
    if (box === undefined || slotBox === undefined) return;
    expectTrue(
      slotBox.right <= box.left + 0.5 || slotBox.left >= box.right - 0.5,
      `the buttons do not overlap ${name}`,
    );
  };
  apart(page.getElementById("titlebar-menu"), "the mark");
  apart(context.canvasElement.querySelector(".nui-title-search"), "Search");
  const after = slot?.compareDocumentPosition(
    context.canvasElement.querySelector(".nui-title-search") ?? slot,
  ) ?? 0;
  expectTrue(
    (after & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    "the buttons come before Search in the keyboard order",
  );
  expectTrue(
    slot?.classList.contains("nui-no-drag") === true,
    "the slot is no part of the drag area",
  );
  expectEqual(
    getComputedStyle(slot ?? page.body).overflow,
    "clip",
    "the slot clips, never overlaps",
  );
  ringsAreWhole(context);
}

/**
 * Focus the first and the last button in the slot and check the focus ring each draws (the
 * outline's width and offset, which the kit paints as a ring) lies inside what the slot shows: its
 * box plus its clip margin.
 */
function ringsAreWhole(context: Context): void {
  const slot = context.canvasElement.querySelector("[data-title-items]");
  const buttons = [
    ...context.canvasElement.querySelectorAll<HTMLElement>("[data-story-title-item]"),
  ];
  if (slot === null || buttons.length === 0) return;
  // The slot clips at its own box; any clip margin it has is added to what it shows.
  const given = getComputedStyle(slot).overflowClipMargin;
  const margin = Number.parseFloat(given) || 0;
  const shown = slot.getBoundingClientRect();
  // The ring reaches the outline's offset plus its width past the button's box, on every side.
  for (const button of [buttons[0], buttons[buttons.length - 1]]) {
    button?.focus();
    const ring = getComputedStyle(button ?? slot);
    const reach = (Number.parseFloat(ring.outlineWidth) || 0) +
      (Number.parseFloat(ring.outlineOffset) || 0);
    expectTrue(reach > 0, "a focused button draws a ring");
    const box = button?.getBoundingClientRect();
    expectTrue(
      box !== undefined && box.left - reach >= shown.left - margin - 0.5 &&
        box.right + reach <= shown.right + margin + 0.5 &&
        box.top - reach >= shown.top - margin - 0.5 &&
        box.bottom + reach <= shown.bottom + margin + 0.5,
      `the focus ring is not clipped by the slot: ${
        JSON.stringify({ reach, margin, given, shown, box })
      }`,
    );
  }
}

/**
 * Six buttons asked for, four drawn.
 */
export async function titleItemsAreCapped(context: Context): Promise<void> {
  await titleItemsSitBesideSearch(context);
  expectEqual(
    context.canvasElement.querySelectorAll("[data-story-title-item]").length,
    4,
    "the title bar draws at most four buttons",
  );
}

/**
 * A button that throws is replaced by its own card; the other button, Search and the screen stay.
 */
export async function aTitleItemThatThrowsIsCaught(context: Context): Promise<void> {
  expectTrue(
    await until(() => context.canvasElement.querySelector("[role='alert']") !== null),
    "the button's card is drawn",
  );
  expectEqual(
    context.canvasElement.querySelectorAll("[data-story-title-item]").length,
    1,
    "the other button is still drawn",
  );
  expectTrue(
    context.canvasElement.querySelector(".nui-title-search") !== null,
    "Search is still drawn",
  );
  expectTrue(
    context.canvasElement.querySelector(".nui-dock__content") !== null,
    "so is the screen",
  );
  expectCardClearOfBars(context);
}
