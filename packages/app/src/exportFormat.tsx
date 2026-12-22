/**
 * @module
 * The Export dialog's Format control (#1735, design specification 4.20.2): the formats as segments
 * while their names, in the language shown, fit the dialog's width and as a list when they do not,
 * the picture's file type or the diagrams' drawing or source under it, and a line saying what the
 * format writes. A name is never cut short.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./language.ts";
import { OpenSelect } from "./openSelect.tsx";
import {
  type DiagramType,
  EXPORT_KINDS,
  type ExportKind,
  type PictureType,
} from "./exportOptions.ts";

/**
 * The choices the Format control changes.
 */
export interface FormatChoices {
  readonly kind: ExportKind;
  readonly picture: PictureType;
  readonly diagram: DiagramType;
}

/**
 * What a letter of a segment's label takes at the control's small size, in pixels, as drawn by
 * the kit's `text-label`; an estimate that errs on the long side, so a name is never cut.
 */
export const SEGMENT_LETTER_PX = 8;

/**
 * What a segment takes besides its label (its padding on both sides), in pixels.
 */
export const SEGMENT_PADDING_PX = 24;

/**
 * The room the dialog's `dialog-width-md` gives one row of segments, in pixels, with a little to
 * spare.
 */
export const SEGMENTS_ROOM_PX = 400;

/**
 * Whether the formats fit as segments with their names whole: by the length of their labels in
 * the language shown, not by how many there are, so a language with longer names gets the list
 * sooner. Past it the formats are a list to choose from, since a segment cut to "Markdo..." is
 * not a name.
 */
export function formatsFit(labels: readonly string[]): boolean {
  const width = labels.reduce(
    (sum, label) => sum + [...label].length * SEGMENT_LETTER_PX + SEGMENT_PADDING_PX,
    0,
  );
  return width <= SEGMENTS_ROOM_PX;
}

/**
 * The formats to choose from: segments while their names fit, else a list.
 */
function FormatChoice(
  props: {
    readonly kinds: readonly ExportKind[];
    readonly kind: ExportKind;
    readonly change: (next: Partial<FormatChoices>) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const listed = EXPORT_KINDS.filter((entry) => props.kinds.includes(entry.kind));
  const choose = (value: string) =>
    props.change({ kind: EXPORT_KINDS.find((entry) => entry.kind === value)?.kind ?? "canvas" });
  const chosen = listed.find((entry) => entry.kind === props.kind);
  if (!formatsFit(listed.map((entry) => translate(entry.label)))) {
    return (
      <OpenSelect
        label={translate("exportDialog.format")}
        value={chosen === undefined ? undefined : translate(chosen.label)}
        options={listed.map((entry) => ({ value: entry.kind, label: translate(entry.label) }))}
        onValueChange={choose}
      />
    );
  }
  return (
    <Nui.SegmentedControl
      size="sm"
      label={translate("exportDialog.format")}
      items={listed.map((entry) => ({ label: translate(entry.label), value: entry.kind }))}
      value={props.kind}
      onValueChange={choose}
    />
  );
}

/**
 * The Format control with the file type under it, and a line saying what the format writes.
 */
export function FormatFields(
  props: {
    readonly kinds: readonly ExportKind[];
    readonly kind: ExportKind;
    readonly choices: { readonly picture: PictureType; readonly diagram: DiagramType };
    readonly change: (next: Partial<FormatChoices>) => void;
    /**
     * The status and the size line, when the format has no Area field to hold them.
     */
    readonly children?: ReactNode;
  },
): ReactNode {
  const translate = useTranslate();
  const { kind, choices, change } = props;
  const words = EXPORT_KINDS.find((entry) => entry.kind === kind);
  return (
    <Nui.Field label={translate("exportDialog.format")}>
      <FormatChoice kinds={props.kinds} kind={kind} change={change} />
      {kind !== "picture" ? null : (
        <Nui.SegmentedControl
          size="sm"
          label={translate("exportDialog.type")}
          items={[
            { label: translate("exportDialog.type.png"), value: "png" },
            { label: translate("exportDialog.type.jpg"), value: "jpg" },
            { label: translate("exportDialog.type.svg"), value: "svg" },
          ]}
          value={choices.picture}
          onValueChange={(value) =>
            change({ picture: value === "jpg" || value === "svg" ? value : "png" })}
        />
      )}
      {kind !== "diagrams" ? null : (
        <Nui.SegmentedControl
          size="sm"
          label={translate("exportDialog.type")}
          items={[
            { label: translate("exportDialog.type.diagramSvg"), value: "svg" },
            { label: translate("exportDialog.type.diagramMmd"), value: "mmd" },
          ]}
          value={choices.diagram}
          onValueChange={(value) => change({ diagram: value === "mmd" ? "mmd" : "svg" })}
        />
      )}
      {words === undefined || kind === "picture"
        ? null
        : <p className="text-caption text-muted-foreground">{translate(words.description)}</p>}
      {props.children}
    </Nui.Field>
  );
}
