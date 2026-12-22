/**
 * @module
 * The rail's tooltip beside a slot (#145, fiveStars 02): the kit's Tooltip on the slot's end
 * side, `chrome-gap` 8 from the rail, its arrow toward the button, with the slot's name and key.
 * Its look is the one tooltip bubble every tooltip has (`TOOLTIP_CSS`, ADR-0430); when it shows
 * is railTooltip.ts.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import type { SlotFace } from "./toolSlots.ts";

/**
 * The tooltip beside a slot: its name and its key, centered on `top`, the slot button's middle.
 */
export function RailTooltip(props: { readonly face: SlotFace; readonly top: number }): ReactNode {
  return (
    <div
      data-rail-tooltip=""
      className="pointer-events-none absolute z-[var(--z-panel)]"
      style={{
        insetInlineStart: "calc(100% + var(--chrome-gap))",
        top: props.top,
        transform: "translateY(-50%)",
      }}
    >
      <Nui.Tooltip
        label={props.face.label}
        side="right"
        {...(props.face.key === undefined ? {} : { kbd: props.face.key })}
      />
    </div>
  );
}
