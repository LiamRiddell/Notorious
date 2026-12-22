/**
 * @module
 * The kit parts that mark a disabled state with the subtle text, drawn with the More contrast
 * setting on (#3071), each beside its enabled twin, for the play that reads their computed opacity
 * in both themes: a checkbox and a radio choice's label, a slider's captions, and a tool flyout's
 * tile and row and a context toolbar's step.
 */
import { type ReactNode, useEffect } from "react";
import { Nui } from "@notorious/ui/kit";
import { applyMoreContrast } from "../../packages/app/src/appearancePreferences.ts";

/**
 * A flyout of one enabled and one disabled tile and one enabled and one disabled row, drawn in
 * place.
 */
const FLYOUT_SECTIONS = [
  {
    kind: "tiles" as const,
    items: [{ id: "tile-on", label: "Tile on", icon: "square" }, {
      id: "tile-off",
      label: "Tile off",
      icon: "square",
      disabled: true,
    }],
  },
  {
    kind: "list" as const,
    items: [{ id: "row-on", label: "Row on", icon: "circle" }, {
      id: "row-off",
      label: "Row off",
      icon: "circle",
      disabled: true,
    }],
  },
];

/**
 * A font size cell whose steppers are on, and one whose steppers are disabled.
 */
const TOOLBAR_SECTIONS = [
  [{ id: "size-on", kind: "fontSize" as const, value: 14 }],
  [{ id: "size-off", kind: "fontSize" as const, value: 14, disabled: true }],
];

/**
 * Each part enabled and disabled on a card, with the page's contrast policy on while the story
 * shows and off again when it goes.
 */
export function DisabledPartsStory(): ReactNode {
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
        <Nui.Checkbox defaultChecked label="Checkbox enabled" />
        <Nui.Checkbox defaultChecked disabled label="Checkbox disabled" />
        <Nui.RadioGroup
          label="Choices"
          defaultValue="on"
          items={[{ label: "Radio enabled", value: "on" }, {
            label: "Radio disabled",
            value: "off",
            disabled: true,
          }]}
        />
        <Nui.SliderField label="Slider enabled" defaultValue={40} minLabel="Less" maxLabel="More" />
        <Nui.SliderField
          label="Slider disabled"
          defaultValue={40}
          minLabel="Less"
          maxLabel="More"
          disabled
        />
        <Nui.ToolFlyout sections={FLYOUT_SECTIONS} label="Disabled tiles" autoFocus={false} />
        <Nui.ContextToolbar sections={TOOLBAR_SECTIONS} label="Disabled steps" />
      </div>
    </div>
  );
}
