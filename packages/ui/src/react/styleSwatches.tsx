/**
 * @module
 * The style popover's swatches (#202, ADR-0076), drawn with the kit StylePopover's own classes so
 * they look as the kit's do and as the reference whiteboard's do: 28 pixel circles four to a row,
 * 20 apart, the color now carrying a check on a card disc and a ring, No color a card with a red
 * diagonal, and a + after them that opens the custom color field. Each grid is a radio group with
 * roving focus: the arrows move through it and wrap, Home and End go to its ends, Enter or Space
 * chooses. Hovering or focusing a swatch previews it; a click, Enter or Space commits it.
 *
 * ```mermaid
 * flowchart LR
 *   HOVER["Hover or focus"] -->|"onPreview(color)"| SCREEN["This screen only"]
 *   CHOOSE["Click, Enter, Space"] -->|"onCommit(color)"| ONE["One board.block.style"]
 *   ARROWS["Arrows, Home, End"] -->|"gridMove"| NEXT["The next swatch"]
 * ```
 */
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Nui } from "../../kit.ts";
import { boardColorToken, STICKY_PALETTE_NAMES } from "../boardPalette.ts";
import { stickyPaperToken } from "../stickyPaper.ts";
import { gridMove, isCustomColor, isPaletteName, swatchLabel } from "../colorChoice.ts";
import { STROKE_TOKENS } from "../tokens.ts";

/**
 * The sticky papers' names, for names from outside.
 */
const PAPERS: ReadonlyMap<string, (typeof STICKY_PALETTE_NAMES)[number]> = new Map(
  STICKY_PALETTE_NAMES.map((name) => [name, name]),
);

/**
 * The palette a swatch is drawn from: a sticky's draws each of its colors as the paper a sticky
 * is drawn on (ADR-0442), every other the board palette's token.
 */
export type SwatchPalette = "board" | "sticky" | "highlight";

/**
 * Whether each palette draws its colors as sticky papers.
 */
const PAPER_PALETTES: Readonly<Record<SwatchPalette, boolean>> = Object.freeze({
  board: false,
  sticky: true,
  highlight: false,
});

/**
 * The fill a swatch is drawn with: a palette color's token (a sticky paper's in the sticky
 * palette, so a swatch shows the sticky it makes), a custom color, or No color's white with a red
 * diagonal.
 */
export function swatchFill(value: string, palette: SwatchPalette = "board"): string {
  if (value === "none") {
    return "linear-gradient(to top right, transparent calc(50% - 1px), var(--destructive) " +
      "calc(50% - 1px), var(--destructive) calc(50% + 1px), transparent calc(50% + 1px)), " +
      "var(--card)";
  }
  const paper = PAPER_PALETTES[palette] ? PAPERS.get(value) : undefined;
  if (paper !== undefined) return `var(--${stickyPaperToken(paper)})`;
  if (isPaletteName(value)) return `var(--${boardColorToken(value)})`;
  return isCustomColor(value) ? value : "transparent";
}

/**
 * The swatches in a row, as the kit's StylePopover lays them out.
 */
export const STYLE_SWATCH_COLUMNS = 4;

/**
 * The props of one grid of swatches.
 */
export interface SwatchGridProps {
  /**
   * The grid's name for assistive technology: "All colors", "Brand colors".
   */
  readonly label: string;
  readonly values: readonly string[];
  /**
   * The color now, or `mixed`, which checks none.
   */
  readonly current: string;
  /**
   * A last cell after the swatches: the + that opens the custom color field.
   */
  readonly extra?: ReactNode;
  /**
   * A swatch's own name, a brand color's (#221), shown before its color in its tooltip and read
   * out; the color's own words when it gives none.
   */
  readonly names?: ((value: string) => string | undefined) | undefined;
  /**
   * The palette its swatches are drawn from; the board's when it gives none.
   */
  readonly palette?: SwatchPalette | undefined;
  onPreview(color: string | null): void;
  onCommit(color: string): void;
}

/**
 * One grid of swatches, a radio group with roving focus, four to a row.
 */
export function SwatchGrid(props: SwatchGridProps): ReactNode {
  const chosen = props.values.indexOf(props.current);
  const [focused, setFocused] = useState(chosen < 0 ? 0 : chosen);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof HTMLElement) || !event.target.hasAttribute("data-swatch")) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      const value = props.values[focused];
      if (value !== undefined) props.onCommit(value);
      event.preventDefault();
      return;
    }
    const next = gridMove(focused, props.values.length, event.key, STYLE_SWATCH_COLUMNS);
    if (next === null) return;
    // The arrows move the focus and preview the swatch they land on; nothing is set yet.
    event.preventDefault();
    setFocused(next);
    buttons.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={props.label}
      className="nui-style-popover__grid"
      data-part={props.label === "Brand colors" ? "brand" : "colors"}
      onKeyDown={onKeyDown}
    >
      {props.values.map((value, index) => (
        <Swatch
          key={value}
          value={value}
          name={props.names?.(value)}
          palette={props.palette ?? "board"}
          checked={value === props.current}
          tabbable={index === focused}
          onRef={(element) => {
            buttons.current[index] = element;
          }}
          onFocus={() => {
            setFocused(index);
            props.onPreview(value);
          }}
          onPreview={props.onPreview}
          onCommit={props.onCommit}
        />
      ))}
      {props.extra}
    </div>
  );
}

/**
 * The props of one swatch.
 */
interface SwatchProps {
  readonly value: string;
  readonly name?: string | undefined;
  readonly palette: SwatchPalette;
  readonly checked: boolean;
  readonly tabbable: boolean;
  onRef(element: HTMLButtonElement | null): void;
  onFocus(): void;
  onPreview(color: string | null): void;
  onCommit(color: string): void;
}

/**
 * One swatch: a 28 pixel circle in its color, the color now with a check and a ring, named for
 * assistive technology and in its tooltip.
 */
function Swatch(props: SwatchProps): ReactNode {
  const label = props.name === undefined
    ? swatchLabel(props.value)
    : `${props.name}, ${props.value}`;
  const none = props.value === "none";
  return (
    <button
      ref={props.onRef}
      type="button"
      role="radio"
      aria-checked={props.checked}
      aria-label={label}
      data-tip={label}
      tabIndex={props.tabbable ? 0 : -1}
      data-swatch={props.value}
      data-none={none ? "true" : undefined}
      data-state={props.checked ? "on" : "off"}
      className="nui-style-popover__swatch nui-focus"
      style={none ? undefined : { background: swatchFill(props.value, props.palette) }}
      onMouseEnter={() => props.onPreview(props.value)}
      onFocus={props.onFocus}
      onClick={() => props.onCommit(props.value)}
    >
      {props.checked
        ? (
          <span className="nui-style-popover__check" aria-hidden="true">
            <Nui.Icon name="check" size="xs" />
          </span>
        )
        : null}
    </button>
  );
}

/**
 * The + after the swatches, which opens the custom color field.
 */
export function AddColorButton(props: { readonly open: boolean; onPress(): void }): ReactNode {
  return (
    <button
      type="button"
      className="nui-style-popover__add nui-focus"
      aria-label="Add a custom color"
      aria-expanded={props.open}
      data-tip="Add a custom color"
      data-add-color=""
      onClick={props.onPress}
    >
      <Nui.Icon name="plus" size="sm" />
    </button>
  );
}

/**
 * The fewest rows of swatches the colors scroller shows however short the popover is held
 * (#1320): two, or every row when there are fewer.
 */
export const SWATCH_ROWS_KEPT = 2;

/**
 * How far a swatch's focus ring reaches past its edge, in pixels: the ring's gap and then its
 * width, as the kit's `nui-focus` draws them.
 */
export const SWATCH_RING_REACH = STROKE_TOKENS["focus-ring-gap"] +
  STROKE_TOKENS["focus-ring-width"];

/**
 * The least height of the colors scroller holding `count` cells (#1320): `SWATCH_ROWS_KEPT` full
 * rows (fewer when there are fewer), with the gaps between them and the scroller's own padding,
 * which holds the first and last rows' focus rings. A count that is not a number of cells
 * (`NaN`, negative) holds none; an infinite one holds the two rows.
 */
export function swatchScrollFloor(count: number): string {
  const cells = Number.isNaN(count) ? 0 : Math.max(0, count);
  const rows = Math.min(SWATCH_ROWS_KEPT, Math.ceil(cells / STYLE_SWATCH_COLUMNS));
  const gaps = Math.max(0, rows - 1);
  return `calc(var(--swatch-lg) * ${rows} + var(--space-3) * ${gaps} + var(--space-1) * 2)`;
}

/**
 * A scroller's visible box and where it is scrolled to, and an item in it, all in window pixels.
 */
export interface RevealFrame {
  /**
   * The top of the scroller's visible content box, past its border.
   */
  readonly viewTop: number;
  /**
   * The visible height, its client height.
   */
  readonly viewHeight: number;
  readonly scrollTop: number;
  readonly itemTop: number;
  readonly itemHeight: number;
}

/**
 * Where a scroller scrolls to so an item and `margin` around it (a swatch and its ring) are in
 * view (#1320): unchanged when they already are, just far enough when they are not, the item's
 * top first when it is taller than the view. Never below 0, and where it is now for any number
 * that is not finite.
 */
export function revealScrollTop(frame: RevealFrame, margin: number): number {
  const values = [
    frame.viewTop,
    frame.viewHeight,
    frame.scrollTop,
    frame.itemTop,
    frame.itemHeight,
  ];
  const now = Number.isFinite(frame.scrollTop) ? Math.max(0, frame.scrollTop) : 0;
  if (!values.every(Number.isFinite) || !Number.isFinite(margin)) return now;
  const reach = Math.max(0, margin);
  const start = frame.itemTop - reach - frame.viewTop;
  const end = frame.itemTop + Math.max(0, frame.itemHeight) + reach - frame.viewTop;
  if (start < 0) return Math.max(0, now + start);
  const over = end - Math.max(0, frame.viewHeight);
  return over > 0 ? Math.max(0, now + Math.min(start, over)) : now;
}

/**
 * Scrolls the checked swatch of a scroller into view with its ring: when the scroller is drawn,
 * when the color changes, and whenever its height changes, as when the popover is held short of
 * its room (#1320). The scroller alone moves; the page and the popover do not.
 */
function useRevealChecked(scroller: RefObject<HTMLDivElement | null>, current: string): void {
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const reveal = () => {
      const checked = element.querySelector('[data-swatch][data-state="on"]');
      if (!(checked instanceof HTMLElement)) return;
      const view = element.getBoundingClientRect();
      const item = checked.getBoundingClientRect();
      const next = revealScrollTop({
        viewTop: view.top + element.clientTop,
        viewHeight: element.clientHeight,
        scrollTop: element.scrollTop,
        itemTop: item.top,
        itemHeight: item.height,
      }, SWATCH_RING_REACH);
      if (next !== element.scrollTop) element.scrollTop = next;
    };
    reveal();
    // A page with no ResizeObserver (a test's stand-in) reveals once, when drawn.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(element);
    return () => observer.disconnect();
  }, [scroller, current]);
}

/**
 * What the colors scroller is given.
 */
export interface SwatchScrollProps {
  /**
   * The cells it holds, the + among them, which sets the least height it keeps.
   */
  readonly count: number;
  /**
   * The color now, whose swatch is kept in view.
   */
  readonly current: string;
  readonly children: ReactNode;
  readonly onContextMenu?: ((event: MouseEvent<HTMLDivElement>) => void) | undefined;
  readonly onKeyDown?: ((event: KeyboardEvent<HTMLDivElement>) => void) | undefined;
}

/**
 * The swatches' scroll: it reaches into the card's right padding, so a classic scrollbar sits
 * there, as the reference whiteboard's does, and never narrows the four columns into a sideways
 * scroll.
 */
const SCROLL_STYLE: CSSProperties = Object.freeze({
  overflowX: "hidden",
  scrollbarWidth: "thin",
  marginInlineEnd: "calc(var(--space-3) * -1)",
  paddingInlineEnd: 0,
});

/**
 * The colors scroller (#1320): the kit's StylePopover scroll, six rows at most, and when the
 * popover is held short of that, still two full rows with the checked swatch and its ring in view.
 * It is marked `data-popup-scroll`, so the context toolbar's popup knows how much height it can
 * give up (contextToolbar.tsx) and moves the popover rather than squeeze it past the two rows.
 */
export function SwatchScroll(props: SwatchScrollProps): ReactNode {
  const scroller = useRef<HTMLDivElement>(null);
  useRevealChecked(scroller, props.current);
  return (
    <div
      ref={scroller}
      className="nui-style-popover__scroll"
      data-popup-scroll=""
      style={{ ...SCROLL_STYLE, minHeight: swatchScrollFloor(props.count) }}
      onContextMenu={props.onContextMenu}
      onKeyDown={props.onKeyDown}
    >
      {props.children}
    </div>
  );
}
