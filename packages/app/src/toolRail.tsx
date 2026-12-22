/**
 * @module
 * The tool rail at the board's left edge, the kit's ToolRail (ADR-0051, ADR-0076): a card panel
 * of the app's slots in the reference whiteboard's order (Select and Hand, then each kind's add
 * tool, the line and More blocks), the tool in use on the selection blue's pale ground, and Undo
 * and Redo in their own panel under it, dimmed when there is nothing to undo or redo. A slot with
 * choices opens a flyout beside it that shows and remembers the last one: the kit's rail draws it
 * for a slot whose kind names the kit's flyout beside it (`kitFlyout`), filled with the slot's own
 * choices, and any other slot's is a kit ToolFlyout beside its button. More blocks is one of the
 * app's slots in the kit's `tools`, a plus whose flyout runs New sub board or Link a board
 * (ADR-0072); the kit's own + stays off.
 *
 * The rail's panels are one Tab stop each: the kit's Toolbar moves the keyboard along a panel on
 * Up, Down, Home and End, and the Tab stop follows it (toolbarKeys.ts). Space presses a
 * slot, Enter on a slot that adds a block, or on one of its flyout's choices, adds the block at the
 * middle of the visible board by the one command a drop runs (`railKeyboardAdd.ts`, #1739), Right (or a press) opens its flyout, Left or Escape closes it back to the slot, Escape on a
 * slot whose flyout is open closes it and leaves the keyboard on the slot, and Escape with nothing
 * open, or B, gives the keyboard back to the board. A name and key show after 500 ms of
 * hover (the one tooltip controller, `@notorious/ui`). A double click on a one-time tool's slot locks the tool, so it stays after
 * each placement, and a 6 pixel dot at the slot's bottom right corner says so (#175); a press on
 * the slot again, or any other tool, ends it. The rail holds no state of its own: the board store
 * says which tool is in use and whether it is locked, which flyout is open and each slot's last
 * choice, and a press runs a registered command.
 *
 * ```mermaid
 * flowchart LR
 *   SLOTS["The app's slots (toolSlots.ts)"] --> RECORDS["railTools: id, icon, words, key"]
 *   RECORDS --> KIT["Kit ToolRail"]
 *   KIT -->|"onTool, onFlyoutSelect, onUndo"| RUN["A registered command"]
 *   STORE["Board store: tool, flyout, choices, history"] --> KIT
 * ```
 */
import {
  type FocusEvent,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { lockableTool, type Tool } from "@notorious/canvas";
import { pageTheme } from "./screenTheme.ts";
import { Nui, type NuiFlyoutItem, type NuiFlyoutSection } from "@notorious/ui/kit";
import { BULK_ROW, BulkFlyout, bulkSection } from "./railBulk.tsx";
import { translate, useTranslate } from "./language.ts";
import { railStep } from "./historyDepth.ts";
import {
  historyButton,
  historyButtonStep,
  historyFace,
  historyKeys,
  historyStepOf,
  historyTooltipId,
  useHideWhenOff,
} from "./railHistoryTooltip.ts";
import { SMART_PREFERENCE, SMART_ROW, smartFlipped } from "./railSmart.ts";
import { PenStrip } from "./railPenStrip.tsx";
import { hasLibrary, LIBRARY_ROW, LibraryFlyout } from "./railLibrary.tsx";
import { railTools } from "./railFace.ts";
import { hearDismissals, TooltipController } from "@notorious/ui";
import {
  editorSections,
  editorValue,
  presetToolOf,
  type PresetView,
} from "./blocks/shared/penPresets.ts";
import type { LastPress, PenCommand } from "./railPresets.ts";
import { pressedPreset } from "./railPresetPress.ts";
import type { PenPresets } from "@notorious/protocol";
import { FIXED_SLOT, moveTool } from "./railLayout.ts";
import { type MenuEntry, PopupMenu } from "./overlays.tsx";
import { type HistoryDepth } from "./store/boardStoreTypes.ts";
import { useAppStore } from "./store/appStore.ts";
import { useFlyoutExit } from "./railFlyoutExit.ts";
import { useArmedRule } from "./railArmed.ts";
import { LockDot, useLockCorner } from "./railLockDot.tsx";
import { RailTooltip } from "./railTooltipBubble.tsx";
import {
  keptChoice,
  keyboardAddCall,
  newRailKeyboard,
  noteRailClick,
  noteRailKey,
  type RailKeyboard,
} from "./railKeyboardAdd.ts";
import { railKeyAction } from "./railKeys.ts";
import { forgetTabStop, keepKeyboard, keepOneTabStop } from "./toolbarKeys.ts";
import { type PageCall, type RailSlot, slotOf } from "./toolSlots.ts";

/**
 * An open flyout: the slot it belongs to, and whether it took the keyboard (opened from the rail
 * by the keyboard) or not (opened by a press or a tool key, leaving the keyboard where it was).
 */
export interface Flyout {
  readonly slot: string;
  readonly focus: boolean;
  /**
   * Whether the slot's library is open in place of its flyout (#131).
   */
  readonly library?: boolean;
  /**
   * Whether the slot's Bulk mode is open in place of its flyout (#655).
   */
  readonly bulk?: boolean;
  /**
   * The preset whose editor is open in place of the flyout (#1100).
   */
  readonly edit?: number;
}

/**
 * What the rail is given.
 */
export interface ToolRailProps {
  readonly slots: readonly RailSlot[];
  /**
   * The tool in use.
   */
  readonly active: Tool;
  /**
   * Whether the tool in use is locked (#175): its slot carries a dot.
   */
  readonly locked?: boolean;
  /**
   * Each slot's last flyout choice, by slot id.
   */
  readonly chosen: Readonly<Record<string, string>>;
  /**
   * Each slot's choices used last, newest first: its library's Recent (#131).
   */
  readonly recent?: Readonly<Record<string, readonly string[]>>;
  readonly flyout: Flyout | null;
  /**
   * How many of the person's changes can be undone and redone: Undo and Redo dim at 0.
   */
  readonly history: HistoryDepth;
  /**
   * Runs a registered command: what a slot, a flyout row, Undo or Redo does.
   */
  readonly run: (call: PageCall) => void;
  /**
   * Remembers a slot's flyout choice.
   */
  readonly choose: (slot: string, variant: string) => void;
  readonly openFlyout: (flyout: Flyout | null) => void;
  /**
   * Gives the keyboard back to the board.
   */
  readonly focusBoard: () => void;
  /**
   * A read-only board's rail (#237): Select and Hand only, with no Undo and Redo.
   */
  readonly readOnly?: boolean;
  /**
   * Whether the More tools panel is open (#207): the + is pressed.
   */
  readonly moreOpen?: boolean;
  /**
   * Whether the device's Smart drawing preference is on (#168): the Pen flyout's last row says so.
   */
  readonly smartDrawing?: boolean;
  /**
   * Sets a device preference through the core; without it the Pen flyout has no Smart drawing
   * row.
   */
  readonly preference?: (name: string, value: string) => void;
  /**
   * The pen's presets and its pressure switch, as the app's state holds them (#1100); without
   * them, or without `penCommand`, the Pen flyout has no presets.
   */
  readonly penPresets?: PenPresets;
  /**
   * Runs a registered command of the core (`app.pen.preset.select` and the rest).
   */
  readonly penCommand?: PenCommand;
}

/**
 * The rows of a tool's right-click menu on the rail (#207): Unpin, Move up and Move down, each
 * running a registered command; Select and Hand cannot be unpinned or moved, and a tool at
 * either end cannot move further.
 */
export function railMenuEntries(
  slots: readonly RailSlot[],
  id: string,
  run: (call: PageCall) => void,
): MenuEntry[] {
  const order = slots.map((slot) => slot.id);
  const fixed = id === FIXED_SLOT;
  const move = (step: 1 | -1) => () => {
    const moved = moveTool(order, id, step);
    if (moved.ok) run({ command: "app.tool.reorder", input: { tools: moved.layout } });
  };
  const at = order.indexOf(id);
  return [
    {
      label: translate("rail.unpin"),
      icon: "pin",
      disabled: fixed,
      run: () => run({ command: "app.tool.unpin", input: { tool: id } }),
    },
    {
      label: translate("rail.moveUp"),
      icon: "chevron-up",
      disabled: fixed || at <= 1,
      run: move(-1),
    },
    {
      label: translate("rail.moveDown"),
      icon: "chevron-down",
      disabled: fixed || at < 0 || at >= order.length - 1,
      run: move(1),
    },
  ];
}

/**
 * The right-click menu of a rail button (#207): `onContextMenu` for the rail's wrapper, which
 * opens it against the button pressed (the menu key and Shift+F10 reach it the same way), and
 * `menu`, the menu to draw while it is open.
 */
function useRailMenu(props: ToolRailProps): {
  readonly onContextMenu: (event: React.MouseEvent<HTMLDivElement>) => void;
  readonly menu: ReactNode;
} {
  const [open, setOpen] = useState<{ button: HTMLButtonElement; id: string } | null>(null);
  const { slots, run, readOnly } = props;
  const onContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const button = toolButton(event.target);
    const id = button?.dataset["tool"];
    event.preventDefault();
    if (button === null || id === undefined || readOnly === true) return;
    setOpen({ button, id });
  }, [readOnly]);
  const menu = open === null ? null : (
    <PopupMenu
      at={{ x: 0, y: 0 }}
      anchor={open.button}
      label={translate("rail.onRail", { tool: open.id })}
      glass
      entries={railMenuEntries(slots, open.id, run)}
      onClose={() => setOpen(null)}
    />
  );
  return { onContextMenu, menu };
}

/**
 * Lets the rail's buttons say they open their own menu on Shift+F10 and the menu key, so those
 * keys reach the right-click menu rather than the board's (#207): adds to whatever keys a button
 * already names.
 */
function useMenuKeys(wrapper: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    for (const button of wrapper.current?.querySelectorAll("button[data-tool]") ?? []) {
      const keys = button.getAttribute("aria-keyshortcuts") ?? "";
      if (!keys.includes("ContextMenu")) {
        button.setAttribute("aria-keyshortcuts", `${keys} Shift+F10 ContextMenu`.trim());
      }
    }
  });
}

/**
 * The rail's id, from which the kit names its parts: a slot's button is
 * `board-rail-tool-<slot>`.
 */
export const RAIL_ID = "board-rail";

/**
 * What finds an open flyout, the kit rail's own or one the app draws beside a slot.
 */
const FLYOUT_SELECTOR = ".nui-tool-rail__flyout, [data-rail-flyout]";

/**
 * A slot's choices as sections of a kit flyout, split by rules where a choice names its section
 * (#63): each choice's icon, words and key, in rows, or in tiles for choices drawn as tiles (the
 * Frame flyout's presets, #86); choices listed in a library alone are left out, and a last row
 * after a rule opens the library (the Shapes flyout's More shapes, #131). The Pen's flyout is not
 * made of sections: it is the strip of railPenStrip.tsx (ADR-0469).
 */
export function flyoutSections(slot: RailSlot): NuiFlyoutSection[] {
  const sections: {
    key: string | undefined;
    label: string | undefined;
    tiles: boolean;
    items: NuiFlyoutItem[];
  }[] = [];
  // A choice listed in the library alone is reached through the library's row (#131).
  for (const variant of slot.variants.filter((each) => each.flyout !== false)) {
    const last = sections.at(-1);
    const item = {
      id: variant.id,
      icon: variant.icon,
      label: variant.label,
      ...(variant.key === undefined ? {} : { kbd: variant.key }),
    };
    const tiles = variant.tile === true;
    // A cluster is a section with no heading; otherwise the section's name is its key.
    const key = variant.cluster ?? variant.section;
    const label = variant.cluster === undefined ? variant.section : undefined;
    if (last !== undefined && last.key === key && last.tiles === tiles) {
      last.items.push(item);
    } else sections.push({ key, label, tiles, items: [item] });
  }
  if (hasLibrary(slot)) {
    const row = {
      id: LIBRARY_ROW,
      icon: "layout-grid",
      label: slot.library ?? translate("rail.more"),
    };
    // The More row ends the last list, as the reference whiteboard's More shapes ends its shapes (parity/rail/shapes.md).
    const end = sections.at(-1);
    if (end !== undefined && !end.tiles) end.items.push(row);
    else sections.push({ key: "", label: "", tiles: false, items: [row] });
  }
  if (sections.length === 0 && slot.bulk === undefined) return [{ kind: "list", items: [] }];
  return withBulk(
    slot,
    sections.map((section) => ({
      kind: section.tiles ? "tiles" : "list",
      ...(section.label === undefined || section.label === "" ? {} : { label: section.label }),
      items: section.items,
    })),
  );
}

/**
 * A slot's flyout sections with its Bulk mode row last, after a rule, when it has Bulk mode
 * (#655).
 */
export function withBulk(slot: RailSlot, sections: NuiFlyoutSection[]): NuiFlyoutSection[] {
  return slot.bulk === undefined ? sections : [...sections, bulkSection(slot.bulk)];
}

/**
 * The size of a tinted slot's color chip and how far in from its button's bottom left corner it
 * sits, in pixels (#1112).
 */
/**
 * The style rules that show each tinted slot's color (a sticky's chosen color, #150): a
 * `space-1-5` round chip `space-1` in from its button's bottom end corner, outside the glyph's
 * box (fiveStars 02), filled with the color and ringed 1 px in the glyph's own ink, so the cue
 * stays whatever the color and the theme. The glyph itself keeps the ink of every
 * other glyph; filling it with a pale color left it 1.05 to 1 against the rail (#1112). One rule a
 * slot, naming its button by its tool id and never the rail, which carries the tool in use as its
 * own `data-tool`. Only an id of letters and a CSS color made of a variable name reach a rule.
 */
export function slotTints(
  slots: readonly RailSlot[],
  active: Tool,
  chosen: Readonly<Record<string, string>>,
): string {
  return slots.flatMap((slot) => {
    const tint = slot.face(active, Object.hasOwn(chosen, slot.id) ? chosen[slot.id] : undefined)
      .tint;
    if (tint === undefined || !/^[a-z][a-zA-Z0-9]*$/.test(slot.id)) return [];
    // A token, or a brand color written out (a sticky in one, #1708).
    if (!/^var\(--[a-z0-9-]+\)$/.test(tint) && !/^#[0-9a-f]{6}$/.test(tint)) return [];
    return [
      `[data-tool-rail] button[data-tool="${slot.id}"]::after { content: ""; position: absolute; ` +
      `inset-inline-end: var(--space-1); bottom: var(--space-1); width: var(--space-1-5); ` +
      `height: var(--space-1-5); box-sizing: border-box; border: 1px solid currentColor; ` +
      `border-radius: var(--radius-full); background: ${tint}; pointer-events: none; }`,
    ];
  }).join("\n");
}

/**
 * The rail's tool button for an element inside it, or null.
 */
function toolButton(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element)) return null;
  const button = target.closest("button[data-tool]");
  return button instanceof HTMLButtonElement ? button : null;
}

/**
 * The tooltip id of the button an event is aimed at: a slot's id, or a history button's, or
 * undefined for anything else.
 */
function tooltipIdOf(target: EventTarget | null): string | undefined {
  const step = historyButtonStep(target);
  return step === null ? toolButton(target)?.dataset["tool"] : historyTooltipId(step);
}

/**
 * A slot's button on the rail inside `wrapper`, or undefined.
 */
function slotButton(wrapper: HTMLElement | null, slot: string): HTMLButtonElement | undefined {
  if (wrapper === null) return undefined;
  return [...wrapper.querySelectorAll<HTMLButtonElement>("button[data-tool]")].find((button) =>
    button.dataset["tool"] === slot
  );
}

/**
 * Where the middle of a slot's button sits, from the top of the rail's wrapper, in pixels.
 */
function buttonMiddle(wrapper: HTMLElement | null, slot: string | null): number | null {
  const step = historyStepOf(slot);
  const button = slot === null
    ? undefined
    : step === null
    ? slotButton(wrapper, slot)
    : historyButton(wrapper, step);
  if (wrapper === null || button === undefined) return null;
  const box = button.getBoundingClientRect();
  return box.top + box.height / 2 - wrapper.getBoundingClientRect().top;
}

/**
 * Closes the flyout on a press anywhere outside it and its slot's button.
 */
function useCloseOutside(
  wrapper: RefObject<HTMLDivElement | null>,
  flyout: Flyout | null,
  close: () => void,
): void {
  useEffect(() => {
    if (flyout === null) return;
    const onPress = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || !wrapper.current?.contains(target)) return close();
      const inFlyout = target.closest(FLYOUT_SELECTOR) !== null;
      if (!inFlyout && toolButton(target)?.dataset["tool"] !== flyout.slot) close();
    };
    addEventListener("pointerdown", onPress, true);
    return () => removeEventListener("pointerdown", onPress, true);
  }, [wrapper, flyout, close]);
}

/**
 * The tooltip's timing and which slot it shows for, kept out of the flyout's way.
 */
function useTooltip(flyoutOpen: boolean): {
  shown: string | null;
  hover: (id: string | null, keyboard?: boolean) => void;
} {
  const [shown, setShown] = useState<string | null>(null);
  const timer = useMemo(() => new TooltipController(setShown), []);
  useEffect(() => {
    const stop = hearDismissals(timer, document);
    return () => {
      stop();
      timer.close();
    };
  }, [timer]);
  useEffect(() => timer.block(flyoutOpen), [timer, flyoutOpen]);
  const hover = useCallback((id: string | null, keyboard = false) => {
    if (id === null) timer.leave();
    else if (keyboard) timer.focus(id);
    else timer.hover(id);
  }, [timer]);
  return { shown, hover };
}

/**
 * Puts the keyboard in an open flyout that should have it and does not: one opened from the rail
 * by the keyboard while it was already open from a press. The kit's flyout takes the keyboard
 * itself only when it is drawn.
 */
function useFlyoutFocus(wrapper: RefObject<HTMLDivElement | null>, flyout: Flyout | null): void {
  useEffect(() => {
    if (flyout?.focus !== true) return;
    const menu = wrapper.current?.querySelector<HTMLElement>(FLYOUT_SELECTOR);
    if (menu === null || menu === undefined || menu.contains(document.activeElement)) return;
    const item = menu.querySelector<HTMLElement>("[aria-checked='true']") ??
      menu.querySelector<HTMLElement>("[data-flyout-item]");
    item?.focus({ preventScroll: true });
  }, [wrapper, flyout]);
}

/**
 * The rail's own keys while the keyboard is on one of its buttons, as `railKeyAction` decides.
 * Up, Down, Home and End are the kit Toolbar's, which takes them; keys inside a flyout are the
 * flyout's.
 */
function railKeys(
  event: KeyboardEvent<HTMLDivElement>,
  props: ToolRailProps,
  tooltipShown: boolean,
): void {
  if (event.isDefaultPrevented() || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target;
  const inHistory = target instanceof Element &&
    target.closest(".nui-tool-rail__history") !== null;
  const button = toolButton(target);
  if (button === null && !inHistory) return;
  const slot = props.slots.find((entry) => entry.id === button?.dataset["tool"]);
  const flyoutOpen = props.flyout !== null;
  const action = railKeyAction({
    key: event.key,
    repeat: event.repeat,
    slot,
    flyoutOpen,
    tooltipShown,
  });
  if (action !== null || event.key === "Escape") event.preventDefault();
  if (action === "open" && slot !== undefined) props.openFlyout({ slot: slot.id, focus: true });
  if (action === "close" || (action === "board" && flyoutOpen)) props.openFlyout(null);
  if (action === "board") props.focusBoard();
}

/**
 * Where a flyout beside a slot anchors, in viewport pixels: across, the outer edges of the panel
 * the slot sits in, and down, the slot's own button, as the kit's rail places its own flyouts
 * (8 pixels from the panel, level with the slot).
 */
interface SlotSpot {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * The spot beside a slot's button inside `wrapper`, or null.
 */
function slotSpot(wrapper: HTMLElement | null, slot: string): SlotSpot | null {
  const button = slotButton(wrapper, slot);
  const panel = button?.closest("[role='toolbar']");
  if (button === undefined || !(panel instanceof HTMLElement)) return null;
  const across = panel.getBoundingClientRect();
  const down = button.getBoundingClientRect();
  // Level with the top of the tools island, as the reference whiteboard's flyouts are, not with the
  // button.
  return { left: across.left, top: across.top, right: across.right, bottom: down.bottom };
}

/**
 * Whether two spots are the same place, so a measure that finds nothing moved draws nothing.
 */
function sameSpot(first: SlotSpot | null, second: SlotSpot | null): boolean {
  if (first === null || second === null) return first === second;
  return first.left === second.left && first.top === second.top &&
    first.right === second.right && first.bottom === second.bottom;
}

/**
 * The spot beside a slot, measured from inside the rail (`own`, an element in its wrapper) after
 * every draw and again when the window is resized or anything scrolls, since the rail sits in the
 * middle of the window's height. Null until the slot's button is laid out.
 */
function useSlotSpot(own: RefObject<HTMLElement | null>, slot: string): SlotSpot | null {
  const [spot, setSpot] = useState<SlotSpot | null>(null);
  const measure = useCallback(() => {
    const rail = own.current?.closest("[data-tool-rail]");
    const next = slotSpot(rail instanceof HTMLElement ? rail : null, slot);
    setSpot((previous) => sameSpot(previous, next) ? previous : next);
  }, [own, slot]);
  useLayoutEffect(() => measure());
  useEffect(() => {
    addEventListener("resize", measure);
    addEventListener("scroll", measure, true);
    return () => {
      removeEventListener("resize", measure);
      removeEventListener("scroll", measure, true);
    };
  }, [measure]);
  return spot;
}

/**
 * What the flyout the app draws beside a slot is given.
 */
interface HostFlyoutProps {
  readonly slot: RailSlot;
  readonly value: string | undefined;
  readonly focus: boolean;
  /**
   * The slot's Recent, newest first, when its library is open in place of the flyout (#131).
   */
  readonly library: readonly string[] | null;
  /**
   * Whether Bulk mode is open in place of the flyout (#655).
   */
  readonly bulk: boolean;
  /**
   * Whether Smart drawing is on, for the Pen strip's toggle (#168), or undefined for none.
   */
  readonly smart: boolean | undefined;
  /**
   * The pen's presets for the tool in use (#1100), or undefined for none.
   */
  readonly presets: PresetView | undefined;
  /**
   * The preset whose editor is open in place of the flyout, or null.
   */
  readonly edit: number | null;
  /**
   * Opens the editor of the pen preset `slot`, from the strip's keyboard.
   */
  readonly editPreset: (slot: number) => void;
  readonly pick: (variant: string) => void;
  /**
   * Runs Bulk mode's Done, then closes it with the keyboard on the board.
   */
  readonly done: (call: PageCall) => void;
  readonly close: () => void;
}

/**
 * The kit ToolFlyout of a slot's choices, or of the pen preset's editor while it is open.
 */
function listFlyout(props: HostFlyoutProps, anchor: SlotSpot | string): ReactNode {
  const { slot, edit, presets } = props;
  const editing = edit !== null && presets !== undefined;
  const sections = editing ? editorSections(presets, edit) : flyoutSections(slot);
  const value = editing ? editorValue(presets, edit) : props.value;
  return (
    <Nui.ToolFlyout
      sections={sections}
      {...(!editing && slot.variants.some((variant) => variant.compact === true)
        ? { "data-tiles": "compact" }
        : {})}
      {...(value === undefined ? {} : { value })}
      label={slot.face("select").label}
      anchor={anchor}
      autoFocus={props.focus}
      onSelect={props.pick}
      onClose={props.close}
    />
  );
}

/**
 * What a slot's flyout holds: Bulk mode, the pen preset's editor, the library, the Pen's strip or
 * the slot's choices as a kit ToolFlyout. `spot` is where the slot's panel is, or null until its
 * button is measured.
 */
function flyoutContent(
  props: HostFlyoutProps,
  spot: SlotSpot | null,
  anchor: SlotSpot | string,
): ReactNode {
  const { slot } = props;
  if (props.bulk && slot.bulk !== undefined) {
    return <BulkFlyout label={slot.bulk} spot={spot} done={props.done} close={props.close} />;
  }
  if (props.edit !== null && props.presets !== undefined) return listFlyout(props, anchor);
  if (props.library !== null) {
    return (
      <LibraryFlyout
        slot={slot}
        spot={spot}
        value={props.value}
        recent={props.library}
        pick={props.pick}
        close={props.close}
      />
    );
  }
  if (slot.presets !== true) return listFlyout(props, anchor);
  return (
    <PenStrip
      slot={slot}
      value={props.value}
      smart={props.smart}
      presets={props.presets}
      focus={props.focus}
      spot={spot}
      pick={props.pick}
      edit={props.editPreset}
      close={props.close}
    />
  );
}

/**
 * The flyout a slot opens that the kit's rail has no flyout for, beside the panel the slot sits
 * in, level with the top of that panel, found by its id until the button is measured.
 */
function HostFlyout(props: HostFlyoutProps): ReactNode {
  // Its own element, whose ref is set before its effects run (the rail wrapper's is set after).
  const own = useRef<HTMLDivElement>(null);
  const spot = useSlotSpot(own, props.slot.id);
  const anchor = spot ?? `${RAIL_ID}-tool-${props.slot.id.toLowerCase().replaceAll("_", "-")}`;
  return (
    <div ref={own} data-rail-flyout={props.slot.id}>
      {flyoutContent(props, spot, anchor)}
    </div>
  );
}

/**
 * The flyout's handlers: a pick remembers the choice, picks the slot's tool and closes the
 * flyout, or, on a slot whose choices each run their own command (More blocks), runs the chosen
 * one; Escape or Left closes it; either gives the keyboard back to the slot when the flyout had
 * it.
 */
function useFlyoutHandlers(
  props: ToolRailProps,
  open: RailSlot | undefined,
  wrapper: RefObject<HTMLDivElement | null>,
  keyboardPress: RefObject<RailKeyboard>,
): { pick: (variant: string) => void; close: (back: boolean) => void } {
  const { openFlyout, choose, run, active, flyout, preference, smartDrawing } = props;
  const lastPress = useRef<LastPress>({ id: "", at: 0 });
  const close = useCallback((back: boolean) => {
    openFlyout(null);
    if (back && open !== undefined) slotButton(wrapper.current, open.id)?.focus();
  }, [openFlyout, open, wrapper]);
  const pick = useCallback((variant: string) => {
    if (open === undefined) return;
    // The pen's presets and their editor take their own rows (#1100).
    if (pressedPreset(props, open, lastPress.current, variant)) return;
    // The library's row opens the library in the flyout's place, keeping who has the keyboard.
    if (variant === LIBRARY_ROW) {
      openFlyout({ slot: open.id, focus: flyout?.focus === true, library: true });
      return;
    }
    // Smart drawing flips the device's preference and leaves the flyout open, its word changed.
    if (variant === SMART_ROW && open.smart !== undefined) {
      preference?.(SMART_PREFERENCE, smartFlipped(smartDrawing === true));
      return;
    }
    // Bulk mode opens in the flyout's place the same way (#655).
    if (variant === BULK_ROW && open.bulk !== undefined) {
      openFlyout({ slot: open.id, focus: flyout?.focus === true, bulk: true });
      return;
    }
    // Enter on a choice of a tool that adds a block adds it at the middle of the view, as a drag
    // would drop it, keeps neither the choice nor the tool, and gives the board the keyboard (#1739).
    const added = keyboardPress.current.add ? keyboardAddCall(open, variant) : null;
    if (added !== null) {
      run(added);
      // The new block holds the keyboard, so the first key typed goes into it, never to a tool.
      close(false);
      props.focusBoard();
      return;
    }
    // A tool's slot keeps its last choice; More blocks, which picks no tool, keeps none.
    if (open.tools.length > 0) choose(open.id, variant);
    const call = open.pick === undefined ? open.press(active) : open.pick(variant);
    if (call !== null) run(call);
    close(flyout?.focus === true);
  }, [open, choose, run, active, close, flyout, preference, smartDrawing, props, keyboardPress]);
  return { pick, close };
}

/**
 * The rail's handlers for the pointer, the focus and the keys on its wrapper: the tooltip, the
 * one Tab stop each panel keeps, and the keys the kit's Toolbar leaves.
 */
function wrapperHandlers(
  props: ToolRailProps,
  hover: (id: string | null, keyboard?: boolean) => void,
  closeFlyout: (back: boolean) => void,
  keyboardPress: RefObject<RailKeyboard>,
  tooltipShown: boolean,
) {
  return {
    onPointerOver: (event: PointerEvent<HTMLDivElement>) => {
      const id = tooltipIdOf(event.target);
      if (id !== undefined) hover(id);
    },
    onPointerOut: (event: PointerEvent<HTMLDivElement>) => {
      const from = tooltipIdOf(event.target);
      if (from !== undefined && from !== tooltipIdOf(event.relatedTarget)) hover(null);
    },
    onFocus: (event: FocusEvent<HTMLDivElement>) => {
      const target = event.target;
      const toolbar = target instanceof HTMLButtonElement
        ? target.closest("[role='toolbar']")
        : null;
      if (toolbar instanceof HTMLElement && target instanceof HTMLButtonElement) {
        keepOneTabStop(toolbar, target);
      }
      // Only a focus the keyboard gave shows the tooltip at once; a click's focus does not.
      const id = tooltipIdOf(target);
      if (id !== undefined && target instanceof Element && target.matches(":focus-visible")) {
        hover(id, true);
      }
    },
    onBlur: (event: FocusEvent<HTMLDivElement>) => {
      if (tooltipIdOf(event.target) !== undefined) hover(null);
      // Undo and Redo forget where the keyboard was once it leaves them, as every small toolbar.
      const history = event.target instanceof Element
        ? event.target.closest<HTMLElement>(".nui-tool-rail__history")
        : null;
      const next = event.relatedTarget;
      if (history !== null && !(next instanceof Node && history.contains(next))) {
        forgetTabStop(history);
      }
    },
    // A press with the pointer on Undo or Redo leaves the keyboard where it was.
    onMouseDown: (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".nui-tool-rail__history") !== null) {
        keepKeyboard(event);
      }
    },
    // A click with no pointer is a key's (Enter or Space): its flyout takes the keyboard.
    onClickCapture: (event: React.MouseEvent<HTMLDivElement>) => {
      noteRailClick(keyboardPress.current, event.detail, performance.now());
    },
    // Left in a flyout closes it back to its slot, before the kit's flyout reads the key; in a
    // field (the library's search, Bulk mode's ideas) it moves the caret.
    onKeyDownCapture: (event: KeyboardEvent<HTMLDivElement>) => {
      noteRailKey(keyboardPress.current, event.key, event.repeat, performance.now());
      const target = event.target;
      if (event.key !== "ArrowLeft" || !(target instanceof Element)) return;
      if (target.closest(FLYOUT_SELECTOR) === null || target.closest("input, textarea") !== null) {
        return;
      }
      event.preventDefault();
      closeFlyout(true);
    },
    // A double click on a one-time tool's slot locks the tool its two presses picked (#175).
    onDoubleClick: (event: React.MouseEvent<HTMLDivElement>) => {
      const id = toolButton(event.target)?.dataset["tool"];
      const slot = props.slots.find((entry) => entry.id === id);
      if (slot === undefined || !slot.tools.includes(props.active)) return;
      if (!lockableTool(props.active)) return;
      props.run({ command: "app.tool.lock", input: { locked: true } });
    },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => railKeys(event, props, tooltipShown),
  };
}

/**
 * The tool rail: `active` is the tool in use, and a press runs its slot's command.
 */
export const ToolRail = memo(function ToolRail(props: ToolRailProps): ReactNode {
  const wrapper = useRef<HTMLDivElement>(null);
  const keyboardPress = useRef(newRailKeyboard());
  const translate = useTranslate();
  const { flyout, slots, openFlyout, active, chosen } = props;
  // A closed flyout stays drawn while it leaves; only a slot with choices has a flyout.
  const drawn = useFlyoutExit(flyout);
  const open = drawn.flyout === null
    ? undefined
    : slots.find((slot) => slot.id === drawn.flyout?.slot && slot.variants.length > 0);
  const { shown, hover } = useTooltip(flyout !== null);
  useHideWhenOff(shown, props.history, hover);
  const [tooltipTop, setTooltipTop] = useState<number | null>(null);
  useLayoutEffect(() => setTooltipTop(buttonMiddle(wrapper.current, shown)), [shown]);
  // After every draw each panel keeps one Tab stop: the one the keyboard was on, else its first.
  useLayoutEffect(() => {
    for (
      const toolbar of wrapper.current?.querySelectorAll<HTMLElement>("[role='toolbar']") ?? []
    ) {
      keepOneTabStop(toolbar);
    }
  });
  const { pick, close } = useFlyoutHandlers(props, open, wrapper, keyboardPress);
  const closeAway = useCallback(() => openFlyout(null), [openFlyout]);
  useCloseOutside(wrapper, flyout, closeAway);
  useFlyoutFocus(wrapper, flyout);
  const press = useCallback((id: string) => {
    const slot = slots.find((entry) => entry.id === id);
    if (slot === undefined) return;
    // Enter on a tool that adds a block adds it at the middle of the view, as a drag would drop
    // it, and leaves the tool as it was (#1739); the flyout opens with Right.
    const added = keyboardPress.current.add
      ? keyboardAddCall(slot, keptChoice(chosen, slot.id))
      : null;
    if (added !== null) {
      props.run(added);
      if (flyout !== null) openFlyout(null);
      props.focusBoard();
      return;
    }
    // More blocks runs nothing on a press: it only opens its flyout.
    const call = slot.press(active);
    if (call !== null) props.run(call);
    if (slot.variants.length === 0) return;
    // A press on the slot whose flyout is open closes it; any other opens its own.
    openFlyout(
      flyout?.slot === slot.id ? null : { slot: slot.id, focus: keyboardPress.current.pressed },
    );
  }, [props, slots, active, chosen, flyout, openFlyout]);
  const locked = props.locked === true;
  const tools = useMemo(
    () => railTools(slots, active, chosen, locked),
    [slots, active, chosen, locked, translate],
  );
  const lockAt = useLockCorner(wrapper, locked ? slotOf(slots, active)?.id ?? null : null, flyout);
  // Bulk mode is drawn by the app in the kit flyout's place (#655).
  const bulk = drawn.flyout?.bulk === true && open?.bulk !== undefined;
  const kitFlyout = bulk ? undefined : open?.kitFlyout;
  // The Pen's Smart drawing row shows On or Off once the rail can set the preference (#168).
  const smart = props.preference === undefined ? undefined : props.smartDrawing === true;
  const value = open === undefined || !Object.hasOwn(chosen, open.id) ? undefined : chosen[open.id];
  // A kind that draws its own flyout gives its sections and current item for its choice (#150),
  // the vault's brand colors first (#1708).
  const brand = useAppStore((state) => state.app?.vault?.brandColors);
  const own = open?.flyout?.(value, pageTheme(), brand);
  // The pen's presets for the tool in use, once the rail can read and change them (#1100).
  const presets: PresetView | undefined =
    open?.presets === true && props.penPresets !== undefined && props.penCommand !== undefined
      ? { presets: props.penPresets, tool: presetToolOf(value), theme: pageTheme() }
      : undefined;
  const tints = useMemo(() => slotTints(slots, active, chosen), [slots, active, chosen]);
  // The one armed indicator slides to the slot of the tool in use (fiveStars 02).
  const armed = useArmedRule(wrapper, slotOf(slots, active)?.id ?? null, slots);
  const shownSlot = slots.find((slot) => slot.id === shown);
  const shownStep = historyStepOf(shown);
  const face = shownStep !== null ? historyFace(shownStep, props.history) : shownSlot?.face(
    active,
    Object.hasOwn(chosen, shownSlot.id) ? chosen[shownSlot.id] : undefined,
  );
  const rail = useRailMenu(props);
  useMenuKeys(wrapper);
  return (
    <div
      ref={wrapper}
      className="relative flex min-h-0 flex-col"
      data-tool-rail=""
      data-flyout-closing={drawn.closing ? "" : undefined}
      data-flyout-tiles={open?.variants.some((variant) => variant.compact === true)
        ? "compact"
        : undefined}
      {...wrapperHandlers(props, hover, close, keyboardPress, shown !== null)}
      onContextMenu={rail.onContextMenu}
    >
      <Nui.ToolRail
        id={RAIL_ID}
        tools={tools}
        tool={slotOf(slots, active)?.id ?? ""}
        {...(open === undefined ? {} : { openTool: open.id })}
        {...(open === undefined || kitFlyout === undefined ? {} : {
          flyout: kitFlyout,
          flyoutSections: own === undefined ? flyoutSections(open) : withBulk(open, own.sections),
          flyoutLabel: open.face("select").label,
          ...(own !== undefined
            ? { flyoutValue: own.value }
            : value === undefined
            ? {}
            : { flyoutValue: value }),
          autoFocus: flyout?.focus === true,
        })}
        ask={false}
        more={props.readOnly !== true}
        moreLabel={translate("rail.moreTools")}
        moreOpen={props.moreOpen === true}
        onMore={() => props.run({ command: "app.tool.panel", input: {} })}
        readOnly={props.readOnly === true}
        canUndo={props.history.undo > 0}
        undoStep={railStep("undo", props.history).step}
        undoDisabledReason={railStep("undo", props.history).reason}
        canRedo={props.history.redo > 0}
        redoStep={railStep("redo", props.history).step}
        redoDisabledReason={railStep("redo", props.history).reason}
        {...historyKeys()}
        onTool={press}
        onFlyoutSelect={pick}
        onFlyoutClose={() => close(true)}
        onUndo={() => props.run({ command: "board.history.undo", input: {} })}
        onRedo={() => props.run({ command: "board.history.redo", input: {} })}
      />
      {open === undefined || kitFlyout !== undefined ? null : (
        <HostFlyout
          slot={open}
          value={value}
          focus={flyout?.focus === true}
          library={drawn.flyout?.library === true
            ? (Object.hasOwn(props.recent ?? {}, open.id) ? props.recent?.[open.id] ?? [] : [])
            : null}
          bulk={bulk}
          smart={smart}
          presets={presets}
          edit={drawn.flyout?.edit ?? null}
          editPreset={(preset) => openFlyout({ slot: open.id, focus: true, edit: preset })}
          pick={pick}
          done={(call) => {
            props.run(call);
            close(false);
            props.focusBoard();
          }}
          close={() => close(true)}
        />
      )}
      {rail.menu}
      {lockAt === null ? null : <LockDot left={lockAt.left} top={lockAt.top} />}
      {tints + armed === "" ? null : <style data-slot-tints="">{`${tints}\n${armed}`}</style>}
      {face === undefined || tooltipTop === null || open !== undefined
        ? null
        : <RailTooltip face={face} top={tooltipTop} />}
    </div>
  );
});
