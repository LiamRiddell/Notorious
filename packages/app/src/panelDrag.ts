/// <reference lib="dom" />
/**
 * @module
 * Dragging a card out of a dialog onto the board (#3431, design specification 4.22): the templates
 * dialog's cards are the first. A press that travels past `DRAG_THRESHOLD` carries the rail's ghost
 * (`railGhost.ts`) hung from the pointer at the template's own size at the board's zoom, and the
 * dialog and its scrim fade out so the board is under it (`PANEL_DRAG_CSS`, the page's
 * `data-panel-drag` mark). Let go over the board it runs `app.template.place` with the board point
 * as the template's top start, the command Enter on the card runs without a point; let go over
 * chrome, or Escape, the ghost flies back to the card, the dialog returns and nothing is placed.
 *
 * ```mermaid
 * flowchart LR
 *   PRESS["Press on a card"] -->|"moves 6 px"| GHOST["The ghost, the dialog fades out"]
 *   GHOST -->|"let go over the board"| PLACE["app.template.place { template, at }"]
 *   GHOST -->|"Escape, or over chrome"| BACK["Flies back, the dialog returns"]
 * ```
 */
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { readFragment } from "@notorious/model/fragment";
import { type ClientPoint, RailDrag } from "./railDrag.ts";
import { zoomUnder } from "./railGhost.ts";
import type { PageCall } from "./toolSlots.ts";

/**
 * The page's mark while a card is dragged out of a dialog, which `PANEL_DRAG_CSS` reads.
 */
export const PANEL_DRAG_MARK = "panelDrag";

/**
 * A drag in progress, as the dialog that holds the card sees it: it can be stopped, which a
 * dialog that closes mid-drag does.
 */
export interface PanelDrag {
  /**
   * Whether the press has become a drag.
   */
  readonly dragging: boolean;
  /**
   * Ends the drag with nothing placed.
   */
  cancel(): void;
}

/**
 * The size, in board units, of the blocks a template's fragment text holds, or undefined when it
 * is not a fragment this version reads (never a size the ghost would draw from nothing).
 */
export function fragmentSize(text: string): { readonly w: number; readonly h: number } | undefined {
  try {
    const read = readFragment(JSON.parse(text));
    if (!read.ok) return undefined;
    const { w, h } = read.fragment.origin.bounds;
    return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { w, h } : undefined;
  } catch (error) {
    return fallbackWhenExpected(error, undefined, SyntaxError);
  }
}

/**
 * What a press on a card needs to start a drag.
 */
export interface PanelDragOptions {
  /**
   * The template the card stands for.
   */
  readonly template: string;
  /**
   * The board point under a page point, or undefined when no board is drawn.
   */
  readonly fromScreen: ((client: ClientPoint) => ClientPoint | undefined) | undefined;
  /**
   * The template's size in board units once it is known, for the ghost.
   */
  readonly size?: () => { readonly w: number; readonly h: number } | undefined;
  /**
   * Runs the drop's command.
   */
  readonly run: (call: PageCall) => void;
}

/**
 * The board's surface on `page`: the lifted card the canvas and its chrome sit in, or null when no
 * board is drawn.
 */
function boardSurface(page: Document): Element | null {
  return page.querySelector(".nui-workspace[data-surface='board'] > .nui-lifted");
}

/**
 * The parts of the board's screen a drop never lands on, as the rail's drop reads them.
 */
const CHROME = "[data-region], [role='toolbar'], [role='menu'], [role='dialog']";

/**
 * The board point under `client` when the element there is the board's surface or a block on it,
 * null over chrome, a dialog or off the board.
 */
function boardPointAt(
  page: Document,
  client: ClientPoint,
  fromScreen: PanelDragOptions["fromScreen"],
): ClientPoint | null {
  if (fromScreen === undefined || !Number.isFinite(client.x) || !Number.isFinite(client.y)) {
    return null;
  }
  const surface = boardSurface(page);
  const under = page.elementFromPoint(client.x, client.y);
  if (surface === null || under === null || !surface.contains(under)) return null;
  return under.closest(CHROME) !== null ? null : fromScreen(client) ?? null;
}

/**
 * The controls inside a card that keep a press for themselves.
 */
const OWN_CONTROLS = "button, input, textarea, [role='menuitem']";

/**
 * The row's own stretched title button, which covers the whole card so Enter on the card runs its
 * main action (#3431): a press on it is a press on the card, so it drags.
 */
const CARD_HIT = ".nui-list-row__hit";

/**
 * A press target that can answer the closest control above it.
 */
export interface PressTarget {
  closest(selector: string): { matches(selector: string): boolean } | null;
}

/**
 * Whether a press on `target` belongs to a control inside the card (its action buttons, its rename
 * field, a menu item) and so never starts a drag. The card's own stretched title button is not
 * one: it is the card, and a press that travels from it carries the card.
 */
export function controlOwnsPress(target: PressTarget | null): boolean {
  if (target === null) return false;
  const control = target.closest(OWN_CONTROLS);
  return control !== null && !control.matches(CARD_HIT);
}

/**
 * Starts the drag of a card from a press: the primary button only, never on a control inside the
 * card (its menu, its rename field). Answers the drag so its owner can cancel it when the dialog
 * goes, or null when the press does not drag.
 */
export function startPanelDrag(
  event: {
    readonly button: number;
    readonly isPrimary: boolean;
    readonly clientX: number;
    readonly clientY: number;
    readonly target: EventTarget | null;
    readonly currentTarget: { readonly ownerDocument: Document };
  },
  options: PanelDragOptions,
): PanelDrag | null {
  // Only the primary button drags, and never from a control inside the card.
  if (event.button !== 0 || !event.isPrimary) return null;
  if (controlOwnsPress(event.target instanceof Element ? event.target : null)) return null;
  // The drag reads the board under the pointer each move; the page's mark hides the dialog.
  const page = event.currentTarget.ownerDocument;
  const root = page.documentElement;
  return new RailDrag(
    {
      slot: "template",
      kind: null,
      variant: null,
      template: options.template,
      ...(options.size === undefined ? {} : { size: options.size }),
    },
    { x: event.clientX, y: event.clientY },
    {
      boardAt: (client) => boardPointAt(page, client, options.fromScreen),
      run: options.run,
      zoom: (client) => zoomUnder(options.fromScreen, client),
      dragging: (on) => {
        if (on) {
          root.dataset[PANEL_DRAG_MARK] = "";
          swallowNextClick(page);
        } else delete root.dataset[PANEL_DRAG_MARK];
      },
    },
    page,
  );
}

/**
 * Swallows the click a drag's pointer up sends to the card it ended over, so letting go does not
 * press whatever is there; the listener leaves after one click or a beat, whichever is first.
 */
function swallowNextClick(page: Document): void {
  const view = page.defaultView;
  if (view === null) return;
  const stop = new AbortController();
  view.addEventListener("click", (click) => {
    click.stopPropagation();
    click.preventDefault();
    stop.abort();
  }, { capture: true, signal: stop.signal });
  // A pointer up that sends no click (the drag ended off the page) must not leave it waiting.
  view.addEventListener("pointerup", () => view.setTimeout(() => stop.abort(), 0), {
    signal: stop.signal,
    once: true,
  });
}
