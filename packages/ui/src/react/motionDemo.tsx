/**
 * @module
 * The motion demo and the swap stack of a choice (see `kitMotionDemo.ts` for the look and the
 * motion). `MotionDemo` draws what a setting does on a few blocks; `SwapStack` holds the layers of a
 * choice, their words and demos, one over the other, so the box never changes size when the choice
 * does, and shows the chosen layer. Neither takes the pointer or the keyboard: the control that
 * makes the choice is the segmented control beside them.
 */
import { Children, type ReactNode } from "react";
import { Nui } from "../../kit.ts";
import { MOTION_DEMO_TONES } from "../kitMotionDemo.ts";

/**
 * What a demo shows: the blocks sliding up and down (`pan`) or growing and shrinking (`zoom`).
 */
export type MotionDemoKind = "pan" | "zoom";

/**
 * The kit icon on the demo's chip for each kind: the wheel's turn, and what it does.
 */
const CHIP_ICON: Readonly<Record<MotionDemoKind, string>> = Object.freeze({
  pan: "arrow-up-down",
  zoom: "zoom-in",
});

/**
 * A demo of `kind`, looping while `playing` and drawn still when it is not, or under reduced
 * motion. It is hidden from assistive technology: the words beside it say the same.
 */
export function MotionDemo(
  props: { readonly kind: MotionDemoKind; readonly playing?: boolean },
): ReactNode {
  return (
    <div
      aria-hidden="true"
      className="nui-motion-demo"
      data-motion={props.kind}
      {...(props.playing === false ? {} : { "data-playing": "" })}
    >
      <div className="nui-motion-demo__board">
        {MOTION_DEMO_TONES.map((tone, place) => (
          // The blocks are the same nine in the same order for ever, so their place is their key.
          <span key={place} className="nui-motion-demo__block" data-tone={tone} />
        ))}
      </div>
      <span className="nui-motion-demo__pointer">
        <Nui.Icon name="mouse-pointer-2" size="sm" />
      </span>
      <span className="nui-motion-demo__chip">
        <Nui.Icon name={CHIP_ICON[props.kind]} size="sm" />
      </span>
    </div>
  );
}

/**
 * The layers of a choice with `active` of them shown: layers share one box, the chosen one slides in
 * from its side (the first from the start, the second from the end) and the others are hidden from
 * sight and from assistive technology, and take no press. `active` out of range shows the first.
 * Each layer takes the `id` the host gives it, so a control can name the chosen one.
 */
export function SwapStack(
  props: {
    readonly active: number;
    readonly ids?: readonly string[];
    readonly children: ReactNode;
  },
): ReactNode {
  const layers = Children.toArray(props.children);
  const shown = Number.isInteger(props.active) && props.active >= 0 && props.active < layers.length
    ? props.active
    : 0;
  return (
    <div className="nui-swap-stack">
      {layers.map((layer, place) => {
        const id = props.ids?.[place];
        return (
          <div
            // A layer's place is its identity: the choices never reorder.
            key={place}
            {...(id === undefined ? {} : { id })}
            className="nui-swap-stack__layer"
            data-active={place === shown ? "true" : "false"}
            data-side={place === 0 ? "start" : "end"}
            aria-hidden={place === shown ? undefined : true}
            inert={place !== shown}
          >
            {layer}
          </div>
        );
      })}
    </div>
  );
}
