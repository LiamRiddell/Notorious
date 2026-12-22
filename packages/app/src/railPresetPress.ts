/**
 * @module
 * A press on a row of the tool rail's Pen flyout, in the presets or in their editor (#1100): the
 * rail (toolRail.tsx) reads the press and this decides what it does with the rail's own props.
 */
import { presetToolOf } from "./blocks/shared/penPresets.ts";
import { type LastPress, pressPreset } from "./railPresets.ts";
import type { ToolRailProps } from "./toolRail.tsx";
import type { RailSlot } from "./toolSlots.ts";

/**
 * The rail's props a press on a preset row reads.
 */
export type PresetPressProps = Pick<
  ToolRailProps,
  "penPresets" | "penCommand" | "flyout" | "active" | "choose" | "run" | "openFlyout" | "chosen"
>;

/**
 * Handles a press on a row of the Pen flyout's presets or of their editor (#1100). True when the
 * row was theirs. A preset chosen picks its tool, so the next line takes it.
 */
export function pressedPreset(
  props: PresetPressProps,
  open: RailSlot,
  last: LastPress,
  id: string,
): boolean {
  const { penPresets, penCommand, flyout, active, choose, run, openFlyout } = props;
  if (open.presets !== true || penPresets === undefined || penCommand === undefined) return false;
  const kept = Object.hasOwn(props.chosen, open.id) ? props.chosen[open.id] : undefined;
  return pressPreset(id, {
    presets: penPresets,
    tool: presetToolOf(kept),
    editing: flyout?.edit ?? null,
    command: penCommand,
    pickTool: (tool) => {
      choose(open.id, tool);
      const call = open.pick === undefined ? open.press(active) : open.pick(tool);
      if (call !== null) run(call);
      // Picking the tool closes the flyout; a preset chosen leaves it open for a second press.
      openFlyout({ slot: open.id, focus: flyout?.focus === true });
    },
    edit: (slot) =>
      openFlyout({
        slot: open.id,
        focus: flyout?.focus === true,
        ...(slot === null ? {} : { edit: slot }),
      }),
    last,
    now: Date.now(),
  });
}
