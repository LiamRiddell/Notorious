/**
 * The rule that keeps a submenu inside the window (#1110): it stays where it fits, moves to the
 * other side of its menu when it fits there, and otherwise takes the side with more room, no wider
 * than that room, however narrow the window.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  DIALOG_SCROLL_CUE_CSS,
  fitPanel,
  FLYOUT_SCROLL_CUE_CSS,
  MENU_CSS,
  MENU_HEIGHT_CSS,
  MENU_MARGIN,
  MENU_SCROLL_CUE_CSS,
  MIN_PANEL_WIDTH,
  moreRows,
  type PanelGeometry,
  panelLift,
  placementHeight,
  scrollsOnItsOwn,
  shiftIntoWindow,
  tabStopOf,
} from "../module.ts";

/**
 * A 280 wide menu at `menuLeft` with its 320 wide panel drawn on `place`, the 1 pixel border and
 * 6 pixel padding between them, in a window `viewportWidth` wide.
 */
function geometry(
  menuLeft: number,
  viewportWidth: number,
  place: "left" | "right" = "right",
  panelWidth = 320,
): PanelGeometry {
  const menuRight = menuLeft + 280;
  const panelLeft = place === "right" ? menuRight + 7 : menuLeft - 7 - panelWidth;
  return {
    place,
    panelLeft,
    panelRight: panelLeft + panelWidth,
    menuLeft,
    menuRight,
    viewportWidth,
  };
}

Deno.test("menu fit: a panel with room stays on the side the kit drew", () => {
  assertEquals(fitPanel(geometry(100, 1280)), { place: "right", maxWidth: null });
  assertEquals(fitPanel(geometry(700, 1280, "left")), { place: "left", maxWidth: null });
});

Deno.test("menu fit: the board menu's Preferences, 320 wide past 1280, opens on the left (#1110)", () => {
  // The menu is at 708 to 988; its panel would run to 1315 on the right and has room on the left.
  assertEquals(fitPanel(geometry(708, 1280)), { place: "left", maxWidth: null });
  // A panel that fits on the right to within a pixel of the margin stays.
  const exact = 1280 - MENU_MARGIN - 7 - 280 - 320;
  assertEquals(fitPanel(geometry(exact, 1280)).place, "right");
  assertEquals(fitPanel(geometry(exact + 1, 1280)).place, "left");
});

Deno.test("menu fit: a panel on the left with no room there moves to the right", () => {
  assertEquals(fitPanel(geometry(100, 1280, "left")), { place: "right", maxWidth: null });
});

Deno.test("menu fit: a window narrower than the menu and its panel takes the side with more room, narrower", () => {
  // 600 wide: a panel 320 wide has 600 - 8 - 387 = 205 pixels on the right and 281 - 7 - 8 on the left.
  const narrow = fitPanel(geometry(300, 600));
  assertEquals(narrow.place, "left");
  assertEquals(narrow.maxWidth, 300 - 7 - MENU_MARGIN);
  // The menu at the left edge of a 400 wide window: the right has 400 - 8 - 295 = 97.
  const tight = fitPanel(geometry(8, 400));
  assertEquals(tight, { place: "right", maxWidth: 97 });
});

Deno.test("menu fit: a window narrower than the menu never makes a panel narrower than a row can read", () => {
  for (const width of [0.5, 1, 50, 120, 200, 280]) {
    const fit = fitPanel(geometry(0, width));
    assert(fit.maxWidth === null || fit.maxWidth >= MIN_PANEL_WIDTH, `${width}: ${fit.maxWidth}`);
  }
  // With no room on either side the panel keeps the side with less shortfall, at the floor.
  assertEquals(fitPanel(geometry(0, 120)), { place: "left", maxWidth: MIN_PANEL_WIDTH });
});

Deno.test("menu fit: numbers that are not measurements leave the panel where it is", () => {
  const base = geometry(708, 1280);
  const fields = [
    "panelLeft",
    "panelRight",
    "menuLeft",
    "menuRight",
    "viewportWidth",
  ] as const;
  for (const field of fields) {
    for (const edge of [NaN, Infinity, -Infinity]) {
      assertEquals(fitPanel({ ...base, [field]: edge }), { place: "right", maxWidth: null });
    }
  }
  // A panel with no width, or an inverted one, and a window with none.
  assertEquals(fitPanel({ ...base, panelRight: base.panelLeft }).maxWidth, null);
  assertEquals(fitPanel({ ...base, panelRight: base.panelLeft - 10 }).place, "right");
  assertEquals(fitPanel({ ...base, viewportWidth: 0 }).place, "right");
  assertEquals(fitPanel({ ...base, viewportWidth: -5 }).place, "right");
});

Deno.test("menu fit: any numbers give a side and a width that is none or at least the smallest", () => {
  const numbers = [...NUMERIC_EDGES, 0, 1, 280, 1280, -1, 1e9].filter(Number.isFinite);
  for (const menuLeft of numbers) {
    for (const viewportWidth of numbers) {
      for (const place of ["left", "right"] as const) {
        const fit = fitPanel(geometry(menuLeft, viewportWidth, place));
        assert(fit.place === "left" || fit.place === "right");
        assert(fit.maxWidth === null || fit.maxWidth >= MIN_PANEL_WIDTH);
      }
    }
  }
});

Deno.test("menu fit: the scroll cue is two shadows that take no room, shown by what the menu says", () => {
  assert(MENU_SCROLL_CUE_CSS.includes(".nui-menu::before, .nui-menu::after {"));
  // Each shadow's height is taken back by its margin, so no menu grows by it.
  assert(MENU_SCROLL_CUE_CSS.includes("margin-bottom: -12px"));
  assert(MENU_SCROLL_CUE_CSS.includes("margin-top: -12px"));
  // A menu that says nothing keeps both shadows at opacity 0; it is a rule, not an animation.
  assert(MENU_SCROLL_CUE_CSS.includes("opacity: 0;"));
  assert(MENU_SCROLL_CUE_CSS.includes('[data-more~="above"]::before'));
  assert(MENU_SCROLL_CUE_CSS.includes('[data-more~="below"]::after'));
  assert(!MENU_SCROLL_CUE_CSS.includes("@keyframes"));
  assert(!MENU_SCROLL_CUE_CSS.includes("</style"));
});

Deno.test("menu fit: a flyout cut to the window shows the same shadows, and one that fits shows none (#3204)", () => {
  // Only a flyout the kit gave an inline max-height has the shadows, so a flyout that fits is as it was.
  assert(FLYOUT_SCROLL_CUE_CSS.includes('.nui-tool-flyout[style*="max-height"]::before'));
  assert(FLYOUT_SCROLL_CUE_CSS.includes('.nui-tool-flyout[style*="max-height"]::after'));
  assert(!/(^|\n)\.nui-tool-flyout::(before|after)/.test(FLYOUT_SCROLL_CUE_CSS));
  // They take no room, are shown by what the flyout says, and are a rule, not an animation.
  assert(FLYOUT_SCROLL_CUE_CSS.includes("margin-bottom: -12px"));
  assert(FLYOUT_SCROLL_CUE_CSS.includes("margin-top: -12px"));
  assert(FLYOUT_SCROLL_CUE_CSS.includes("opacity: 0;"));
  assert(FLYOUT_SCROLL_CUE_CSS.includes('[data-more~="above"]::before'));
  assert(FLYOUT_SCROLL_CUE_CSS.includes('[data-more~="below"]::after'));
  assert(!FLYOUT_SCROLL_CUE_CSS.includes("@keyframes"));
  assert(!FLYOUT_SCROLL_CUE_CSS.includes("</style"));
  assert(MENU_CSS.includes(FLYOUT_SCROLL_CUE_CSS));
});

Deno.test("menu fit: a submenu panel is lifted to MENU_MARGIN inside the window's foot, from its box at rest (#2543)", () => {
  // The Add submenu of the stories: 361.5 tall from 543.8 in a window 900 tall is lifted by 13.3.
  assertEquals(panelLift(543.8, 905.3, 900), 905.3 - (900 - MENU_MARGIN));
  // Fits, or touches the margin: not lifted.
  assertEquals(panelLift(100, 400, 800), 0);
  assertEquals(panelLift(100, 800 - MENU_MARGIN, 800), 0);
  // Never lifted past the top margin: a panel taller than the window sits at the margin.
  assertEquals(panelLift(100, 2000, 800), 100 - MENU_MARGIN);
  assertEquals(panelLift(MENU_MARGIN, 2000, 800), 0);
  assertEquals(panelLift(3, 2000, 800), 0, "above the margin already: not lifted further");
  // Hostile numbers lift nothing.
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    assertEquals(panelLift(bad, 500, 400), 0);
    assertEquals(panelLift(100, bad, 400), 0);
    assertEquals(panelLift(100, 500, bad), 0);
  }
  assertEquals(panelLift(100, 500, 0), 0, "no window");
  assertEquals(panelLift(500, 100, 400), 0, "an upside down box");
});

Deno.test("menu fit: a menu is lifted by what runs past the window's foot, never above its top margin", () => {
  // Fits: where it is. Runs 90 pixels past 800 less the margin: lifted by that.
  assertEquals(shiftIntoWindow(100, 400, 800), 100);
  assertEquals(shiftIntoWindow(402, 480, 800), 800 - MENU_MARGIN - 480);
  // Right at the margin on both sides, and one pixel over.
  assertEquals(shiftIntoWindow(312, 480, 800), 312);
  assertEquals(shiftIntoWindow(313, 480, 800), 312);
  // Taller than the window, or just as tall: at the top margin.
  assertEquals(shiftIntoWindow(300, 2000, 800), MENU_MARGIN);
  assertEquals(shiftIntoWindow(300, 800, 800), MENU_MARGIN);
  // Above the top margin already: brought down to it when the menu fits, as the kit never places one.
  assertEquals(shiftIntoWindow(-50, 200, 800), MENU_MARGIN);
});

Deno.test("menu fit: a menu with no size, or in a window with none, stays where it is", () => {
  for (const edge of [NaN, Infinity, -Infinity]) {
    assertEquals(shiftIntoWindow(edge, 300, 800), edge);
    assertEquals(shiftIntoWindow(100, edge, 800), 100);
    assertEquals(shiftIntoWindow(100, 300, edge), 100);
  }
  assertEquals(shiftIntoWindow(100, 0, 800), 100);
  assertEquals(shiftIntoWindow(100, -10, 800), 100);
  assertEquals(shiftIntoWindow(100, 300, 0), 100);
  assertEquals(shiftIntoWindow(100, 300, -800), 100);
});

Deno.test("menu fit: a menu with submenus may be as tall as the window, a panel and a plain menu keep the kit's cap", () => {
  assert(MENU_HEIGHT_CSS.includes(":not(.nui-menu__panel):has(.nui-menu__sub)"));
  assert(MENU_HEIGHT_CSS.includes("--nui-menu-max-h: calc(100dvh - 16px)"));
  assert(MENU_CSS.includes(MENU_HEIGHT_CSS) && MENU_CSS.includes(MENU_SCROLL_CUE_CSS));
  assert(MENU_CSS.includes(DIALOG_SCROLL_CUE_CSS));
  assert(!MENU_CSS.includes("</style"));
});

Deno.test("menu fit: a menu has rows beyond an edge only when it scrolls and is not at that end", () => {
  const none = { above: false, below: false };
  // Rows that fit, and a one pixel overflow, have no shadows.
  assertEquals(moreRows(0, 384, 384), none);
  assertEquals(moreRows(0, 384, 385), none);
  // At the top, in the middle and at the foot of 1,044 pixels of rows in 382.
  assertEquals(moreRows(0, 382, 1044), { above: false, below: true });
  assertEquals(moreRows(300, 382, 1044), { above: true, below: true });
  assertEquals(moreRows(662, 382, 1044), { above: true, below: false });
  // Scrolled a pixel or less from an end still counts as at it.
  assertEquals(moreRows(1, 382, 1044).above, false);
  assertEquals(moreRows(661.5, 382, 1044).below, false);
});

Deno.test("menu fit: numbers that are not measurements give a menu no shadows", () => {
  for (const edge of [NaN, Infinity, -Infinity]) {
    assertEquals(moreRows(edge, 382, 1044), { above: false, below: false });
    assertEquals(moreRows(0, edge, 1044), { above: false, below: false });
    assertEquals(moreRows(0, 382, edge), { above: false, below: false });
  }
  // A menu scrolled past its end, or given a negative size, reads as not scrolling up or down.
  assertEquals(moreRows(5000, 382, 1044), { above: true, below: false });
  assertEquals(moreRows(-10, 382, 1044), { above: false, below: true });
  assertEquals(moreRows(0, -5, -5), { above: false, below: false });
});

Deno.test("dialog scroll cue: a dialog body that scrolls has the menus' shadows, which move no field", () => {
  assert(DIALOG_SCROLL_CUE_CSS.includes(".nui-dialog__body::before, .nui-dialog__body::after {"));
  assert(DIALOG_SCROLL_CUE_CSS.includes("position: sticky"));
  // Each shadow takes back its height and the body's gap between fields, so no field moves.
  assert(DIALOG_SCROLL_CUE_CSS.includes("margin-bottom: calc(-12px - var(--field-gap))"));
  assert(DIALOG_SCROLL_CUE_CSS.includes("margin-top: calc(-12px - var(--field-gap))"));
  // On the body's very edge, past the kit's padding on that side, whatever the dialog leaves out.
  assert(DIALOG_SCROLL_CUE_CSS.includes("top: calc(-1 * var(--space-5))"));
  assert(DIALOG_SCROLL_CUE_CSS.includes("bottom: calc(-1 * var(--space-2))"));
  assert(DIALOG_SCROLL_CUE_CSS.includes('[data-header="false"] .nui-dialog__body::before'));
  assert(DIALOG_SCROLL_CUE_CSS.includes('[data-footer="false"] .nui-dialog__body::after'));
  // As wide as the body with its padding, and never in the way of a click.
  assert(DIALOG_SCROLL_CUE_CSS.includes("margin-inline: calc(-1 * var(--dialog-padding))"));
  assert(DIALOG_SCROLL_CUE_CSS.includes("pointer-events: none"));
  // Shown only by what the body says, by a rule and not an animation.
  assert(DIALOG_SCROLL_CUE_CSS.includes("opacity: 0;"));
  assert(DIALOG_SCROLL_CUE_CSS.includes('.nui-dialog__body[data-more~="above"]::before'));
  assert(DIALOG_SCROLL_CUE_CSS.includes('.nui-dialog__body[data-more~="below"]::after'));
  assert(!DIALOG_SCROLL_CUE_CSS.includes("@keyframes"));
  assert(!DIALOG_SCROLL_CUE_CSS.includes("</style"));
  // The menus' rules are not widened to dialogs, nor the dialogs' to menus.
  assert(!DIALOG_SCROLL_CUE_CSS.includes(".nui-menu"));
  assert(!MENU_SCROLL_CUE_CSS.includes(".nui-dialog"));
});

Deno.test("dialog scroll cue: a dialog body has more below or above only when it overflows (#1187)", () => {
  const none = { above: false, below: false };
  // The PDF export at 1280 by 800: its body shows 516 of 822 pixels, so Scale and the rest are below.
  assertEquals(moreRows(0, 516, 822), { above: false, below: true });
  assertEquals(moreRows(120, 516, 822), { above: true, below: true });
  assertEquals(moreRows(306, 516, 822), { above: true, below: false });
  // A dialog that fits, the one a taller window draws, has neither.
  assertEquals(moreRows(0, 822, 822), none);
  // Fractional sizes from a zoomed window: under a pixel of overflow is no overflow.
  assertEquals(moreRows(0, 515.6, 516.4), none);
  assertEquals(moreRows(0, 515.6, 517), { above: false, below: true });
  // A body squeezed to nothing by a very short window still says its content is below.
  assertEquals(moreRows(0, 0, 822), { above: false, below: true });
});

Deno.test("dialog scroll cue: hostile measurements give a dialog body no shadows or an honest one", () => {
  for (const edge of NUMERIC_EDGES) {
    const reading = moreRows(edge, 516, 822);
    assert(typeof reading.above === "boolean" && typeof reading.below === "boolean");
    if (!Number.isFinite(edge)) assertEquals(reading, { above: false, below: false });
    assertEquals(moreRows(0, edge, Number.NaN), { above: false, below: false });
  }
  // Content shorter than the body, which a page mid-layout can report, has none.
  assertEquals(moreRows(0, 516, 120), { above: false, below: false });
  assertEquals(moreRows(40, 516, 120), { above: false, below: false });
});

Deno.test("menu fit: a menu with a submenu open has no shadow, though the submenu adds to its height (#1186)", () => {
  const none = { above: false, below: false };
  // The project menu with its flyout open, measured in Edge: 466 pixels of content in 249.
  assertEquals(moreRows(0, 249, 466, "visible"), none);
  assertEquals(moreRows(100, 249, 466, "visible"), none);
  // The same menu once the flyout closes, were its rows really taller than it.
  assertEquals(moreRows(0, 249, 466, "auto"), { above: false, below: true });
  assertEquals(moreRows(0, 249, 466, "scroll"), { above: false, below: true });
  // A reading with no overflow given is a box that scrolls, as before.
  assertEquals(moreRows(0, 249, 466), { above: false, below: true });
});

Deno.test("menu fit: only auto, scroll and overlay scroll a box on its own", () => {
  for (const scrolling of ["auto", "scroll", "overlay", " AUTO ", "Scroll"]) {
    assert(scrollsOnItsOwn(scrolling), scrolling);
  }
  for (const still of ["visible", "hidden", "clip", "", "initial", "inherit"]) {
    assert(!scrollsOnItsOwn(still), still);
  }
});

Deno.test("menu fit: hostile overflow values never show a shadow", () => {
  const none = { above: false, below: false };
  const hostile = [
    "__proto__",
    "constructor",
    "toString",
    "<script>alert(1)</script>",
    "\u0430uto", // A Cyrillic a, which looks like auto.
    "auto; overflow: scroll",
    "a".repeat(100_000),
    "auto\u0000",
  ];
  for (const overflow of hostile) {
    assert(!scrollsOnItsOwn(overflow), overflow.slice(0, 40));
    assertEquals(moreRows(0, 249, 466, overflow), none);
  }
  // Hostile numbers with a box that does not scroll still read as none.
  for (const edge of NUMERIC_EDGES) assertEquals(moreRows(edge, edge, edge, "visible"), none);
});

/**
 * Rows for the tab stop rule from a picture of them: `h` highlighted, `d` dimmed, `x` both, and
 * any other letter a plain row.
 */
function rowsOf(picture: string): { highlighted: boolean; disabled: boolean }[] {
  return [...picture].map((letter) => ({
    highlighted: letter === "h" || letter === "x",
    disabled: letter === "d" || letter === "x",
  }));
}

Deno.test("submenu tab stop: the highlighted row, else the first row not dimmed (#1433)", () => {
  // The Add submenu as it opens by the keys: its first row is highlighted.
  assertEquals(tabStopOf(rowsOf("h...........")), 0);
  // The keys or the pointer moved down to the seventh row.
  assertEquals(tabStopOf(rowsOf("......h.....")), 6);
  // Opened by the pointer with nothing highlighted yet: the first row.
  assertEquals(tabStopOf(rowsOf("............")), 0);
  // The last row of twelve, past the 384 pixels the kit shows whole.
  assertEquals(tabStopOf(rowsOf("...........h")), 11);
});

Deno.test("submenu tab stop: a dimmed row is never the stop", () => {
  assertEquals(tabStopOf(rowsOf("dd.h")), 3);
  assertEquals(tabStopOf(rowsOf("dd..")), 2);
  // A highlighted row that is dimmed (the kit never draws one, but a stale attribute could say
  // so) gives way to the first row that is not.
  assertEquals(tabStopOf(rowsOf("dx.")), 2);
  // The first highlighted row wins over a later one, as a row whose submenu is open and the row
  // under the pointer can both read highlighted for a moment.
  assertEquals(tabStopOf(rowsOf(".h.h")), 1);
});

Deno.test("submenu tab stop: no rows, or every row dimmed, has no stop", () => {
  assertEquals(tabStopOf([]), -1);
  assertEquals(tabStopOf(rowsOf("d")), -1);
  assertEquals(tabStopOf(rowsOf("dxdd")), -1);
});

Deno.test("submenu tab stop: an oversized submenu still has one stop, where the rule says", () => {
  const many = rowsOf(`${"d".repeat(49_999)}.${".".repeat(50_000)}`);
  assertEquals(tabStopOf(many), 49_999);
  many[70_000] = { highlighted: true, disabled: false };
  assertEquals(tabStopOf(many), 70_000);
});

Deno.test("placement height: a menu with a submenu open is as tall as its own box (#1452)", () => {
  // The submenu inside the menu makes its scroll height 455 while the menu is 158 tall.
  assertEquals(placementHeight(true, 158, 455), 158);
  // Lifting the submenu changes the scroll height, never the placement height, so no loop.
  assertEquals(placementHeight(true, 158, 383), placementHeight(true, 158, 157));
});

Deno.test("placement height: a menu with no submenu open keeps its scroll height", () => {
  assertEquals(placementHeight(false, 384, 600), 600);
  assertEquals(placementHeight(false, 158, 156), 156);
});

Deno.test("placement height: numbers that are not measurements leave the scroll height", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert(Object.is(placementHeight(true, bad, 300), 300));
    assert(Object.is(placementHeight(true, 300, bad), bad));
  }
  assertEquals(placementHeight(true, 0, 300), 300);
  assertEquals(placementHeight(true, -5, 300), 300);
});

Deno.test("placement height: a hostile scroll height or an oversized menu is still a number", () => {
  assertEquals(placementHeight(true, 1e12, 1e15), 1e12);
  for (const edge of NUMERIC_EDGES) assert(typeof placementHeight(true, 100, edge) === "number");
});
