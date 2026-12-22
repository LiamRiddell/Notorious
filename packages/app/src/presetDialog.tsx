/**
 * @module
 * Save style as preset's name field (#223, ADR-0233): a small dialog over the board, open while the
 * board store holds `presetNaming`, the style it will keep. Save checks the name as the vault does
 * (1 to 64 characters, no hidden ones, no spaces at its ends, not one another preset reads as),
 * then saves; a refusal stays in the dialog under the field. Cancel and Escape close it.
 */
import { STYLE_PRESET_NAME, stylePresetNamed } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import { rowButtons } from "./buttonRow.tsx";
import { is } from "@notorious/validation";
import { type ReactNode, useState } from "react";
import { inSlice } from "./inSlice.tsx";
import { useTranslate } from "./language.ts";
import type { KeptStyle } from "./styleClipboard.ts";
import type { PresetPort } from "./stylePresets.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * What the field says under a name the vault would refuse.
 */
export const NOT_A_PRESET_NAME = "Use 1 to 64 letters, with no spaces at the start or end";

/**
 * The name Save style as preset offers first: "Style 1", or the first number no preset has.
 */
export function suggestedPresetName(presets: readonly { readonly name: string }[]): string {
  const names = presets.map((preset) => ({ id: "", name: preset.name }));
  for (let number = 1;; number++) {
    const name = `Style ${number}`;
    if (stylePresetNamed(names, name) === undefined) return name;
  }
}

/**
 * Why `name` cannot be saved among `presets`, or null when it can.
 */
export function presetNameProblem(
  name: string,
  presets: readonly { readonly id: string; readonly name: string }[],
): string | null {
  if (!is(STYLE_PRESET_NAME, name)) return NOT_A_PRESET_NAME;
  const same = stylePresetNamed(presets, name);
  return same === undefined ? null : `A preset named ${same.name} exists`;
}

/**
 * The name dialog, while Save style as preset is open.
 */
export function PresetDialog(props: { readonly port: PresetPort | undefined }): ReactNode {
  const naming = useBoardStore((state) => state.presetNaming);
  if (naming === null || props.port === undefined) return null;
  return <OpenPresetDialog kept={naming} port={props.port} />;
}

/**
 * The open dialog for the style `kept`, drawn once its words have arrived.
 */
const OpenPresetDialog = inSlice("templates", NamePreset);

/**
 * The open dialog for the style `kept`, once its messages are in.
 */
function NamePreset(
  props: { readonly kept: KeptStyle; readonly port: PresetPort },
): ReactNode {
  const translate = useTranslate();
  const [name, setName] = useState(() => suggestedPresetName(props.port.presets()));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const close = () => useBoardStore.getState().setPresetNaming(null);
  const save = () => {
    const found = presetNameProblem(name, props.port.presets());
    setProblem(found);
    if (found !== null || saving) return;
    setSaving(true);
    void props.port.save(name, props.kept).then((refused) => {
      setSaving(false);
      if (refused !== null) return setProblem(refused);
      close();
      useBoardStore.getState().notify(translate("presetDialog.saved", { name }));
    });
  };
  const cancel = translate("presetDialog.cancel");
  return (
    <Nui.Dialog
      title={translate("presetDialog.title")}
      description={translate("presetDialog.description")}
      icon="palette"
      size="sm"
      actions={rowButtons([translate("presetDialog.save"), cancel], {
        submit: true,
        onAction: (value) => {
          if (value === cancel) close();
        },
      })}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      onClose={close}
    >
      <Nui.Field
        label={translate("presetDialog.name")}
        htmlFor="preset-name"
        required
        {...(problem === null ? {} : { error: problem })}
      >
        <Nui.Input
          id="preset-name"
          value={name}
          maxLength={64}
          autoFocus
          onChange={(event) => {
            setName(event.target.value);
            setProblem(null);
          }}
        />
      </Nui.Field>
    </Nui.Dialog>
  );
}
