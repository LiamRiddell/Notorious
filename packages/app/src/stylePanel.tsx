/**
 * @module
 * What a style item on the context toolbar opens (#202, #214, ADR-0076), for the selected blocks
 * it changes: the style popover for a fill, a text color or a border (`BoardStylePopover`, in
 * the reference whiteboard's shape), or the kit's Menu of typefaces, sizes or alignments. A color,
 * a slider moving or a swatch under the pointer is shown on the board through the scene alone; the
 * popover's choices are kept as one session (styleSession.ts) and set by `board.block.style` once,
 * for every selected block, when it closes: one change and one undo step for the whole session
 * (#1708). A menu's choice runs at once. This file
 * names no kind: what each offers comes from the item, which comes from the kinds' declarations.
 * A line's style item (#62) works the same on the selected connectors, through
 * `board.connector.style`, each stroke field standing for the line field it names.
 *
 * ```mermaid
 * flowchart LR
 *   ITEM["StyleTarget: item, ids, values"] --> PANEL{"panel"}
 *   PANEL -->|"color, stroke"| POPOVER["BoardStylePopover: its parts"]
 *   PANEL -->|"font, size, align"| MENU["The kit's Menu: radio rows"]
 *   POPOVER -->|"preview"| SCENE["scene.previewStyle"]
 *   POPOVER & MENU -->|"choice"| RUN["board.block.style { ids, patch }"]
 * ```
 */
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { demandFonts, type SceneBlock } from "@notorious/canvas";
import { BORDER_WIDTHS, fontStack, type StyleField } from "@notorious/model/blocks";
import type { BrandPort } from "./boardStyles.ts";
import {
  BoardStylePopover,
  STROKE_STYLES,
  type StrokeStyle,
  type StyleChoice,
  type StylePart,
} from "@notorious/ui/colors";
import { Nui, type NuiMenuItem } from "@notorious/ui/kit";
import type { StyleTarget } from "./blocks/selectionToolbar.ts";
import type { StyleItem, TagCommand } from "./blocks/shared/contract.ts";
import { choiceWords, fieldChoices } from "./blocks/shared/styleSections.ts";
import { connectorField } from "./blocks/lineStyle.ts";
import { contrastWarning } from "./contrastChecks.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { useTranslate } from "./language.ts";
import { fontOfRow, fontRows, fontRowValue, matchingFonts, MAX_FONT_QUERY } from "./fontPicker.ts";
import { outgrownReason, readFontSize } from "./blocks/shared/fontSizes.ts";
import type { Tag } from "@notorious/protocol";
import { StyleSession, type StyleSessions } from "./styleSession.ts";

/**
 * What a style popover may do: show a style ahead of the core, set one, and read the board's
 * recent custom colors.
 */
export interface StylePorts {
  /**
   * Shows `patch` on `ids` on this screen alone; null takes it back.
   */
  previewStyle(ids: readonly string[], patch: Readonly<Record<string, unknown>> | null): void;
  /**
   * Sets `patch` on `ids` as one change.
   */
  restyle(ids: readonly string[], patch: Readonly<Record<string, unknown>>): void;
  /**
   * The person's My colors, newest first (#219): the same list until it changes.
   */
  recentColors(): readonly string[];
  /**
   * The blocks `ids` as the board shows them, read when a panel opens: the size menu dims the
   * sizes a selected sticky would outgrow (#217). None when left out.
   */
  blocks?(ids: readonly string[]): readonly SceneBlock[];
  /**
   * Takes a custom color out of My colors (#219).
   */
  forgetColor?(color: string): void;
  /**
   * Keeps a custom color chosen somewhere other than a style, first in My colors: a text color
   * set over a run of text (#211).
   */
  keepColor?(color: string): void;
  /**
   * Hears My colors change; returns the function that stops hearing.
   */
  subscribeColors?(listener: () => void): () => void;
  /**
   * The vault's brand colors (#221), shown first; none when left out.
   */
  readonly brand?: BrandPort | undefined;
  /**
   * Starts the eyedropper on blocks `ids` for `field` (#220); no dropper button when left out.
   */
  eyedropper?(ids: readonly string[], field: "fill" | "border" | "textColor"): void;
  /**
   * Shows `patch` on connectors `ids` on this screen alone (#62); null takes it back.
   */
  previewLines?(ids: readonly string[], patch: Readonly<Record<string, unknown>> | null): void;
  /**
   * Sets `patch` on connectors `ids` as one change.
   */
  restyleLines?(ids: readonly string[], patch: Readonly<Record<string, unknown>>): void;
  /**
   * The board's tags, in name order, for the tags popover (#231); none when left out.
   */
  tags?(): readonly Tag[];
  /**
   * Runs one of the tags popover's commands as one change.
   */
  runTags?(command: TagCommand, input: Readonly<Record<string, unknown>>): void;
}

/**
 * The patch a choice of a line's style item sets: the stroke field it names as the line field
 * it stands for, or null for none.
 */
export function linePatch(
  change: Readonly<Record<string, unknown>> | null,
): Readonly<Record<string, unknown>> | null {
  if (change === null) return null;
  const patch: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(change)) {
    const line = connectorField(field);
    if (line !== null) patch[line] = value;
  }
  return Object.keys(patch).length === 0 ? null : patch;
}

/**
 * What the panel is given.
 */
export interface StylePanelProps {
  readonly target: StyleTarget;
  readonly label: string;
  readonly ports: StylePorts;
  /**
   * Whether the panel was opened from the keyboard, so a menu takes the keyboard when it opens.
   */
  readonly keyboard: boolean;
  /**
   * Where the popover's session is held, so the toolbar ends it as it closes the popover (#1708);
   * without one, each choice is set as it is made.
   */
  readonly sessions?: StyleSessions | undefined;
  onClose(): void;
}

/**
 * Keeps every key but Escape inside the panel, so the toolbar's own keys (the arrows along the
 * bar) never move the focus out of it; the toolbar's popup takes Escape.
 */
function keepKeys(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Escape") event.stopPropagation();
}

/**
 * The panels drawn as the palette popover: a color's, and a line's stroke (color and width).
 */
const POPOVER_PANELS: ReadonlySet<string> = new Set(["color", "stroke", "corners"]);

/**
 * What a style item opens.
 */
export function StylePanel(props: StylePanelProps): ReactNode {
  const panel = props.target.item.panel;
  const body = POPOVER_PANELS.has(panel)
    ? <StylePopoverPanel {...props} />
    : panel === "size"
    ? <SizePanel {...props} />
    : panel === "font"
    ? <FontPanel {...props} />
    : <StyleMenu {...props} />;
  return <div className="flex min-h-0 flex-col" onKeyDown={keepKeys}>{body}</div>;
}

/**
 * The parts of the style popover an item shows: a border's line style and thickness, the
 * opacity where it takes one, brand colors where it takes a custom color, then the colors.
 */
export function popoverParts(item: StyleItem): readonly StylePart[] {
  const parts: StylePart[] = [];
  if (item.fields.includes("borderStyle")) parts.push("line");
  if (item.fields.includes("borderWidth")) parts.push("thickness");
  if (item.fields.includes("cornerRadius")) parts.push("corners");
  if (item.opacity !== null) parts.push("opacity");
  if (item.allowCustom) parts.push("brand");
  // Corners alone pick no color (#180).
  if (item.color !== null) parts.push("colors");
  return parts;
}

/**
 * The field a popover's choice sets, or null for a part the item does not take.
 */
export function choiceField(item: StyleItem, choice: StyleChoice): StyleField | null {
  switch (choice.part) {
    case "color":
      return item.color;
    case "line":
      return item.fields.includes("borderStyle") ? "borderStyle" : null;
    case "thickness":
      return item.fields.includes("borderWidth") ? "borderWidth" : null;
    case "corners":
      return item.fields.includes("cornerRadius") ? "cornerRadius" : null;
    case "opacity":
      return item.opacity;
    // A line's type and jumps are the connectors plugin's own popover's parts (#1901).
    case "shape":
    case "jumps":
      return null;
  }
}

/**
 * A field's value as text, or `fallback` when it has none.
 */
function textValue(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

/**
 * A field's value as a number, `mixed`, or undefined.
 */
function numberValue(value: unknown): number | "mixed" | undefined {
  if (value === "mixed") return "mixed";
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * A border style the selection has in common, or `mixed`.
 */
function lineValue(value: unknown): StrokeStyle | "mixed" {
  return STROKE_STYLES.find((style) => style === value) ?? "mixed";
}

/**
 * What the custom color picker's dropper does for an item (#220): close the popover and start
 * the eyedropper on its blocks for its color field; nothing for a line's colors or a field the
 * eyedropper does not set.
 */
function dropperOf(
  item: StyleItem,
  ports: StylePorts,
  ids: readonly string[],
  close: () => void,
): (() => void) | undefined {
  const field = item.color;
  if (item.on === "connectors" || ports.eyedropper === undefined) return undefined;
  if (field !== "fill" && field !== "border" && field !== "textColor") return undefined;
  return () => {
    close();
    ports.eyedropper?.(ids, field);
  };
}

/**
 * No brand colors, the same list each time.
 */
const NO_BRAND: ReturnType<BrandPort["colors"]> = Object.freeze([]);

/**
 * The vault's brand colors as they are now, drawn again when the core changes them; the text
 * color's palette reads them too (#211).
 */
export function useBrandColors(port: BrandPort | undefined): ReturnType<BrandPort["colors"]> {
  const subscribe = useCallback(
    (listener: () => void) => port?.subscribe(listener) ?? (() => {}),
    [port],
  );
  return useSyncExternalStore(subscribe, () => port?.colors() ?? NO_BRAND);
}

/**
 * The popover's session for `ids`: held by `sessions` while the popover is open and ended when it
 * closes or its selection changes, each ending one change; with no `sessions`, a session that sets
 * each choice as it is made.
 */
function useStyleSession(
  sessions: StyleSessions | undefined,
  show: (patch: Readonly<Record<string, unknown>> | null) => void,
  set: (patch: Readonly<Record<string, unknown>>) => void,
  ids: readonly string[],
): StyleSession {
  // The latest ways to show and set, read when the session uses them.
  const ways = useRef({ show, set });
  ways.current = { show, set };
  const session = useMemo(
    () =>
      new StyleSession(
        (patch) => ways.current.show(patch),
        (patch) => ways.current.set(patch),
      ),
    // A new selection is a new session; the last one is set first, below.
    [ids],
  );
  useEffect(() => {
    const release = sessions?.hold(session);
    return () => {
      release?.();
      session.end();
    };
  }, [sessions, session]);
  return session;
}

/**
 * The style popover for a color or a border.
 */
function StylePopoverPanel(props: StylePanelProps): ReactNode {
  const { target, ports } = props;
  const { item, ids, values } = target;
  const lines = item.on === "connectors";
  // The board's background, which a color's contrast is measured against (#222).
  const background = useBoardStore((state) => state.background);
  // My colors as they are now, drawn again when another window or the core changes them.
  const subscribe = useCallback(
    (listener: () => void) => ports.subscribeColors?.(listener) ?? (() => {}),
    [ports],
  );
  const recent = useSyncExternalStore(subscribe, () => ports.recentColors());
  const brand = useBrandColors(ports.brand);
  const patch = (choice: StyleChoice) => {
    const field = choiceField(item, choice);
    const change = field === null ? null : { [field]: choice.value };
    return lines ? linePatch(change) : change;
  };
  const preview = (change: Readonly<Record<string, unknown>> | null) => {
    if (lines) ports.previewLines?.(ids, change);
    else ports.previewStyle(ids, change);
  };
  const session = useStyleSession(props.sessions, preview, (change) => {
    if (lines) ports.restyleLines?.(ids, change);
    else ports.restyle(ids, change);
  }, ids);
  return (
    <BoardStylePopover
      label={props.label}
      parts={popoverParts(item)}
      palette={item.palette}
      color={textValue(values[item.color ?? "fill"], "mixed")}
      allowNone={item.allowNone}
      allowCustom={item.allowCustom}
      line={lineValue(values["borderStyle"])}
      thickness={numberValue(values["borderWidth"])}
      corners={numberValue(values["cornerRadius"])}
      thicknesses={BORDER_WIDTHS}
      warning={lines ? null : contrastWarning(
        item.color,
        values[item.color ?? "fill"],
        ports.blocks?.(ids) ?? [],
        background,
      )}
      opacity={item.opacity === null ? undefined : numberValue(values[item.opacity])}
      recent={recent}
      brand={brand}
      onAddBrand={ports.brand === undefined
        ? undefined
        : (name, hex) => ports.brand?.add(name, hex)}
      onRenameBrand={ports.brand === undefined
        ? undefined
        : (id, name) => ports.brand?.rename(id, name)}
      onRemoveBrand={ports.brand === undefined ? undefined : (id) => ports.brand?.remove(id)}
      onDropper={dropperOf(item, ports, ids, props.onClose)}
      onRemoveColor={ports.forgetColor === undefined
        ? undefined
        : (color) => ports.forgetColor?.(color)}
      autoFocus={props.keyboard}
      onPreview={(choice) => session.preview(choice === null ? null : patch(choice))}
      onCommit={(choice) => {
        const change = patch(choice);
        if (change === null) return;
        session.choose(change);
        // With no toolbar holding the session, each choice is its own change, as before.
        if (props.sessions === undefined) session.end();
      }}
    />
  );
}

/**
 * One menu row's value: the field it sets and the choice, joined, so a choice names its field.
 */
function rowValue(field: StyleField, value: string | number): string {
  return `${field}:${value}`;
}

/**
 * The menu's rows for an item: each field's choices as radio rows, the value now checked, a rule
 * between two fields (the alignments across, then down).
 */
export function menuRows(target: StyleTarget): Exclude<NuiMenuItem, string>[] {
  const rows: Exclude<NuiMenuItem, string>[] = [];
  for (const field of target.item.fields) {
    if (rows.length > 0) rows.push({ type: "separator" });
    const now = target.values[field];
    for (const value of fieldChoices(target.item, field)) {
      rows.push({
        type: "radio",
        label: choiceWords(value),
        value: rowValue(field, value),
        checked: now === value,
      });
    }
  }
  return rows;
}

/**
 * The choice a menu row's value names, read against the item's own choices, or null for a value
 * that names none.
 */
export function rowChoice(
  item: StyleItem,
  value: string,
): { readonly field: StyleField; readonly value: string | number } | null {
  for (const field of item.fields) {
    const found = fieldChoices(item, field).find((choice) => rowValue(field, choice) === value);
    if (found !== undefined) return { field, value: found };
  }
  return null;
}

/**
 * The kit's Menu of an item's typefaces, sizes or alignments.
 */
function StyleMenu(props: StylePanelProps): ReactNode {
  const { target, ports } = props;
  return (
    <Nui.Menu
      label={props.label}
      items={menuRows(target)}
      width={180}
      autoFocus={props.keyboard}
      onSelect={(value) => {
        const choice = rowChoice(target.item, value);
        if (choice !== null) ports.restyle(target.ids, { [choice.field]: choice.value });
      }}
      onClose={() => props.onClose()}
    />
  );
}

/**
 * The Font dropdown (#125): a search box over the kit's Menu of the bundled typefaces, each name
 * drawn in its own face. Typing narrows the list, Enter chooses the first match, the Down arrow
 * moves into the list (the Menu's own arrows, Home and End take it from there), and a choice
 * sets `fontFamily` on every selected block as one change.
 */
function FontPanel(props: StylePanelProps): ReactNode {
  const { target, ports } = props;
  const translate = useTranslate();
  const now = target.values["fontFamily"];
  const current = typeof now === "string" ? now : undefined;
  const [query, setQuery] = useState("");
  const holder = useRef<HTMLDivElement>(null);
  // Each row's name is drawn in its own face: the files of the rows shown are brought in as the
  // list opens and narrows, so a name is not left in the fallback (ADR-0263).
  useEffect(() => {
    for (const font of matchingFonts(query)) void demandFonts(fontStack(font.id), "");
  }, [query]);
  const choose = (value: string): void => {
    const font = fontOfRow(value);
    if (font !== null) ports.restyle(target.ids, { fontFamily: font.id });
  };
  return (
    <div ref={holder} className="flex min-h-0 flex-col gap-[var(--space-1)]" data-part="font-panel">
      <Nui.Input
        size="sm"
        aria-label={translate("sty.searchFonts")}
        placeholder={translate(now === "mixed" ? "sty.mixed" : "sty.searchFonts")}
        maxLength={MAX_FONT_QUERY}
        autoFocus
        value={query}
        onChange={(event) =>
          setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            holder.current?.querySelector<HTMLElement>('[role="menuitemradio"]')?.focus();
          } else if (event.key === "Enter") {
            event.preventDefault();
            const first = matchingFonts(query)[0];
            if (first !== undefined) {
              choose(fontRowValue(first));
            }
          }
        }}
      />
      <Nui.Menu
        label={props.label}
        items={fontRows(query, current)}
        width={220}
        onSelect={choose}
        onClose={() =>
          props.onClose()}
      />
    </div>
  );
}

/**
 * The size menu's rows: Auto where the item takes it, then the sizes, each dimmed with the
 * reason under it when it would overflow a selected sticky (#217).
 */
export function sizeRows(
  target: StyleTarget,
  blocks: readonly SceneBlock[],
): Exclude<NuiMenuItem, string>[] {
  return menuRows(target).map((row) => {
    const size = Number(row.value?.split(":")[1]);
    if (!Number.isFinite(size)) return row;
    const reason = outgrownReason(blocks, size);
    return reason === null ? row : { ...row, disabled: true, description: reason };
  });
}

/**
 * The size box over the size menu (#217): a size typed and set with Enter, held from 8 to 288,
 * `auto` where the item takes it; anything else is outlined in red and sets nothing. A mixed
 * selection shows the box empty, reading Mixed.
 */
function SizePanel(props: StylePanelProps): ReactNode {
  const { target, ports } = props;
  const translate = useTranslate();
  const now = target.values["fontSize"];
  const shown = typeof now === "number" ? String(now) : now === "auto" ? translate("sty.auto") : "";
  const [typed, setTyped] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  return (
    <div className="flex min-h-0 flex-col gap-[var(--space-1)]" data-part="size-panel">
      <Nui.Input
        size="sm"
        mono
        aria-label={translate("sty.fontSize")}
        placeholder={translate(now === "mixed" ? "sty.mixed" : "sty.size")}
        maxLength={12}
        value={typed ?? shown}
        invalid={invalid}
        onChange={(event) => {
          setTyped(event.currentTarget.value);
          setInvalid(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          const size = readFontSize(typed ?? shown, target.item.autoSize);
          if (size === null) {
            setInvalid(true);
            return;
          }
          setTyped(null);
          ports.restyle(target.ids, { fontSize: size });
        }}
      />
      <Nui.Menu
        label={props.label}
        items={sizeRows(target, ports.blocks?.(target.ids) ?? [])}
        width={220}
        autoFocus={props.keyboard}
        onSelect={(value) => {
          const choice = rowChoice(target.item, value);
          if (choice !== null) ports.restyle(target.ids, { [choice.field]: choice.value });
        }}
        onClose={() => props.onClose()}
      />
    </div>
  );
}
