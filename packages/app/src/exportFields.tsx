/**
 * @module
 * The Export dialog's Area, Scale and Background fields (#1735, design specification 4.20.2):
 * which part of the board is painted (the whole board, the selection, a frame from a list, or an
 * area drawn on the board), how big (1x to 4x, or a width in pixels), the theme, and what is
 * behind the blocks. Each is a kit control; one that cannot apply says why next to it.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { formatsFor, useTranslate } from "./language.ts";
import { OpenSelect } from "./openSelect.tsx";
import {
  type AreaRect,
  type ExportArea,
  type ExportKind,
  MAX_PICTURE_PIXELS,
  ofSelectionOnly,
  readWidth,
  SCALE_CHOICES,
  type ScaleChoice,
  takesBackground,
  takesScale,
  takesWidth,
  transparencyRefusal,
} from "./exportOptions.ts";

/**
 * The choices the fields read and change: a subset of the dialog's own.
 */
export interface FieldChoices {
  readonly picture: "png" | "jpg" | "svg";
  readonly area: ExportArea;
  readonly frame: string | null;
  readonly drawn: AreaRect | null;
  readonly scale: ScaleChoice;
  readonly widthText: string;
  readonly theme: "screen" | "light" | "dark";
  readonly background: "board" | "transparent";
}

/**
 * A frame as the list names it: its own name, "Frame" and its place in the order when it has
 * none, and the place added when two share a name, so no two rows read alike; a frame inside
 * another is set in by its depth.
 */
export function frameLabels(
  frames: readonly { readonly name: string; readonly depth?: number }[],
  unnamed: string,
): string[] {
  const names = frames.map((frame, at) => frame.name === "" ? `${unnamed} ${at + 1}` : frame.name);
  return names.map((name, at) => {
    const twin = names.some((other, place) => place !== at && other === name);
    const indent = "\u2003".repeat(frames[at]?.depth ?? 0);
    return `${indent}${twin ? `${name} (${at + 1})` : name}`;
  });
}

/**
 * How many parts of the board the Area control offers: the whole board always, the selection with
 * one, a frame where the board has frames and the area drawn once there is one; the diagrams are of
 * the board or the selection alone.
 */
export function areaChoices(
  kind: ExportKind,
  have: { readonly selected: number; readonly frames: number; readonly drawn: boolean },
): number {
  const painted = !ofSelectionOnly(kind);
  return 1 + (have.selected > 0 ? 1 : 0) + (painted && have.frames > 0 ? 1 : 0) +
    (painted && have.drawn ? 1 : 0);
}

/**
 * Whether the Area control is drawn: with nothing to choose between, the whole board is not a
 * question, unless an area can be drawn on the board.
 */
export function showsArea(
  kind: ExportKind,
  have: { readonly selected: number; readonly frames: number; readonly drawn: boolean },
  drawable: boolean,
): boolean {
  return areaChoices(kind, have) > 1 || (!ofSelectionOnly(kind) && drawable);
}

/**
 * The part of the board a picture, a PDF or the diagrams show, as a segmented control; under it
 * the frame's list, or the area drawn. Drawing an area is a button of its own, never a segment,
 * so arrowing through the control never steps the dialog aside.
 */
export function AreaFields(
  props: {
    readonly kind: ExportKind;
    readonly choices: FieldChoices;
    readonly selected: number;
    readonly frames: readonly {
      readonly id: string;
      readonly name: string;
      readonly depth?: number;
    }[];
    readonly drawable: boolean;
    readonly onDraw: () => Promise<void>;
    readonly change: (next: Partial<FieldChoices>) => void;
    /**
     * The status and the size line, the Area's own caption: the last thing in its field, held to
     * the control by the field's own gap.
     */
    readonly notice?: ReactNode;
  },
): ReactNode {
  const translate = useTranslate();
  const { choices, change } = props;
  // The diagrams, Markdown and CSV are of the board or the selection; a picture or a PDF may take a
  // frame or a drawn area too.
  const painted = !ofSelectionOnly(props.kind);
  const items = [
    { label: translate("exportDialog.area.board"), value: "board" },
    ...(props.selected > 0
      ? [{ label: translate("exportDialog.area.selection"), value: "selection" }]
      : []),
    ...(painted && props.frames.length > 0
      ? [{ label: translate("exportDialog.area.frame"), value: "oneFrame" }]
      : []),
    ...(painted && choices.drawn !== null
      ? [{ label: translate("exportDialog.area.drawn"), value: "drawn" }]
      : []),
  ];
  // With nothing to choose between, the whole board is not a question: no control is drawn.
  if (
    !showsArea(props.kind, {
      selected: props.selected,
      frames: props.frames.length,
      drawn: choices.drawn !== null,
    }, props.drawable)
  ) return null;
  return (
    <Nui.Field label={translate("exportDialog.area")}>
      <Nui.SegmentedControl
        size="sm"
        label={translate("exportDialog.area")}
        items={items}
        value={items.some((item) => item.value === choices.area) ? choices.area : "board"}
        onValueChange={(value) => change({ area: readArea(value) })}
      />
      {choices.area !== "oneFrame" || !painted ? null : <FramePicker {...props} />}
      {!painted || !props.drawable ? null : <DrawnArea {...props} />}
      {props.notice}
    </Nui.Field>
  );
}

/**
 * The list of the board's frames to choose the one an export is of.
 */
function FramePicker(
  props: {
    readonly choices: FieldChoices;
    readonly frames: readonly {
      readonly id: string;
      readonly name: string;
      readonly depth?: number;
    }[];
    readonly change: (next: Partial<FieldChoices>) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const labels = frameLabels(props.frames, translate("exportDialog.area.unnamedFrame"));
  const chosen = props.frames.findIndex((frame) => frame.id === props.choices.frame);
  return (
    <OpenSelect
      label={translate("exportDialog.area.frameLabel")}
      placeholder={translate("exportDialog.area.framePlaceholder")}
      {...(chosen < 0 ? {} : { value: labels[chosen] })}
      options={props.frames.map((frame, at) => ({ value: frame.id, label: labels[at] ?? "" }))}
      onValueChange={(frame) => props.change({ frame })}
    />
  );
}

/**
 * The area drawn on the board, its size, and the button that draws it (again).
 */
function DrawnArea(
  props: {
    readonly choices: FieldChoices;
    readonly onDraw: () => Promise<void>;
  },
): ReactNode {
  const translate = useTranslate();
  const { drawn } = props.choices;
  return (
    <div className="flex items-center gap-[var(--space-2)]">
      <Nui.Button
        size="sm"
        variant="outline"
        data-draw-button=""
        onClick={() => void props.onDraw().catch((error: unknown) => reportError(error))}
      >
        {translate(drawn === null ? "exportDialog.area.draw" : "exportDialog.area.redraw")}
      </Nui.Button>
      {drawn === null ? null : (
        <p className="text-caption text-muted-foreground">
          {translate("exportDialog.area.drawnSummary", {
            width: formatsFor().number(Math.round(drawn.w)),
            height: formatsFor().number(Math.round(drawn.h)),
          })}
        </p>
      )}
    </div>
  );
}

/**
 * The area a segment names, the whole board for any other word.
 */
function readArea(value: string): ExportArea {
  return value === "selection" || value === "oneFrame" || value === "drawn" ? value : "board";
}

/**
 * Scale (1x to 4x, or a width in pixels), Theme and Background for a picture, a PDF or an SVG,
 * each only where the format has it.
 */
export function LookFields(
  props: {
    readonly kind: ExportKind;
    readonly choices: FieldChoices;
    readonly change: (next: Partial<FieldChoices>) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const { kind, choices, change } = props;
  return (
    <>
      {!takesScale(kind, choices.picture) ? null : <ScaleField {...props} />}
      <Nui.Field label={translate("exportDialog.look.theme")}>
        <Nui.SegmentedControl
          size="sm"
          label={translate("exportDialog.look.theme")}
          items={[
            { label: translate("exportDialog.look.themeScreen"), value: "screen" },
            { label: translate("exportDialog.look.themeLight"), value: "light" },
            { label: translate("exportDialog.look.themeDark"), value: "dark" },
          ]}
          value={choices.theme}
          onValueChange={(value) =>
            change({ theme: value === "light" || value === "dark" ? value : "screen" })}
        />
      </Nui.Field>
      {!takesBackground(kind) ? null : <BackgroundField {...props} />}
    </>
  );
}

/**
 * What is behind the blocks: the board's color, or nothing where the format can hold nothing.
 */
function BackgroundField(
  props: {
    readonly kind: ExportKind;
    readonly choices: FieldChoices;
    readonly change: (next: Partial<FieldChoices>) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const { kind, choices, change } = props;
  const refusal = transparencyRefusal(kind, choices.picture);
  return (
    <Nui.Field
      label={translate("exportDialog.look.background")}
      {...(refusal === null ? {} : { description: translate(refusal) })}
    >
      <Nui.SegmentedControl
        size="sm"
        label={translate("exportDialog.look.background")}
        items={[
          { label: translate("exportDialog.look.backgroundBoard"), value: "board" },
          {
            label: translate("exportDialog.look.backgroundTransparent"),
            value: "transparent",
            ...(refusal === null ? {} : { unavailable: true, reason: translate(refusal) }),
          },
        ]}
        value={refusal === null ? choices.background : "board"}
        onValueChange={(value) =>
          change({ background: value === "transparent" ? "transparent" : "board" })}
      />
    </Nui.Field>
  );
}

/**
 * The scale: 1x to 4x, and for a picture a width in pixels with a field for it.
 */
function ScaleField(
  props: {
    readonly kind: ExportKind;
    readonly choices: FieldChoices;
    readonly change: (next: Partial<FieldChoices>) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const { kind, choices, change } = props;
  const wide = takesWidth(kind);
  const typed = choices.scale === "width";
  // The limit is a hint until something wrong is typed; only then is it an error.
  const problem = typed && choices.widthText.trim() !== "" && readWidth(choices.widthText) === null;
  return (
    <Nui.Field
      label={translate("exportDialog.look.scale")}
      {...(problem
        ? {
          error: translate("exportDialog.look.widthInvalid", {
            max: formatsFor().number(MAX_PICTURE_PIXELS),
          }),
        }
        : typed
        ? {
          description: translate("exportDialog.look.widthHint", {
            max: formatsFor().number(MAX_PICTURE_PIXELS),
          }),
        }
        : {})}
    >
      <Nui.SegmentedControl
        size="sm"
        label={translate("exportDialog.look.scale")}
        items={[
          ...SCALE_CHOICES.map((scale) => ({ label: `${scale}x`, value: String(scale) })),
          ...(wide ? [{ label: translate("exportDialog.look.width"), value: "width" }] : []),
        ]}
        value={String(choices.scale)}
        onValueChange={(value) => change({ scale: readScale(value, wide) })}
      />
      {!typed || !wide ? null : (
        <Nui.Input
          size="sm"
          type="text"
          aria-label={translate("exportDialog.look.widthLabel")}
          inputMode="numeric"
          suffix="px"
          invalid={problem}
          value={choices.widthText}
          onChange={(event) => change({ widthText: event.target.value })}
        />
      )}
    </Nui.Field>
  );
}

/**
 * The scale a segment names: 1x to 4x, or the width when the format takes one; 2x for any other.
 */
function readScale(value: string, wide: boolean): ScaleChoice {
  if (value === "width" && wide) return "width";
  const found = SCALE_CHOICES.find((scale) => String(scale) === value);
  return found ?? 2;
}
