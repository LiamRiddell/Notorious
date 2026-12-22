/**
 * @module
 * A project's icon and its color (S-PROJECT-NEW, "Change icon"): a button showing the icon
 * chosen, which opens the kit's IconPicker in a popover under it, with the color row. The
 * vault keeps the choice on the project (`vault.entry.look`); the folder in no color is the
 * default, kept as nothing.
 */
import { type ReactNode, useState } from "react";
import { Nui, type NuiTone } from "@notorious/ui/kit";
import { inSlice } from "./inSlice.tsx";
import { useTranslate } from "./language.ts";

/**
 * An entry's icon and color, null for the default.
 */
export interface EntryLook {
  readonly icon: string | null;
  readonly tone: string | null;
}

/**
 * The default look: the folder, in the color the app picks from the entry's id.
 */
export const DEFAULT_LOOK: EntryLook = Object.freeze({ icon: null, tone: null });

/**
 * The icon a project is drawn with.
 */
export const DEFAULT_ICON = "folder";

/**
 * The kit's tones, which a stored tone must be one of to be drawn.
 */
const TONES: readonly NuiTone[] = [
  "signal",
  "amber",
  "green",
  "blue",
  "violet",
  "pink",
  "red",
  "neutral",
];

/**
 * A stored tone as the kit draws it, or undefined for one it does not have.
 */
export function knownTone(tone: string | null | undefined): NuiTone | undefined {
  return TONES.find((known) => known === tone);
}

/**
 * The look as kept: the folder is the default icon and "No color" the default tone.
 */
export function keptLook(icon: string, tone: string): EntryLook {
  return {
    icon: icon === DEFAULT_ICON || icon === "" ? null : icon,
    tone: knownTone(tone) === undefined ? null : tone,
  };
}

/**
 * The icon button and its picker.
 */
export const IconChoice: (props: IconChoiceProps) => ReactNode = inSlice("fields", IconButton);

/**
 * What the icon choice is given.
 */
export interface IconChoiceProps {
  readonly look: EntryLook;
  readonly onChange: (look: EntryLook) => void;
  /**
   * An id for the button the popover hangs from, unique on the screen.
   */
  readonly anchor: string;
}

/**
 * The button and its picker, once their words have arrived.
 */
function IconButton(props: IconChoiceProps): ReactNode {
  const translate = useTranslate();
  const [open, setOpen] = useState(false);
  const icon = props.look.icon ?? DEFAULT_ICON;
  const tone = knownTone(props.look.tone);
  return (
    <div>
      <Nui.Button
        id={props.anchor}
        variant="outline"
        icon={icon}
        popup="dialog"
        open={open}
        onClick={() => setOpen(!open)}
      >
        {translate("fields.icon.change")}
      </Nui.Button>
      <Nui.Popover
        open={open}
        label={translate("fields.icon.change")}
        anchor={props.anchor}
        placement="bottom-start"
        onClose={() => setOpen(false)}
      >
        <Nui.IconPicker
          value={icon}
          tone={tone ?? "none"}
          columns={10}
          onValueChange={(next) => props.onChange(keptLook(next, tone ?? "none"))}
          onToneChange={(next) => props.onChange(keptLook(icon, next))}
        />
      </Nui.Popover>
    </div>
  );
}
