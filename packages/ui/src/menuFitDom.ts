/// <reference lib="dom" />
/**
 * @module
 * The page side of menuFit.ts (#1110): measures the kit's menus as the page draws them, puts each
 * submenu panel on the side of its menu with room, keeps a menu that is taller than the kit
 * assumed inside the window, and says on each menu which edge has rows beyond it. It says the same
 * on each dialog body, which scrolls when the dialog meets the window (#1187). It gives each
 * submenu panel one row in the tab order, as the kit gives its top-level menu, so a submenu that
 * scrolls has keyboard access to its scroll (#1433). It keeps a submenu out of the height the kit
 * places its menu from, so a short menu with a tall submenu low in the window settles (#1452).
 * `kit.ts` installs it when the kit loads, so every menu and dialog the app opens has it.
 */
import {
  fitPanel,
  moreRows,
  panelLift,
  placementHeight,
  shiftIntoWindow,
  tabStopOf,
} from "./menuFit.ts";
import { snapToDevicePixels } from "./pixelSnap.ts";

/**
 * The selector of a submenu panel the kit draws.
 */
const PANEL = ".nui-menu__panel";

/**
 * The attribute the kit sets on a menu while one of its submenus is open, which stops the menu
 * scrolling.
 */
const SUBMENU_OPEN = "data-submenu-open";

/**
 * The attribute the kit sets on the row under the pointer or the keys, and on the row whose
 * submenu is open.
 */
const HIGHLIGHTED = "data-highlighted";

/**
 * The selector of a row the kit draws in a menu.
 */
const ROW = ".nui-menu__item";

/**
 * The selector of a dialog's body, which scrolls when the dialog meets the window.
 */
const DIALOG_BODY = ".nui-dialog__body";

/**
 * The selector of every box that says which of its edges has more beyond it: a menu, a submenu
 * panel, a dialog's body and a tool flyout.
 */
const SCROLL_BOXES = `.nui-menu, ${DIALOG_BODY}, .nui-tool-flyout`;

/**
 * Whether the page reads right to left, where a submenu's `end` side is its left.
 */
function reversed(element: Element): boolean {
  return getComputedStyle(element).direction === "rtl";
}

/**
 * Reads `read` with every menu around `element` drawn at its resting place: a menu that is still
 * entering is scaled and moved by its enter motion (`MENU_MOTION_CSS`), so its box is not where
 * it settles. An important `transform: none` outranks the running animation for the one read and
 * is taken off before the frame is painted, so the motion is not seen to stop.
 */
function atRest<T>(element: HTMLElement, read: () => T): T {
  const menus: HTMLElement[] = [];
  for (let menu = element.closest<HTMLElement>(".nui-menu"); menu !== null;) {
    menus.push(menu);
    menu = menu.parentElement?.closest<HTMLElement>(".nui-menu") ?? null;
  }
  const before = menus.map((menu) => menu.style.getPropertyValue("transform"));
  for (const menu of menus) menu.style.setProperty("transform", "none", "important");
  try {
    return read();
  } finally {
    menus.forEach((menu, index) => {
      const prior = before[index] ?? "";
      if (prior === "") menu.style.removeProperty("transform");
      else menu.style.setProperty("transform", prior);
    });
  }
}

/**
 * Puts one submenu panel on the side of its menu that fits the window. The kit's own side is kept
 * in `data-fit-from`, so a later pass (the window resized) starts from what the kit drew.
 */
export function fitPanelElement(panel: HTMLElement): void {
  const menu = panel.parentElement?.closest<HTMLElement>(".nui-menu");
  if (menu === null || menu === undefined) return;
  const from = panel.dataset["fitFrom"] ?? panel.dataset["side"] ?? "end";
  panel.dataset["fitFrom"] = from;
  const rtl = reversed(panel);
  // Undo an earlier fit first, so what is measured is where the kit drew the panel.
  panel.dataset["side"] = from;
  panel.style.removeProperty("max-width");
  panel.style.removeProperty("min-width");
  const [drawn, parent] = atRest(
    panel,
    () => [panel.getBoundingClientRect(), menu.getBoundingClientRect()],
  );
  const fit = fitPanel({
    place: (from === "end") !== rtl ? "right" : "left",
    panelLeft: drawn.left,
    panelRight: drawn.right,
    menuLeft: parent.left,
    menuRight: parent.right,
    viewportWidth: panel.ownerDocument.documentElement.clientWidth,
  });
  panel.dataset["side"] = (fit.place === "right") !== rtl ? "end" : "start";
  if (fit.maxWidth !== null) {
    panel.style.setProperty("min-width", "0");
    panel.style.setProperty("max-width", `${fit.maxWidth}px`);
  }
}

/**
 * Lifts one submenu panel so that its foot lies inside the window, from its box at rest (#2543).
 * The kit lifts a panel by what runs past the window's foot as it measures it on the render that
 * opens it, while the menu is still entering scaled by its enter motion, so a tall submenu low in
 * the window kept its foot past the edge once the motion ended. This measures it drawn at rest, and
 * runs again when the enter motion ends.
 */
export function liftPanelElement(panel: HTMLElement): void {
  // Undo the kit's lift first, so what is measured is where the panel is drawn.
  panel.style.translate = "";
  const box = atRest(panel, () => panel.getBoundingClientRect());
  const lift = panelLift(box.top, box.bottom, panel.ownerDocument.documentElement.clientHeight);
  if (lift > 0) panel.style.translate = `0 ${-Math.round(lift)}px`;
}

/**
 * Lifts every submenu panel inside `menu`.
 */
function liftPanelsIn(menu: HTMLElement): void {
  for (const panel of menu.querySelectorAll<HTMLElement>(PANEL)) liftPanelElement(panel);
}

/**
 * Moves a menu the kit placed with `position: fixed` up so that it lies inside the window. The kit
 * places a menu at a point or against an anchor as if it were at most 384 pixels tall; a menu with
 * submenus is allowed the window's height (the rules below), since the kit does not scroll a menu
 * while a submenu is open, and so may now run past the foot.
 */
export function keepMenuInWindow(menu: HTMLElement): void {
  if (getComputedStyle(menu).position !== "fixed") return;
  const box = atRest(menu, () => menu.getBoundingClientRect());
  const top = shiftIntoWindow(box.top, box.height, menu.ownerDocument.documentElement.clientHeight);
  // A moved menu lands on a whole device pixel (#1790).
  if (Math.abs(top - box.top) >= 0.5) menu.style.setProperty("top", `${snapToDevicePixels(top)}px`);
}

/**
 * The browser's own reading of an element's `scrollHeight`, found on the element's prototype chain
 * when it is first needed rather than when this module loads, so the module loads wherever no
 * page exists yet.
 */
function nativeScrollHeight(menu: HTMLElement): (() => number) | undefined {
  for (
    let proto = Object.getPrototypeOf(menu);
    proto !== null;
    proto = Object.getPrototypeOf(proto)
  ) {
    const reading = Object.getOwnPropertyDescriptor(proto, "scrollHeight")?.get;
    if (reading !== undefined) return reading;
  }
  return undefined;
}

/**
 * Makes a menu answer `scrollHeight` as `placementHeight` says (#1452). The kit reads it in its
 * layout effect, in the same turn as the render that opened a submenu and before this page's
 * observers run, so the answer is given by the menu itself: its own height while one of its
 * submenus is open, and the browser's reading otherwise. A menu is changed once.
 */
export function keepSubmenuOutOfPlacement(menu: HTMLElement): void {
  const native = nativeScrollHeight(menu);
  if (native === undefined || Object.hasOwn(menu, "scrollHeight")) return;
  Object.defineProperty(menu, "scrollHeight", {
    configurable: true,
    get: (): number =>
      placementHeight(
        menu.getAttribute(SUBMENU_OPEN) === "true",
        menu.clientHeight,
        Number(native.call(menu)),
      ),
  });
}

/**
 * Says on a menu or a dialog's body which of its edges has more beyond it, as `data-more` (`above`,
 * `below`, both words, or none), which the scroll shadows read. A menu that does not scroll, as
 * while one of its submenus is open, says none (#1186).
 */
export function showMoreRows(menu: HTMLElement): void {
  const { overflowY } = getComputedStyle(menu);
  const { above, below } = moreRows(
    menu.scrollTop,
    menu.clientHeight,
    menu.scrollHeight,
    overflowY,
  );
  const words = [above ? "above" : "", below ? "below" : ""].filter((word) => word !== "");
  if (words.length === 0) menu.removeAttribute("data-more");
  else menu.setAttribute("data-more", words.join(" "));
}

/**
 * Gives a submenu panel one row in the tab order (#1433): its highlighted row, else its first row
 * that is not dimmed, takes `tabindex=0` and every other row of its own `-1`. The kit draws every
 * submenu row at `-1` and never writes the attribute again while that stays its value, so the
 * panel keeps what is set here until its rows or its highlight change, and then this runs again.
 * Rows of a submenu open inside the panel are that submenu's, not this one's.
 */
export function keepTabStop(panel: HTMLElement): void {
  const rows = [...panel.querySelectorAll<HTMLElement>(ROW)].filter((row) =>
    row.closest(".nui-menu") === panel
  );
  const stop = tabStopOf(rows.map((row) => ({
    highlighted: row.getAttribute(HIGHLIGHTED) === "true",
    disabled: row.getAttribute("aria-disabled") === "true",
  })));
  rows.forEach((row, index) => {
    const wanted = index === stop ? "0" : "-1";
    // Written only when it changes, so a pass over a panel already right touches nothing.
    if (row.getAttribute("tabindex") !== wanted) row.setAttribute("tabindex", wanted);
  });
}

/**
 * Gives the submenu panel that holds `node`, if any, its tab stop again: its rows or its
 * highlight changed.
 */
function keepTabStopAround(node: Node): void {
  const element = node instanceof Element ? node : node.parentElement;
  const panel = element?.closest<HTMLElement>(PANEL);
  if (panel !== null && panel !== undefined) keepTabStop(panel);
}

/**
 * The menus and dialog bodies whose scrolling is watched, so each is watched once.
 */
const WATCHED = new WeakSet<HTMLElement>();

/**
 * The menu or dialog body that holds `node`, if any: the box whose shadows change when what is
 * inside it changes.
 */
function holderOf(node: Node): HTMLElement | undefined {
  const element = node instanceof Element ? node : node.parentElement;
  return element?.closest<HTMLElement>(SCROLL_BOXES) ?? undefined;
}

/**
 * Watches one menu or dialog body for its scroll shadows, once. A dialog body keeps its size
 * while what it holds grows (a picture loading, a section shown), so its sections are watched for
 * their size too.
 */
function watch(box: HTMLElement, sizes: ResizeObserver): void {
  if (WATCHED.has(box)) return;
  WATCHED.add(box);
  if (box.matches(".nui-menu")) keepSubmenuOutOfPlacement(box);
  // The enter motion has ended, so the panels' boxes are where they rest (#2543).
  if (box.matches(".nui-menu:not(.nui-menu__panel)")) {
    box.addEventListener("animationend", () => liftPanelsIn(box));
  }
  box.addEventListener("scroll", () => showMoreRows(box), { passive: true });
  // The first reading comes with the observation, once the box has its size.
  sizes.observe(box);
  if (box.matches(DIALOG_BODY)) { for (const section of box.children) sizes.observe(section); }
}

/**
 * Settles the menus and dialog bodies at or below `node`, which the page just drew: each submenu
 * panel is fitted to the window and given its tab stop, each box is watched for its scroll
 * shadows, and the box that holds `node` has its shadows and its tab stop read again, since rows
 * came or went.
 */
function settleIn(node: Node, sizes: ResizeObserver): void {
  if (!(node instanceof HTMLElement)) return;
  // The node may be a menu, or a popover, a dialog or a list that holds one; a class search is quick.
  const inside = node.querySelectorAll<HTMLElement>(SCROLL_BOXES);
  for (const box of node.matches(SCROLL_BOXES) ? [node, ...inside] : inside) {
    if (box.matches(PANEL)) {
      fitPanelElement(box);
      liftPanelElement(box);
      keepTabStop(box);
    }
    watch(box, sizes);
  }
  // A section added to a dialog body already open is watched for its size as well.
  if (node.parentElement?.matches(DIALOG_BODY) === true) sizes.observe(node);
  // Rows added to a menu or a dialog already open change how far it scrolls.
  const holder = node.parentElement === null ? undefined : holderOf(node.parentElement);
  if (holder !== undefined) showMoreRows(holder);
  // Rows added to a submenu already open change which of them is its tab stop.
  if (node.parentElement !== null) keepTabStopAround(node.parentElement);
}

/**
 * Reads again what an observed element's new size changes: a menu is kept inside the window and
 * says what it has beyond its edges; a dialog body, or a section of one, has its body's shadows
 * read again. A gone element is let go.
 */
function resizedBox(target: Element, sizes: ResizeObserver): void {
  if (!(target instanceof HTMLElement)) return;
  if (!target.isConnected) {
    sizes.unobserve(target);
    return;
  }
  if (target.matches(".nui-menu:not(.nui-menu__panel)")) keepMenuInWindow(target);
  const box = target.matches(SCROLL_BOXES) ? target : target.parentElement;
  if (box !== null && box.matches(SCROLL_BOXES)) showMoreRows(box);
}

/**
 * Reads again what a changed attribute changes: a submenu opening or closing stops or starts its
 * menu scrolling (#1186), and a row's highlight moving moves its submenu's tab stop (#1433).
 */
function changedAttribute(record: MutationRecord): void {
  const target = record.target;
  if (record.attributeName === HIGHLIGHTED) {
    keepTabStopAround(target);
    return;
  }
  if (target instanceof HTMLElement && target.matches(SCROLL_BOXES)) showMoreRows(target);
}

/**
 * What an installed fitter keeps, to stop it.
 */
const INSTALLED = new WeakMap<Document, () => void>();

/**
 * Fits every submenu panel the page draws, as it is drawn and when the window is resized, gives
 * each one row in the tab order, and says on each menu and dialog body whether it has more to
 * scroll to. Safe to call more than once for a document; answers a function that stops it.
 */
export function installMenuFit(page: Document | undefined): () => void {
  if (page === undefined || page.defaultView === null) return () => {};
  const installed = INSTALLED.get(page);
  if (installed !== undefined) return installed;
  const view = page.defaultView;
  // A menu's size changes when the kit caps its height, and a gone menu is let go.
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) resizedBox(target, sizes);
  });
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") {
        changedAttribute(record);
        continue;
      }
      for (const added of record.addedNodes) settleIn(added, sizes);
      // Rows taken from a menu or a dialog body change how far it scrolls.
      if (record.removedNodes.length === 0) continue;
      const holder = holderOf(record.target);
      if (holder !== undefined) showMoreRows(holder);
      keepTabStopAround(record.target);
    }
  });
  observer.observe(page.documentElement, {
    childList: true,
    subtree: true,
    attributeFilter: [SUBMENU_OPEN, HIGHLIGHTED],
  });
  const resized = () => {
    for (const panel of page.querySelectorAll<HTMLElement>(PANEL)) {
      fitPanelElement(panel);
      liftPanelElement(panel);
    }
  };
  view.addEventListener("resize", resized);
  const stop = () => {
    observer.disconnect();
    sizes.disconnect();
    view.removeEventListener("resize", resized);
    INSTALLED.delete(page);
  };
  INSTALLED.set(page, stop);
  return stop;
}
