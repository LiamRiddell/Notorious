/**
 * @module
 * Ctrl+click (Cmd+click) on a link in a card's text opens it in the person's browser (#170,
 * ADR-0121). The cards take no pointer, so the press is read over the canvas before the board
 * sees it, and the link under it is found among the cards' link runs by where they are drawn. A
 * press that finds one goes no further (it selects nothing); any other press is the board's. The
 * page never navigates: the core opens the address, after reading it as a link again. Resting
 * the pointer on a link shows its full address as the board's tooltip.
 */

/**
 * A rectangle on the page, as an element's client rectangles give it.
 */
export interface PageRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * The part of a drawn link run the press is matched against: its address and where it is drawn,
 * one rectangle for each line it wraps over.
 */
export interface DrawnLink {
  getAttribute(name: string): string | null;
  getClientRects(): ArrayLike<PageRect>;
}

/**
 * The part of a press the link opening reads.
 */
export interface LinkPress {
  readonly button: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly clientX: number;
  readonly clientY: number;
  getModifierState?(key: string): boolean;
}

/**
 * The attribute a card's link run carries its address in (`MarkedText`).
 */
export const LINK_ATTRIBUTE = "data-link";

/**
 * Whether a press is the one that opens a link: the main button with Ctrl or Cmd and nothing
 * else. AltGr, which Windows sends as Ctrl and Alt, is not Ctrl; Shift with Ctrl adds to the
 * selection, as on any block.
 */
export function opensLink(press: LinkPress): boolean {
  if (press.button !== 0 || press.altKey || press.shiftKey) return false;
  if (typeof press.getModifierState === "function" && press.getModifierState("AltGraph")) {
    return false;
  }
  return press.ctrlKey || press.metaKey;
}

/**
 * The address of the link drawn under a point of the page, or null. Cards drawn later are drawn
 * over earlier ones, so the last run found under the point is the one seen. A run with no
 * address, or one that is not a number-placed point, finds nothing.
 */
export function linkAt(links: Iterable<DrawnLink>, x: number, y: number): string | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let found: string | null = null;
  for (const link of links) {
    const url = link.getAttribute(LINK_ATTRIBUTE);
    if (url === null || url.length === 0) continue;
    const rects = Array.from(link.getClientRects());
    const under = rects.some((rect) =>
      x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
    );
    if (under) found = url;
  }
  return found;
}

/**
 * Opens the link under a Ctrl+click (Cmd+click) on the board in `host` with `open`, and keeps the
 * press from the board. A press on anything drawn over the canvas that takes the pointer (an open
 * edit, a menu, the chrome) is left alone, so a link is never opened from inside an edit. While
 * the pointer rests over a link with no button down, its address is the board's tooltip, read
 * once a frame. Answers how to stop listening.
 */
export function listenToLinkClicks(host: HTMLElement, open: (url: string) => void): () => void {
  const linkUnder = (event: PointerEvent): string | null => {
    const target = event.target;
    if (target !== host && !(target instanceof HTMLCanvasElement)) return null;
    return linkAt(host.querySelectorAll(`[${LINK_ATTRIBUTE}]`), event.clientX, event.clientY);
  };
  const pressed = (event: PointerEvent) => {
    if (!opensLink(event)) return;
    const url = linkUnder(event);
    if (url === null) return;
    event.preventDefault();
    event.stopPropagation();
    open(url);
  };
  // The latest hover, read in the next frame.
  let hovered: PointerEvent | null = null;
  let frame = 0;
  const showAddress = () => {
    frame = 0;
    const url = hovered === null || hovered.buttons !== 0 ? null : linkUnder(hovered);
    if (url === null) host.removeAttribute("title");
    else if (host.getAttribute("title") !== url) host.setAttribute("title", url);
  };
  const moved = (event: PointerEvent) => {
    hovered = event;
    if (frame === 0) frame = requestAnimationFrame(showAddress);
  };
  host.addEventListener("pointerdown", pressed, { capture: true });
  host.addEventListener("pointermove", moved, { passive: true });
  return () => {
    host.removeEventListener("pointerdown", pressed, { capture: true });
    host.removeEventListener("pointermove", moved);
    if (frame !== 0) cancelAnimationFrame(frame);
    host.removeAttribute("title");
  };
}
