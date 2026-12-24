/**
 * @module
 * The one shell of every docked panel (design specification §4.7, #1711): Frames, Layers and
 * Comments from their plugins, and the board record's place. It sits at the board's end edge
 * `chrome-inset` in, from under the people bar (`chrome-inset` + `control-xl` + `chrome-gap`, 64)
 * to `chrome-gap` above the zoom card and the minimap over it, whatever they measure; it is
 * `sidebar-width` 280 for lists of named rows, `comments-panel-width` 360 for Comments and
 * `inspector-width` 400 for the record, at `radius-island` on the floating material.
 *
 * One header pattern: a `control-xl` 48 row with the title in `text-heading` `space-4` from the
 * start, the actions as ghost `control-sm` buttons `space-1` apart and Close last `space-2` from
 * the end; the views, when the panel has them, under it. It slides in from its edge over
 * `duration-base` on `ease-in-out-sharp` and out over `duration-swap` on `ease-exit`; a panel
 * that takes another's place in the same commit cross fades its content instead (`blur-swap`).
 * The keyboard goes to its first field, or its first row, as it opens; Escape closes it and gives
 * the keyboard back to what had it before.
 *
 * The kit's build has no part for this (its `SidePanel` takes neither these widths nor a host's
 * views), so it is made here and reached as `Nui.DockedPanel` (ADR-0686). It takes the kit from
 * `kitLoaded.ts`, never from `kit.ts`, which imports this file.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["A panel opens"] --> SWAP{"Another panel left in this commit?"}
 *   SWAP -->|"yes"| FADE["Cross fade, blur-swap"]
 *   SWAP -->|"no"| SLIDE["Slide from the end edge"]
 *   CLOSE["Close or Escape"] --> EXIT["Slide out, then the close command"] --> OPENER["Focus back to the opener"]
 * ```
 */
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { KIT } from "../kitLoaded.ts";
import { holdMenuExit } from "../menuExit.ts";

/**
 * The panel's width group: lists of named rows, the comments, or the record and inspector.
 */
export type DockedPanelWidth = "list" | "comments" | "inspector";

/**
 * The token each width group takes.
 */
const WIDTH_TOKEN: Readonly<Record<DockedPanelWidth, string>> = Object.freeze({
  list: "var(--sidebar-width)",
  comments: "var(--comments-panel-width)",
  inspector: "var(--inspector-width)",
});

/**
 * How long after a panel leaves another that opens takes its place, in milliseconds: the same
 * commit, with room for the effects of one frame.
 */
export const SWAP_WINDOW_MS = 50;

/**
 * When the last docked panel left the page, for the next one to read.
 */
const LEFT = { at: Number.NEGATIVE_INFINITY };

/**
 * How a panel enters: sliding from its edge, or cross fading in the place of one that just left.
 */
export function enterOf(now: number, lastLeft: number): "slide" | "swap" {
  return now - lastLeft >= 0 && now - lastLeft < SWAP_WINDOW_MS ? "swap" : "slide";
}

/**
 * The bottom of the panel: `chrome-gap` over the bottom end stack (the zoom card, with the
 * minimap above it when shown) from the board's bottom, or over `chrome-inset` alone while there
 * is no stack. `stack` is the stack's height in pixels, read from the page.
 */
export function bottomOf(stack: number): string {
  const height = Number.isFinite(stack) && stack > 0 ? Math.min(stack, 10_000) : 0;
  return height === 0
    ? "calc(var(--chrome-inset) + var(--island-size) + var(--chrome-gap))"
    : `calc(var(--chrome-inset) + ${Math.round(height)}px + var(--chrome-gap))`;
}

/**
 * The height of the bottom end stack, followed as it changes (the minimap shown or hidden).
 */
function useStackHeight(): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const stack = document.querySelector<HTMLElement>("[data-board-zoom]");
    if (stack === null || typeof ResizeObserver === "undefined") return;
    const read = () => setHeight(stack.getBoundingClientRect().height);
    read();
    const watcher = new ResizeObserver(read);
    watcher.observe(stack);
    return () => watcher.disconnect();
  }, []);
  return height;
}

/**
 * What every docked panel's root shares (the shell's and the board record's): how it enters,
 * sliding or cross fading in the place of one that left in the same commit, noted as it leaves;
 * and its bottom over the bottom end stack, as a style.
 */
export function useDockedPlace(panel: RefObject<HTMLElement | null>): { readonly bottom: string } {
  const stack = useStackHeight();
  useLayoutEffect(() => {
    const element = panel.current;
    if (element !== null) element.dataset["enter"] = enterOf(performance.now(), LEFT.at);
    return () => {
      LEFT.at = performance.now();
    };
  }, [panel]);
  return { bottom: bottomOf(stack) };
}

/**
 * The first part the keyboard goes to as the panel opens: a field, else a row, else a control.
 */
const FIRST_PART = [
  "input:not([disabled])",
  "[role='option']",
  "[role='treeitem']",
  "li button:not([disabled])",
  "button:not([disabled])",
].join(", ");

/**
 * Whether `target` is a field with words in it, or text being edited, which takes Escape itself.
 */
export function holdsWords(target: unknown): boolean {
  // Off the page (a test, the server) there is no field.
  if (typeof HTMLElement === "undefined") return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  const field = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
    ? target
    : null;
  return field !== null && field.value !== "";
}

/**
 * What the shell is given.
 */
export interface DockedPanelProps {
  /**
   * The panel's name, its title and the region's accessible name.
   */
  readonly title: string;
  /**
   * Drawn after the title (an unread count).
   */
  readonly titleExtra?: ReactNode;
  readonly width: DockedPanelWidth;
  /**
   * The panel's own controls, before Close.
   */
  readonly actions?: ReactNode;
  /**
   * The views' switch, under the header.
   */
  readonly views?: ReactNode;
  /**
   * Runs the panel's close command; called once the panel has left.
   */
  readonly onClose: () => void;
  /**
   * The Close button's accessible name, in the reader's language. The host gives it, since the
   * words live in the app's message catalog.
   */
  readonly closeLabel: string;
  /**
   * The panel's root, for the canvas's insets.
   */
  readonly panelRef?: RefObject<HTMLElement | null>;
  /**
   * The data attribute that names the panel (`data-frames-panel`), for its tests and stories.
   */
  readonly name: string;
  readonly children: ReactNode;
}

/**
 * The docked panel's shell.
 */
export function DockedPanel(props: DockedPanelProps): ReactNode {
  const own = useRef<HTMLElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const place = useDockedPlace(own);
  useLayoutEffect(() => {
    const panel = own.current;
    if (panel === null) return;
    const before = document.activeElement;
    opener.current = before instanceof HTMLElement && !panel.contains(before) ? before : null;
    panel.querySelector<HTMLElement>(`[data-docked-body] :is(${FIRST_PART})`)?.focus({
      preventScroll: true,
    });
  }, []);
  const close = () => {
    const back = opener.current;
    holdMenuExit(own.current, () => {
      props.onClose();
      if (back?.isConnected === true) back.focus({ preventScroll: true });
    });
  };
  return (
    <section
      ref={(element) => {
        own.current = element;
        if (props.panelRef !== undefined) Reflect.set(props.panelRef, "current", element);
      }}
      aria-label={props.title}
      {...{ [`data-${props.name}`]: "" }}
      data-docked-panel={props.width}
      data-region="panel"
      className="nui-docked-panel"
      style={{ width: WIDTH_TOKEN[props.width], bottom: place.bottom }}
      onKeyDown={(event) => {
        // A field with words in it (a search, a rename) takes its own Escape first.
        if (event.key !== "Escape" || event.defaultPrevented || holdsWords(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <div className="nui-docked-panel__shell nui-float">
        <header className="nui-docked-panel__header">
          <h2 className="nui-docked-panel__title text-heading">
            {props.title}
            {props.titleExtra}
          </h2>
          {props.actions}
          <KIT.Button
            variant="ghost"
            size="icon-sm"
            icon="x"
            label={props.closeLabel}
            data-docked-close=""
            onClick={close}
          />
        </header>
        {props.views === undefined
          ? null
          : <div className="nui-docked-panel__views">{props.views}</div>}
        <div className="nui-docked-panel__body" data-docked-body="">
          {props.children}
        </div>
      </div>
    </section>
  );
}
