/**
 * @module
 * The kit's switch, slider and step dots drawn with the More contrast setting on (#2964), on a
 * card, for the play that reads their computed colors in both themes.
 */
import { type ReactNode, useEffect } from "react";
import { Nui } from "@notorious/ui/kit";
import { applyMoreContrast } from "../../packages/app/src/appearancePreferences.ts";

/**
 * A part with its caption above it, so a picture says which state each part shows.
 */
function Captioned(props: { readonly caption: string; readonly children: ReactNode }): ReactNode {
  return (
    <div className="flex flex-col gap-[var(--space-1)]">
      <span className="text-xs text-[var(--muted-foreground)]">{props.caption}</span>
      {props.children}
    </div>
  );
}

/**
 * An off and an on switch, a slider and step dots, each with its caption, with the page's contrast
 * policy on while the story shows and off again when it goes. The plays that focus a switch or the
 * slider find them by `data-part`.
 */
export function ContrastPartsStory(): ReactNode {
  useEffect(() => {
    applyMoreContrast("on");
    return () => applyMoreContrast("off");
  }, []);
  return (
    <div className="nui-app nui-root" style={{ height: "100vh", padding: "var(--space-6)" }}>
      <div
        className="flex flex-col gap-[var(--space-4)] rounded-lg p-[var(--space-6)] bg-[var(--card)]"
        style={{ width: "var(--menu-width)" }}
      >
        <Captioned caption="Switch, off">
          <Nui.Switch defaultChecked={false}>Off switch</Nui.Switch>
        </Captioned>
        <Captioned caption="Switch, on">
          <Nui.Switch defaultChecked>On switch</Nui.Switch>
        </Captioned>
        <Captioned caption="Slider, at 40">
          <Nui.Slider defaultValue={40} label="Slider" />
        </Captioned>
        <Captioned caption="Step dots, second of four">
          <Nui.StepDots count={4} current={2} />
        </Captioned>
      </div>
    </div>
  );
}

/**
 * The kit's style popover with its two stepped sliders, Thickness and Opacity, drawn with the More
 * contrast setting on (#3291), so the step dots not yet reached can be read and pictured. The
 * page's contrast policy is on while the story shows and off again when it goes.
 */
export function StepDotsPopoverStory(): ReactNode {
  useEffect(() => {
    applyMoreContrast("on");
    return () => applyMoreContrast("off");
  }, []);
  return (
    <div className="nui-app nui-root" style={{ height: "100vh", padding: "var(--space-6)" }}>
      <h1 className="sr-only">Style popover step dots</h1>
      <Nui.StylePopover parts="thickness|opacity" thickness={4} opacity={60} />
    </div>
  );
}
