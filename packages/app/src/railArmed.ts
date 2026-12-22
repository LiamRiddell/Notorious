/**
 * @module
 * The rail's armed tool as one indicator that slides between slots (design specification 4.3.2,
 * fiveStars 02): where the reference whiteboard and the kit swap two fills, the rail draws a single
 * `selection-soft` ground behind the armed button and moves it to the next one over `duration-base`
 * on
 * `ease-standard`, jumping under reduced motion. The kit amendments draw it
 * (`ARMED_INDICATOR_CSS`) as the tools island's own `::before`, so it sits under every glyph;
 * this module measures where it goes, the armed button's box inside its island, and writes it
 * as two custom properties in one rule the rail's style element carries.
 */
import { type RefObject, useLayoutEffect, useState } from "react";

/**
 * The armed button's box inside its island, in pixels, or null when no button is armed.
 */
export interface ArmedBox {
  readonly top: number;
  readonly left: number;
}

/**
 * The armed button's box inside the tools island of `wrapper`, or null.
 */
export function armedBox(wrapper: HTMLElement | null): ArmedBox | null {
  const island = wrapper?.querySelector<HTMLElement>(".nui-tool-rail__tools");
  const button = island?.querySelector<HTMLElement>('button[data-tool][data-state="active"]');
  if (island === null || island === undefined || button === null || button === undefined) {
    return null;
  }
  const outer = island.getBoundingClientRect();
  const inner = button.getBoundingClientRect();
  return {
    top: inner.top - outer.top + island.scrollTop,
    left: inner.left - outer.left + island.scrollLeft,
  };
}

/**
 * The rule that places the indicator at `box`, or no rule when nothing is armed. Only finite
 * numbers reach it, rounded to a hundredth of a pixel.
 */
export function armedRule(box: ArmedBox | null): string {
  if (box === null || !Number.isFinite(box.top) || !Number.isFinite(box.left)) return "";
  const round = (value: number) => Math.round(value * 100) / 100;
  return `[data-tool-rail] { --nui-armed-top: ${round(box.top)}px; ` +
    `--nui-armed-left: ${round(box.left)}px; }`;
}

/**
 * The indicator's rule for the rail in `wrapper`, measured after every draw that changes the
 * armed slot, the slots or the layout.
 */
export function useArmedRule(
  wrapper: RefObject<HTMLElement | null>,
  armed: string | null,
  slots: unknown,
): string {
  const [rule, setRule] = useState("");
  useLayoutEffect(() => {
    const next = armedRule(armedBox(wrapper.current));
    setRule((previous) => previous === next ? previous : next);
  }, [wrapper, armed, slots]);
  return rule;
}
