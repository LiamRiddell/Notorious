/**
 * @module
 * The Pen flyout as the reference whiteboard draws it (ADR-0469, parity/rail/pen.md): a vertical
 * strip of icon buttons, 48 wide, in the kit's card toolbar, beside the rail and level with its
 * tools island. From the top: the pen, the highlighter, Smart drawing as a toggle, the eraser, the
 * precision eraser and the lasso, then after a rule the three presets of the tool in use as dots.
 * Each button has a tooltip with its name and key, after the rail's own delay. A press on a tool
 * picks it and closes the strip; Smart drawing flips and the strip stays; a preset dot chooses the
 * preset and picks its tool, and a second press on it, or Right, opens the editor of its color,
 * thickness and the pen's pressure in the strip's place.
 *
 * The keyboard is the kit toolbar's (Up, Down, Home and End along the strip, one Tab stop); Left
 * or Escape closes it back to the Pen's slot, as every flyout on the rail.
 *
 * ```mermaid
 * flowchart LR
 *   SLOT["Pen slot + preference + presets"] --> ENTRIES["penStripEntries"]
 *   ENTRIES --> STRIP["PenStrip: kit toolbar, 48 wide"]
 *   STRIP -->|"press"| PICK["the rail's pick: tool, toggle or preset"]
 *   STRIP -->|"second press or Right"| EDIT["the preset's editor"]
 * ```
 */
import {
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { translate } from "./language.ts";
import { libraryPlace, type LibrarySpot } from "./railLibrary.tsx";
import {
  penStripEntries,
  type StripEntry,
  type StripPreset,
  type StripTool,
} from "./penStripEntries.ts";
import type { PresetView } from "./blocks/shared/penPresets.ts";
import { hearDismissals, TooltipController } from "@notorious/ui";
import type { RailSlot } from "./toolSlots.ts";

/**
 * What the strip is given.
 */
export interface PenStripProps {
  readonly slot: RailSlot;
  /**
   * The choice kept for the slot, or undefined for none.
   */
  readonly value: string | undefined;
  /**
   * Whether Smart drawing is on, or undefined when the rail cannot set it (no toggle then).
   */
  readonly smart: boolean | undefined;
  /**
   * The presets of the tool in use, or undefined for none (no dots then).
   */
  readonly presets: PresetView | undefined;
  /**
   * Whether the keyboard goes into the strip when it is first placed.
   */
  readonly focus: boolean;
  /**
   * The spot beside the slot, or null until its button is laid out.
   */
  readonly spot: LibrarySpot | null;
  /**
   * A tool, the toggle or a preset was pressed, by its id.
   */
  readonly pick: (id: string) => void;
  /**
   * The editor of preset `slot` was asked for with the keyboard.
   */
  readonly edit: (slot: number) => void;
  /**
   * Closes the strip back to the slot.
   */
  readonly close: () => void;
}

/**
 * The attribute that names each button's entry, which the tooltip and the keys read.
 */
const ENTRY = "data-strip-id";

/**
 * The window's size, or none where there is no window (a server render).
 */
function windowSize(): { readonly width: number; readonly height: number } {
  return typeof innerWidth === "number" && typeof innerHeight === "number"
    ? { width: innerWidth, height: innerHeight }
    : { width: 0, height: 0 };
}

/**
 * The strip's button for an element inside it, or null.
 */
function entryButton(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element)) return null;
  const button = target.closest(`button[${ENTRY}]`);
  return button instanceof HTMLButtonElement ? button : null;
}

/**
 * A tool button: the kit's, with the choice's icon, name and key. The one in use, and the toggle
 * while on, are pressed.
 */
function toolButton(entry: StripTool, pick: (id: string) => void): ReactNode {
  return (
    <Nui.ToolbarButton
      key={entry.id}
      icon={entry.icon}
      label={entry.label}
      active={entry.active}
      outline
      {...(entry.key === undefined ? {} : { kbd: entry.key })}
      data-strip-id={entry.id}
      data-id={entry.id}
      data-flyout-item=""
      data-current={entry.active && !entry.toggle ? "" : undefined}
      onClick={() => pick(entry.id)}
    />
  );
}

/**
 * A preset dot: a button made as the kit's tool buttons are, holding a round dot in the preset's
 * ink at a size that follows its thickness, ringed so a pale ink shows on the card. The chosen
 * preset is pressed. Its description says how to edit it.
 */
function presetButton(entry: StripPreset, pick: (id: string) => void): ReactNode {
  const size = `var(--${entry.size})`;
  return (
    <button
      key={entry.id}
      type="button"
      className="nui-toolbar-button nui-hit nui-focus"
      data-slot="toolbar-button"
      data-orientation="vertical"
      data-size="lg"
      data-tone="ink"
      data-state={entry.active ? "active" : "inactive"}
      data-label="hidden"
      data-strip-id={entry.id}
      data-id={entry.id}
      data-preset={entry.slot}
      data-flyout-item=""
      aria-pressed={entry.active}
      aria-label={entry.label}
      aria-description={translate("pen.editHint")}
      onClick={() => pick(entry.id)}
    >
      <span
        aria-hidden="true"
        data-swatch={entry.color}
        style={{
          width: size,
          height: size,
          borderRadius: "var(--radius-full)",
          background: entry.color,
          boxShadow: "inset 0 0 0 1px var(--border-strong)",
        }}
      />
    </button>
  );
}

/**
 * The strip's parts as drawn: tool buttons, a rule, preset dots.
 */
function parts(entries: readonly StripEntry[], pick: (id: string) => void): ReactNode[] {
  return entries.map((entry) =>
    entry.kind === "rule"
      ? <Nui.ToolbarSeparator key="rule" />
      : entry.kind === "tool"
      ? toolButton(entry, pick)
      : presetButton(entry, pick)
  );
}

/**
 * The strip's keys beyond the toolbar's: Escape closes it back to the slot, and Right on a preset
 * opens its editor. Left is the rail's own, which closes any flyout.
 */
function stripKeys(
  event: KeyboardEvent<HTMLDivElement>,
  edit: (slot: number) => void,
  close: () => void,
): void {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    close();
    return;
  }
  if (event.key !== "ArrowRight" || event.altKey || event.ctrlKey || event.metaKey) return;
  const slot = Number(entryButton(event.target)?.dataset["preset"]);
  if (!Number.isInteger(slot)) return;
  event.preventDefault();
  edit(slot);
}

/**
 * Puts the keyboard on the strip's current tool once, when the strip is first placed (a strip
 * hidden until its spot is measured cannot take it as it mounts).
 */
function useFirstFocus(
  strip: { readonly current: HTMLDivElement | null },
  wanted: boolean,
  placed: boolean,
): void {
  const done = useRef(false);
  useEffect(() => {
    if (!wanted || !placed || done.current) return;
    done.current = true;
    const target = strip.current?.querySelector<HTMLElement>("button[data-current]") ??
      strip.current?.querySelector<HTMLElement>("button[data-flyout-item]");
    target?.focus({ preventScroll: true });
  }, [strip, wanted, placed]);
}

/**
 * The tooltip's state: which button's it is, kept by the rail's own timing, and how far down the
 * strip that button's middle is.
 */
function useStripTooltip(strip: { readonly current: HTMLDivElement | null }): {
  readonly shown: string | null;
  readonly top: number | null;
  readonly hover: (id: string | null, keyboard?: boolean) => void;
} {
  const [shown, setShown] = useState<string | null>(null);
  const [top, setTop] = useState<number | null>(null);
  const timer = useMemo(() => new TooltipController(setShown), []);
  useEffect(() => {
    const stop = hearDismissals(timer, document);
    return () => {
      stop();
      timer.close();
    };
  }, [timer]);
  useLayoutEffect(() => {
    const buttons = strip.current?.querySelectorAll<HTMLButtonElement>(`button[${ENTRY}]`) ?? [];
    const button = [...buttons].find((each) => each.getAttribute(ENTRY) === shown);
    if (button === undefined || strip.current === null) {
      setTop(null);
      return;
    }
    const box = button.getBoundingClientRect();
    setTop(box.top + box.height / 2 - strip.current.getBoundingClientRect().top);
  }, [strip, shown]);
  const hover = (id: string | null, keyboard = false) => {
    if (id === null) timer.leave();
    else if (keyboard) timer.focus(id);
    else timer.hover(id);
  };
  return { shown, top, hover };
}

/**
 * The tooltip beside the button `shown`: its name and, for a tool, its key.
 */
function stripTooltip(
  entries: readonly StripEntry[],
  shown: string | null,
  top: number | null,
): ReactNode {
  const entry = entries.find((each) => each.kind !== "rule" && each.id === shown);
  if (entry === undefined || entry.kind === "rule" || top === null) return null;
  const key = entry.kind === "tool" ? entry.key : undefined;
  return (
    <div
      data-rail-tooltip=""
      className="pointer-events-none absolute z-[var(--z-panel)]"
      style={{
        insetInlineStart: "calc(100% + var(--chrome-gap))",
        top,
        transform: "translateY(-50%)",
      }}
    >
      <Nui.Tooltip
        label={entry.label}
        side="right"
        {...(key === undefined ? {} : { kbd: key })}
      />
    </div>
  );
}

/**
 * The Pen flyout: the strip of tools and presets, placed beside the slot and level with the top
 * of the tools island, kept inside the window.
 */
export function PenStrip(props: PenStripProps): ReactNode {
  const { slot, value, smart, presets, spot } = props;
  const strip = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const drawn = strip.current?.offsetHeight ?? 0;
    if (drawn !== height) setHeight(drawn);
  });
  const entries = useMemo(
    () => penStripEntries(slot, { value, smart, presets }),
    [slot, value, smart, presets],
  );
  const place = spot === null ? null : libraryPlace(spot, height, windowSize());
  useFirstFocus(strip, props.focus, place !== null);
  const { shown, top, hover } = useStripTooltip(strip);
  return (
    <div
      ref={strip}
      data-pen-strip=""
      className="fixed z-[var(--z-popover)]"
      style={place === null ? { visibility: "hidden" } : { left: place.left, top: place.top }}
      onKeyDown={(event) => stripKeys(event, props.edit, props.close)}
      onPointerOver={(event: PointerEvent<HTMLDivElement>) => {
        const id = entryButton(event.target)?.getAttribute(ENTRY);
        if (id !== null && id !== undefined) hover(id);
      }}
      onPointerOut={(event: PointerEvent<HTMLDivElement>) => {
        const from = entryButton(event.target);
        if (from !== null && from !== entryButton(event.relatedTarget)) hover(null);
      }}
      onFocus={(event: FocusEvent<HTMLDivElement>) => {
        const button = entryButton(event.target);
        if (button !== null && button.matches(":focus-visible")) {
          hover(button.getAttribute(ENTRY), true);
        }
      }}
      onBlur={() => hover(null)}
    >
      <Nui.Toolbar
        orientation="vertical"
        variant="card"
        size="lg"
        overflow="none"
        label={slot.face("select").label}
      >
        {parts(entries, props.pick)}
      </Nui.Toolbar>
      {stripTooltip(entries, shown, top)}
    </div>
  );
}
