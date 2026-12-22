/**
 * @module
 * Home's start row (design 4.2.4, #1732): the starting points as cards in one row that scrolls and
 * snaps a card at a time. Where more cards lie past an end, that end fades over `space-8` and its
 * arrows are offered on hover and on focus, the one with nothing past it unavailable so the keyboard
 * is never dropped where a press ends the row; where the whole row fits, there is no fade and no
 * arrow.
 */
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./language.ts";
import { alongRow } from "./rowCells.ts";
import { prefersReducedMotion } from "./foldMotion.ts";
import { shownStartingPoints, type StartingPointId } from "./startingPoints.ts";

/**
 * Which ends of a scrolling row have more past them.
 */
export interface MoreOfRow {
  readonly before: boolean;
  readonly after: boolean;
}

/**
 * Whether more of a row lies before and after what is shown. Positions are fractions of a pixel in
 * a zoomed page, so less than a pixel counts as the end; a row that does not overflow, or whose
 * measures are not numbers, has no more either way.
 */
export function moreOfRow(
  scrolled: number,
  shown: number,
  whole: number,
): MoreOfRow {
  const finite = [scrolled, shown, whole].every(Number.isFinite);
  if (!finite || whole - shown < 1) return { before: false, after: false };
  // Right-to-left rows scroll by negative amounts; the distance from the start is what counts.
  const from = Math.abs(scrolled);
  return { before: from >= 1, after: whole - shown - from >= 1 };
}

/**
 * The row's ends that have more, kept current as it scrolls and as its size changes.
 */
function useMoreOfRow(row: { readonly current: HTMLElement | null }): MoreOfRow {
  const [more, setMore] = useState<MoreOfRow>({ before: false, after: false });
  const measure = useCallback(() => {
    const element = row.current;
    if (element === null) return;
    const next = moreOfRow(element.scrollLeft, element.clientWidth, element.scrollWidth);
    setMore((held) => held.before === next.before && held.after === next.after ? held : next);
  }, [row]);
  useLayoutEffect(() => {
    const element = row.current;
    if (element === null) return;
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watcher?.observe(element);
    return () => {
      element.removeEventListener("scroll", measure);
      watcher?.disconnect();
    };
  }, [row, measure]);
  return more;
}

/**
 * Moves the keyboard along the start row: Left and Right to the card before and after, Home and End
 * to the first and last (under right-to-left writing the row starts at the right, so Left and Right
 * swap). A press with a modifier, and a key another part has already used, are left alone.
 */
function alongStartRow(event: KeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return;
  }
  const target = event.target;
  if (!(target instanceof Element)) return;
  const cards = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="listitem"]')];
  const at = cards.findIndex((card) => card.contains(target));
  const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
  const to = at < 0 ? null : alongRow(event.key, at, cards.length, rtl);
  const control = to === null ? null : cards[to]?.querySelector<HTMLElement>("button, a[href]");
  if (control === null || control === undefined) return;
  event.preventDefault();
  control.focus();
}

/**
 * What the row asks to scroll into view: any element.
 */
export interface ScrollableTarget {
  scrollIntoView(options: ScrollIntoViewOptions): void;
}

/**
 * Brings a control the keyboard has reached fully into the row. The browser leaves a focused card
 * as it is when part of it shows, and the row's fade and scroll padding cover that part, so the end
 * card kept its ring cut by the row (#3503). Asking for the nearest edge scrolls it in at once, and
 * not at all when it already shows; a target that is not an element (the row itself, the window)
 * is left alone.
 */
export function scrollFocusedCardIn(target: ScrollableTarget | null): void {
  target?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
}

/**
 * Keeps the keyboard where it was when the arrow it is on is no longer there to press. An arrow at an
 * end of the row is unavailable, not disabled (`aria-disabled`, so it stays in the keyboard order
 * and keeps focus), so only the arrows going away altogether when the row stops overflowing drops
 * the keyboard to the page. It then goes to the other arrow if that one is still offered, else to
 * the first card of the row.
 */
function useKeptFocus(
  arrows: { readonly current: HTMLElement | null },
  row: { readonly current: HTMLElement | null },
  more: MoreOfRow,
): void {
  const on = useRef<0 | 1 | null>(null);
  useLayoutEffect(() => {
    const element = arrows.current;
    if (element === null) return undefined;
    const sides = [...element.querySelectorAll<HTMLElement>("button")];
    const seen = (event: FocusEvent) => {
      const at = sides.findIndex((side) => side === event.target);
      on.current = at === 0 || at === 1 ? at : null;
    };
    const left = (event: FocusEvent) => {
      if (event.relatedTarget !== null) on.current = null;
    };
    element.addEventListener("focusin", seen);
    element.addEventListener("focusout", left);
    const was = on.current;
    const still = was === 0 ? more.before : was === 1 ? more.after : true;
    // Only a keyboard that fell to the page is given back: where it is somewhere else it stays.
    // Fallen to the page: an unavailable arrow keeps focus (aria-disabled), so that is the only
    // way the keyboard is lost here.
    const active = document.activeElement;
    const fell = active === document.body || active === null;
    if (!still) on.current = null;
    if (!still && fell) {
      const other = sides[was === 0 ? 1 : 0];
      const open = was === 0 ? more.after : more.before;
      const card = row.current?.querySelector<HTMLElement>("button, a[href]");
      (open && other !== undefined ? other : card)?.focus();
    }
    return () => {
      element.removeEventListener("focusin", seen);
      element.removeEventListener("focusout", left);
    };
  }, [arrows, row, more.before, more.after]);
}

/**
 * The document tooltip of an arrow: its name, and where there is nothing past the end it points to,
 * the reason it is unavailable (`data-tip-note`), so a person who reaches it is told why.
 */
function arrowTip(name: string, available: boolean, reason: string): Record<string, string> {
  return available ? { "data-tip": name } : { "data-tip": name, "data-tip-note": reason };
}

/**
 * The Previous and Next arrows of the start row, drawn only where the row has more past an end,
 * the one with nothing past it unavailable. They sit on the heading's line, beside the title and
 * clear of the cards, so they never cover one.
 */
export function StartRowArrows(
  props: {
    readonly more: MoreOfRow;
    readonly page: (direction: 1 | -1) => void;
    readonly arrows?: RefObject<HTMLDivElement | null>;
  },
): ReactNode {
  const translate = useTranslate();
  const { more } = props;
  // The glyphs point the way the row scrolls: under right-to-left writing Next points left.
  const rtl = typeof document !== "undefined" && document.documentElement.dir === "rtl";
  return (
    <div
      ref={props.arrows ?? null}
      data-start-arrows=""
      className="flex items-center gap-[var(--space-1)]"
    >
      {more.before || more.after
        ? (
          <>
            <Nui.Button
              variant="glass"
              size="icon"
              icon={rtl ? "chevron-right" : "chevron-left"}
              unavailable={!more.before}
              aria-label={translate("home.start.previous")}
              {...arrowTip(
                translate("home.start.previous"),
                more.before,
                translate("home.start.atFirst"),
              )}
              onClick={() => props.page(-1)}
            />
            <Nui.Button
              variant="glass"
              size="icon"
              icon={rtl ? "chevron-left" : "chevron-right"}
              unavailable={!more.after}
              aria-label={translate("home.start.next")}
              {...arrowTip(
                translate("home.start.next"),
                more.after,
                translate("home.start.atLast"),
              )}
              onClick={() => props.page(1)}
            />
          </>
        )
        : null}
    </div>
  );
}

/**
 * The start row: the starting points as cards in one row that scrolls, with Previous and Next
 * where there is more to scroll to and a fade at the end that has more.
 */
export function StartRow(
  props: { readonly start: (start: StartingPointId) => void },
): ReactNode {
  const translate = useTranslate();
  const row = useRef<HTMLDivElement>(null);
  const arrows = useRef<HTMLDivElement>(null);
  const more = useMoreOfRow(row);
  useKeptFocus(arrows, row, more);
  const page = (direction: 1 | -1) => {
    const element = row.current;
    if (element !== null) {
      // The policy's reduced motion, not the system's: the call names its own behavior, which wins
      // over the sheet's, so it asks for a jump itself.
      element.scrollBy({
        left: direction * element.clientWidth,
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    }
  };
  return (
    <section aria-labelledby="home-start-title" className="mt-[var(--space-8)]">
      <div className="mb-[var(--space-3)] flex min-h-[var(--control-md)] items-center justify-between gap-[var(--space-4)]">
        <h2 id="home-start-title" className="text-heading">
          {translate("home.start.title")}
        </h2>
        <StartRowArrows more={more} page={page} arrows={arrows} />
      </div>
      <div
        ref={row}
        role="list"
        data-start-row=""
        onKeyDown={alongStartRow}
        onFocus={(event) =>
          scrollFocusedCardIn(event.target instanceof Element ? event.target : null)}
        data-more-before={more.before ? "" : undefined}
        data-more-after={more.after ? "" : undefined}
        // The row scrolls, so it hides what lies past its box: the padding gives a focused card's
        // ring its room inside the box, and the negative margin keeps the cards where they were.
        className="-m-[calc(var(--focus-ring-gap)+var(--focus-ring-width))] flex snap-x snap-mandatory gap-[var(--space-4)] overflow-x-auto p-[calc(var(--focus-ring-gap)+var(--focus-ring-width))]"
      >
        {shownStartingPoints().map((point) => (
          <div
            key={point.id}
            role="listitem"
            className="w-[var(--start-card-width)] shrink-0 snap-start"
          >
            <Nui.BoardCard
              className="w-full"
              variant="starter"
              starter={point.id}
              title={point.id === "blank" ? translate("home.start.blank") : point.label}
              onClick={() => props.start(point.id)}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
