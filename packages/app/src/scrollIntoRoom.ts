/**
 * @module
 * Moving a scrolling body so a part of it is wholly in view and clear of the shadows its edges
 * draw (the dialog body's scroll cue, 12 pixels at each edge), which a plain `scrollIntoView` with
 * `block: "nearest"` does not allow for: it stops with the part's edge on the box's edge, under
 * the shadow, so the last line of a note is half hidden.
 */

/**
 * A span of the page, as `getBoundingClientRect` gives it: where it starts and where it ends.
 */
export interface Span {
  readonly top: number;
  readonly bottom: number;
}

/**
 * The first ancestor of `element` that scrolls its own height, or null when none does.
 */
export function scrollingHolder(element: Element): HTMLElement | null {
  for (let holder = element.parentElement; holder !== null; holder = holder.parentElement) {
    const overflow = getComputedStyle(holder).overflowY;
    if (overflow === "auto" || overflow === "scroll") return holder;
  }
  return null;
}

/**
 * How far to scroll a body, down when positive, so `part` ends `bottomMargin` inside the body's
 * foot. A part already in room moves nothing, and one taller than the body shows its start rather
 * than its end. Numbers that are not finite move nothing.
 */
export function scrollToShow(
  body: Span,
  part: Span,
  topMargin: number,
  bottomMargin: number,
): number {
  const numbers = [body.top, body.bottom, part.top, part.bottom, topMargin, bottomMargin];
  if (!numbers.every(Number.isFinite)) return 0;
  // Down far enough for the foot of the part, and not so far that its own top leaves the body.
  const down = Math.max(0, part.bottom + bottomMargin - body.bottom);
  const overTop = Math.max(0, body.top + topMargin - (part.top - down));
  return down - overTop;
}

/**
 * Scrolls the body that holds `part` so `part` is wholly in view, clear of the body's shadows by
 * its own `scroll-margin`. Where nothing holds a scrolling body, `part` is scrolled into view as
 * the browser does.
 */
export function showInRoom(part: Element): void {
  const holder = scrollingHolder(part);
  if (holder === null) {
    part.scrollIntoView?.({ block: "nearest" });
    return;
  }
  const style = getComputedStyle(part);
  const box = (element: Element): Span => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  };
  const move = scrollToShow(
    box(holder),
    box(part),
    Number.parseFloat(style.scrollMarginTop) || 0,
    Number.parseFloat(style.scrollMarginBottom) || 0,
  );
  if (move !== 0) holder.scrollTop += move;
}
