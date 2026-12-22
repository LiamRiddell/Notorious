/**
 * @module
 * The scroll wheel's choice as Settings draws it (#2664), on its own: the control, the demo and the
 * sentence in a column the width of Settings' content, with the choices the person made kept in a
 * list the plays read. The words are the ones Settings says.
 */
import { type ReactNode, useState } from "react";
import { WheelChoiceSettings, type WheelWords } from "../../packages/app/src/wheelChoicePicker.tsx";
import type { WheelPreference } from "../../packages/app/src/wheelPreference.ts";

/**
 * Every choice made in the story so far, newest last; emptied each time the story mounts.
 */
export const PICKER_CHOICES: WheelPreference[] = [];

/**
 * The words of the control, as Settings says them.
 */
export const PICKER_WORDS: WheelWords = {
  group: "Scroll wheel",
  pans: {
    label: "Pans the board",
    sentence:
      "The wheel scrolls the board, as a touchpad's two fingers do. Ctrl and the wheel zooms.",
  },
  zooms: {
    label: "Zooms the board",
    sentence:
      "A mouse wheel zooms at the pointer, and Shift with the wheel pans sideways. A touchpad still pans.",
  },
};

/**
 * The control starting on `initial`, on the ground Settings draws on.
 */
export function WheelPickerStory(
  props: { readonly initial: WheelPreference },
): ReactNode {
  useState(() => PICKER_CHOICES.splice(0));
  return (
    <div
      className="p-[var(--space-8)]"
      style={{ background: "var(--background)" }}
    >
      <WheelChoiceSettings
        words={PICKER_WORDS}
        value={props.initial}
        onChange={(side) => PICKER_CHOICES.push(side)}
      />
    </div>
  );
}
