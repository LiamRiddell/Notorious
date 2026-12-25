/**
 * @module
 * The one tooltip for every chrome control that names itself with `data-tip` (#1698, design
 * specification 4.6): the context toolbar's cells, the style popover's swatches and lines, the
 * people bar, the board's name and the edge chips. A control never sets a native `title`, which is
 * a second tooltip with a delay and a look of its own; a test refuses one. The words come from the
 * control (`data-tip`, then `data-tip-note` after a comma for why it is dimmed or what it lacks),
 * its keys from `aria-keyshortcuts`. The tooltip shows after the same delay and grace as the
 * rail's, hides on leave, press, a key, a pan and Escape, never shows for a control whose popup is
 * open, and sits beside the control on the side away from a bar's block (`data-side`).
 *
 * ```mermaid
 * flowchart LR
 *   OVER["pointerover / focusin on a [data-tip] control"] --> TIMER["TooltipController: delay, grace"]
 *   TIMER --> BUBBLE["Nui.Tooltip: words and key caps, beside the control"]
 *   DONE["leave, press, a key, a pan, Escape, its popup open"] --> HIDE["hidden"]
 * ```
 */
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { hearDismissals, TooltipController } from "@notorious/ui";
import { ariaKeys } from "./islandTooltips.tsx";

/**
 * What a control's tooltip says.
 */
export interface DocumentTip {
  readonly label: string;
  readonly kbd: string | undefined;
}

/**
 * The longest tip said whole, the length the kit cuts its own full-text titles at, so a long name
 * cut on its row can be read here (#4328); a longer one is a mistake, not a name.
 */
const LONGEST_TIP = 1_000;

/**
 * The buttons the kit draws itself, which take no `data-tip` from the app: the title bar's mark and
 * the rail's More tools, and the dismiss button of a banner. They say their `aria-label` and
 * their keys.
 */
const KIT_TIPPED = "#titlebar-menu, #board-rail-more, .nui-banner__dismiss";

/**
 * Whether a control's own visible text already names it, so it needs no tooltip (design
 * philosophy, "A control that shows its name needs no tooltip"): a text button reads its words.
 * An icon-only or glyph-only control does not, and a control whose visible text is not its
 * accessible name (the "+2" that opens a list of everyone) does not either.
 */
export function namedByItsText(
  control: Pick<Element, "getAttribute" | "textContent">,
): boolean {
  const words = (control.textContent ?? "").trim().toLowerCase();
  if (words === "") return false;
  const label = (control.getAttribute("aria-label") ?? "").trim().toLowerCase();
  return label === "" || label.includes(words) || words.includes(label);
}

/**
 * The control an event reached that names itself with `data-tip` (or is one of the kit's own
 * buttons, `KIT_TIPPED`), or null. The words are text, never markup, and a control with no words
 * says nothing.
 */
export function tipTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const control = target.closest(`[data-tip], ${KIT_TIPPED}`);
  if (!(control instanceof HTMLElement)) return null;
  return documentTip(control) === null ? null : control;
}

/**
 * What `control` says: its `data-tip`, a comma and its `data-tip-note`, and its keys; null when it
 * has no words.
 */
export function documentTip(
  control: Pick<Element, "getAttribute">,
): DocumentTip | null {
  const name = (control.getAttribute("data-tip") ?? control.getAttribute("aria-label") ?? "")
    .trim();
  if (name === "" || name.length > LONGEST_TIP) return null;
  const note = (control.getAttribute("data-tip-note") ?? "").trim();
  return {
    label: note === "" || note.length > LONGEST_TIP ? name : `${name}, ${note}`,
    kbd: ariaKeys(control.getAttribute("aria-keyshortcuts")),
  };
}

/**
 * Which side of `control` its tooltip sits: away from the block a bar is placed round (`data-side`
 * of `above` puts the tooltip above the bar, `below` puts it under), otherwise under the control,
 * or above it when the control is in the lower half of the window.
 */
export function tipSide(
  control: Pick<Element, "closest">,
  box: { readonly top: number; readonly bottom: number },
  windowHeight: number,
): "top" | "bottom" {
  const bar = control.closest("[data-side]");
  const side = bar?.getAttribute("data-side");
  if (side === "above") return "top";
  if (side === "below") return "bottom";
  return (box.top + box.bottom) / 2 > windowHeight / 2 ? "top" : "bottom";
}

/**
 * Where the tooltip of a control that names a place rather than itself (the canvas over a cut
 * name, `data-tip-x` and `data-tip-y` of the pointer) is anchored: a pointer's height under the
 * point. Null for a control that is its own place.
 */
export function tipPoint(
  control: Pick<Element, "getAttribute">,
):
  | { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number }
  | null {
  const left = Number(control.getAttribute("data-tip-x"));
  const top = Number(control.getAttribute("data-tip-y"));
  if (control.getAttribute("data-tip-x") === null || !Number.isFinite(left)) return null;
  if (control.getAttribute("data-tip-y") === null || !Number.isFinite(top)) return null;
  return { left, right: left, top, bottom: top + POINTER_HEIGHT };
}

/**
 * How far a tooltip centered on its control slides sideways to stay in the window: the distance
 * that brings its start edge to `margin` from the window's start, or its end edge to `margin` from
 * the window's end, whichever it overruns; 0 when it fits, and when it is wider than the room it
 * keeps its start. A control at the edge (the title bar's mark) would otherwise lose half its words.
 */
export function tipShift(
  bubble: { readonly left: number; readonly right: number },
  windowWidth: number,
  margin: number,
): number {
  if (![bubble.left, bubble.right, windowWidth, margin].every(Number.isFinite)) return 0;
  if (bubble.left < margin) return margin - bubble.left;
  const over = bubble.right - (windowWidth - margin);
  return over > 0 ? -Math.min(over, bubble.left - margin) : 0;
}

/**
 * How near the window's edge a tooltip may come: `chrome-inset`, or `space-2` when the page does
 * not carry that token, or none when it carries neither, so the clamp never turns off for a missing
 * value without a margin to fall back to.
 */
export function edgeMargin(style: Pick<CSSStyleDeclaration, "getPropertyValue">): number {
  for (const token of ["--chrome-inset", "--space-2"]) {
    const pixels = Number.parseFloat(style.getPropertyValue(token));
    if (Number.isFinite(pixels)) return pixels;
  }
  return 0;
}

/**
 * Slides the bubble inside `holder` by `tipShift`, and slides its arrow back by the same distance,
 * so the arrow still points at the control's middle.
 */
function keepInWindow(holder: HTMLElement): void {
  holder.style.translate = "";
  const margin = edgeMargin(getComputedStyle(holder));
  const shift = tipShift(holder.getBoundingClientRect(), globalThis.innerWidth, margin);
  holder.style.translate = shift === 0 ? "" : `${shift}px`;
  const arrow = holder.querySelector<HTMLElement>(".nui-tooltip__arrow");
  if (arrow !== null) arrow.style.translate = shift === 0 ? "" : `${-shift}px`;
}

/**
 * How far a tooltip stands off a control that wears the keyboard's ring: the ring's gap and width,
 * which would otherwise run into the tooltip's arrow; none for a control the pointer is on.
 */
export function ringClearance(control: { matches(selector: string): boolean }): string {
  return control.matches(":focus-visible")
    ? "(var(--focus-ring-gap) + var(--focus-ring-width))"
    : "0px";
}

/**
 * The height of the pointer's arrow, which the tooltip clears.
 */
const POINTER_HEIGHT = 20;

/**
 * Whether the control's own popup is open: its tooltip stays quiet while one is.
 */
function popupOpen(control: HTMLElement): boolean {
  return control.getAttribute("aria-expanded") === "true";
}

/**
 * Hears the document: a `data-tip` control the pointer rests on or the keyboard reaches shows its
 * tooltip through `timer`; leaving it hides it. Answers the function that stops listening.
 */
function hearControls(
  timer: TooltipController,
  remember: (control: HTMLElement | null) => void,
): () => void {
  const identities = new WeakMap<HTMLElement, string>();
  let made = 0;
  const identity = (control: HTMLElement): string => {
    const known = identities.get(control);
    if (known !== undefined) return known;
    const fresh = `tip-${made++}`;
    identities.set(control, fresh);
    return fresh;
  };
  // The canvas names a place that changes with the pointer: its tip is heard as the pointer moves.
  let placed: string | null = null;
  const move = (event: Event) => {
    const control = tipTarget(event.target);
    if (control === null || tipPoint(control) === null) {
      if (placed === null) return;
      placed = null;
      remember(null);
      return timer.leave();
    }
    const words = control.getAttribute("data-tip") ?? "";
    if (words === placed) return;
    placed = words;
    remember(control);
    timer.hover(`place-${words}`);
  };
  const over = (event: Event) => {
    const control = tipTarget(event.target);
    if (control !== null && tipPoint(control) !== null) return;
    if (control === null || popupOpen(control)) {
      remember(null);
      return timer.leave();
    }
    remember(control);
    if (event.type === "focusin") timer.focus(identity(control));
    else timer.hover(identity(control));
  };
  const out = (event: Event) => {
    const next = "relatedTarget" in event && event.relatedTarget instanceof Element
      ? tipTarget(event.relatedTarget)
      : null;
    if (next === null) timer.leave();
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerover", over);
  document.addEventListener("focusin", over);
  document.addEventListener("pointerout", out);
  document.addEventListener("focusout", out);
  return () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerover", over);
    document.removeEventListener("focusin", over);
    document.removeEventListener("pointerout", out);
    document.removeEventListener("focusout", out);
    timer.close();
  };
}

/**
 * The page's tooltip for `data-tip` controls, drawn fixed beside the control it names.
 */
export function DocumentTooltips(): ReactNode {
  const [shownId, setShownId] = useState<string | null>(null);
  const [control, setControl] = useState<HTMLElement | null>(null);
  const timer = useMemo(() => new TooltipController(setShownId), []);
  const holder = useRef<HTMLDivElement>(null);
  // Once the bubble is drawn, it is slid in from a window edge it would run past.
  useLayoutEffect(() => {
    if (holder.current !== null) keepInWindow(holder.current);
  }, [shownId, control]);
  // A window that is resized, snapped or moved to another screen takes the tooltip away.
  useEffect(() => {
    const leave = () => timer.leave();
    globalThis.addEventListener("resize", leave);
    return () => globalThis.removeEventListener("resize", leave);
  }, [timer]);
  useEffect(() => hearDismissals(timer, document), [timer]);
  useEffect(() => hearControls(timer, setControl), [timer]);
  if (shownId === null || control === null || !control.isConnected) return null;
  const tip = documentTip(control);
  if (tip === null) return null;
  const box = tipPoint(control) ?? control.getBoundingClientRect();
  const side = tipSide(control, box, globalThis.innerHeight);
  const above = side === "top";
  return (
    <div
      ref={holder}
      data-document-tooltip=""
      role="presentation"
      className="pointer-events-none fixed z-[var(--z-tooltip)]"
      style={{
        left: (box.left + box.right) / 2,
        top: above ? box.top : box.bottom,
        // A control the keyboard is on wears its focus ring, which the tooltip clears by its reach.
        transform: above
          ? `translate(-50%, calc(-100% - var(--chrome-gap) - ${ringClearance(control)}))`
          : `translate(-50%, calc(var(--chrome-gap) + ${ringClearance(control)}))`,
      }}
    >
      <Nui.Tooltip
        label={tip.label}
        side={side}
        {...(tip.kbd === undefined ? {} : { kbd: tip.kbd })}
      />
    </div>
  );
}
