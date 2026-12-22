/**
 * @module
 * Tooltips for the floating islands' buttons (#1883, parity_11): the zoom card's and who else is
 * here's. Each button names itself (`aria-label`) and its keys (`aria-keyshortcuts`); this shows
 * them in the one tooltip bubble (`TOOLTIP_CSS`, ADR-0430) after the same delay and grace as the
 * rail's (the one tooltip controller), on the side away from the board's edge, never while a menu the island
 * opened is open, and never for a press. The zoom level names the menu it opens.
 *
 * ```mermaid
 * flowchart LR
 *   OVER["pointerover / focusin on an island button"] --> TIMER["TooltipController: delay, grace"]
 *   TIMER --> BUBBLE["Nui.Tooltip: label and key caps, beside the button"]
 *   PRESS["pointerdown, a key, a pan, leave, a menu open"] --> HIDE["hidden"]
 * ```
 */
import { type ReactNode, type RefObject, useEffect, useMemo, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { hearDismissals, TooltipController } from "@notorious/ui";

/**
 * The words `aria-keyshortcuts` uses for a key, and how a key cap writes it.
 */
const KEY_WORDS: Readonly<Record<string, string>> = Object.freeze({
  Control: "Ctrl",
  Meta: "Mod",
  Plus: "+",
  Minus: "-",
});

/**
 * A button's `aria-keyshortcuts` (`Control+Plus`, its first shortcut when it names several) as
 * key caps (`Ctrl +`); undefined for none.
 */
export function ariaKeys(aria: string | null | undefined): string | undefined {
  if (typeof aria !== "string") return undefined;
  const [first = ""] = aria.trim().split(/\s+/);
  if (first === "" || first.length > 40) return undefined;
  return first.split("+").map((key) => (Object.hasOwn(KEY_WORDS, key) ? KEY_WORDS[key] : key)).join(
    " ",
  );
}

/**
 * What a button's tooltip says: its name and its keys; the zoom level (a button that opens a menu
 * and reads a level) says `levelLabel`. Null for an element that is no island button.
 */
export function islandTip(
  button: Pick<Element, "getAttribute" | "hasAttribute">,
  levelLabel: string,
): { readonly label: string; readonly kbd: string | undefined } | null {
  const label = button.getAttribute("aria-label") ?? "";
  const level = button.hasAttribute("data-level");
  if (!level && label.trim() === "") return null;
  return {
    label: level ? levelLabel : label,
    kbd: ariaKeys(button.getAttribute("aria-keyshortcuts")),
  };
}

/**
 * The island button an event reached, or null.
 */
function buttonOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const button = target.closest("button");
  return button instanceof HTMLElement && !button.disabled ? button : null;
}

/**
 * Where a shown tooltip sits: its button and the words it shows.
 */
interface Shown {
  readonly button: HTMLElement;
  readonly label: string;
  readonly kbd: string | undefined;
}

/**
 * Hears the island under `holder`: a button the pointer rests on or the keyboard reaches shows its
 * tooltip through `timer`; a press or leaving hides it.
 */
function useIslandEvents(
  holder: RefObject<HTMLElement | null>,
  timer: TooltipController,
  remember: (button: HTMLElement | null) => void,
): void {
  useEffect(() => {
    const island = holder.current;
    if (island === null) return;
    const over = (event: Event) => {
      const button = buttonOf(event.target);
      if (button === null) return timer.leave();
      remember(button);
      if (event.type === "focusin") timer.focus(button.id || "island");
      else timer.hover(button.id || button.getAttribute("aria-label") || "island");
    };
    const out = () => timer.leave();
    island.addEventListener("pointerover", over);
    island.addEventListener("focusin", over);
    island.addEventListener("pointerleave", out);
    island.addEventListener("focusout", out);
    return () => {
      island.removeEventListener("pointerover", over);
      island.removeEventListener("focusin", over);
      island.removeEventListener("pointerleave", out);
      island.removeEventListener("focusout", out);
      timer.close();
    };
  }, [holder, timer, remember]);
}

/**
 * The tooltip of the island under `holder`: above its buttons for an island at the board's foot,
 * below them for one at its top. `blocked` while a menu the island opened is open.
 */
export function IslandTooltips(
  props: {
    readonly holder: RefObject<HTMLElement | null>;
    readonly side: "top" | "bottom";
    readonly blocked: boolean;
    readonly levelLabel: string;
  },
): ReactNode {
  const [shownId, setShownId] = useState<string | null>(null);
  const [button, setButton] = useState<HTMLElement | null>(null);
  const timer = useMemo(() => new TooltipController(setShownId), []);
  useEffect(() => hearDismissals(timer, document), [timer]);
  useIslandEvents(props.holder, timer, setButton);
  useEffect(() => timer.block(props.blocked), [timer, props.blocked]);
  const holder = props.holder.current;
  const tip = button === null ? null : islandTip(button, props.levelLabel);
  if (shownId === null || button === null || holder === null || tip === null) return null;
  const shown: Shown = { button, ...tip };
  return <IslandBubble shown={shown} holder={holder} side={props.side} />;
}

/**
 * The bubble beside its button, `chrome-gap` from it, centered on it, on `side`.
 */
function IslandBubble(
  props: { readonly shown: Shown; readonly holder: HTMLElement; readonly side: "top" | "bottom" },
): ReactNode {
  const box = props.shown.button.getBoundingClientRect();
  const frame = props.holder.getBoundingClientRect();
  const above = props.side === "top";
  return (
    <div
      data-island-tooltip=""
      role="presentation"
      className="pointer-events-none absolute z-[var(--z-tooltip)]"
      style={{
        left: box.left - frame.left + box.width / 2,
        top: above ? box.top - frame.top : box.bottom - frame.top,
        transform: above
          ? "translate(-50%, calc(-100% - var(--chrome-gap)))"
          : "translate(-50%, var(--chrome-gap))",
      }}
    >
      <Nui.Tooltip
        label={props.shown.label}
        side={props.side}
        {...(props.shown.kbd === undefined ? {} : { kbd: props.shown.kbd })}
      />
    </div>
  );
}
