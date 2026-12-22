/**
 * @module
 * The rows a person sees follow the plugins (ADR-0357, #1560): a toolbar control, a right-click
 * row, an add prompt entry or an insert list row that runs a command of a plugin that is off, or
 * that would make a block of a kind whose plugin is off, is not drawn. The page's host
 * (`pagePlugins.ts`) is what is read, the same host the page's command registry follows, so a row
 * and its command come and go together.
 *
 * A feature held back inside a plugin that ships (ADR-0421) is read from the same host: its
 * commands are not shown, and a row, a control, a choice, a rail slot or a flyout choice whose id
 * the feature table names (`row:`, `control:`, `choice:`, `slot:`, `variant:` and the id, a
 * control's id alone or after its section's, `control:line.style/flow`) is not drawn, whatever
 * command it runs.
 *
 * Every answer is kept until the host's version changes: a list given the same array twice gets
 * the same array back, so a toolbar that compares arrays draws nothing new, and nothing here runs
 * per frame or per keystroke once the rows are built. Turning a plugin on or off changes the
 * version, and the next build of the rows reads the new set.
 *
 * ```mermaid
 * flowchart LR
 *   HOST["Page plugin host"] -->|"version"| CACHE["Answers kept per version"]
 *   ROWS["Menu rows, toolbar sections, add entries"] --> CACHE
 *   CACHE --> SHOWN["Rows of plugins that are on"]
 * ```
 */
import { type FeatureChoiceKind, kindsOf, pluginOfCommand, PLUGINS } from "@notorious/plugins";
import { ownField } from "@notorious/validation";
import { PAGE_PLUGINS, toolIsOn } from "../pagePlugins.ts";
import type { ActionTarget, MenuRow } from "./shared/contract.ts";
import type { ControlChoice, ToolbarControl, ToolbarSection } from "./shared/toolbarItem.ts";
import type { RailSlot } from "../toolSlots.ts";

/**
 * The most inputs of one row looked at for a hidden kind: a row's own limit of changes.
 */
const MAX_INPUTS_READ = 30_000;

/**
 * Whether a choice that is not a command may be offered now (ADR-0421): no feature held back
 * names it as `kind:id` (`outline:cylinder`, `row:flip.horizontal`).
 */
export function featureChoiceIsOn(kind: FeatureChoiceKind, id: string): boolean {
  return PAGE_PLUGINS.isChoiceOn(`${kind}:${id}`);
}

/**
 * Whether a choice that names its held feature on its declaration may be offered: it names none,
 * or the feature is on (ADR-0421).
 */
function declaredFeatureIsOn(feature: string | undefined): boolean {
  return feature === undefined || PAGE_PLUGINS.isFeatureOn(feature);
}

/**
 * Whether blocks of a kind may be made and shown now: a kind no plugin owns always may, and one
 * whose plugin is off or runs below the open vault's floor (ADR-0408 §2) never is: its blocks
 * are read-only placeholders and nothing makes a new one.
 */
export function kindIsShown(kind: unknown): boolean {
  return PAGE_PLUGINS.isKindEnabled(kind) && !PAGE_PLUGINS.isKindOutdated(kind);
}

/**
 * Whether a command's input names a block kind whose plugin is off: its own `kind` (a convert)
 * or its `block`'s (an add), each read as an own field, so a getter or a prototype name reads as
 * nothing.
 */
function namesHiddenKind(input: unknown): boolean {
  const own = ownField(input, "kind");
  const block = ownField(ownField(input, "block"), "kind");
  return (typeof own === "string" && !kindIsShown(own)) ||
    (typeof block === "string" && !kindIsShown(block));
}

/**
 * Whether some plugin that owns a block kind is off, kept until the host's version changes.
 */
const KIND_HIDING = { version: Number.NaN, hidden: false };

/**
 * Whether a block of some kind is hidden now: a plugin that owns a kind is off.
 */
function anyKindHidden(): boolean {
  const version = PAGE_PLUGINS.version;
  if (KIND_HIDING.version === version) return KIND_HIDING.hidden;
  KIND_HIDING.version = version;
  KIND_HIDING.hidden = PLUGINS.some((plugin) =>
    kindsOf(plugin.id).length > 0 && !PAGE_PLUGINS.isEnabled(plugin.id)
  );
  return KIND_HIDING.hidden;
}

/**
 * Whether any of a row's inputs names a block kind whose plugin is off (#1635). An input is read
 * through `ownField` only when it has an own `kind` or `block` field, and the kinds found are asked
 * of the host once each, so a row over 10,000 blocks that names no kind (a lock, a collapse, a
 * flip) costs two own-field checks per block and no registry lookup, and one that does costs one
 * lookup per kind, never one per block.
 */
function inputsNameHiddenKind(inputs: readonly unknown[]): boolean {
  const kinds = new Set<unknown>();
  const end = Math.min(inputs.length, MAX_INPUTS_READ);
  for (let at = 0; at < end; at++) {
    const input = inputs[at];
    if (typeof input !== "object" || input === null) continue;
    // `Object.hasOwn` runs no getter and reads no prototype name.
    if (Object.hasOwn(input, "kind")) kinds.add(ownField(input, "kind"));
    if (Object.hasOwn(input, "block")) kinds.add(ownField(ownField(input, "block"), "kind"));
  }
  for (const kind of kinds) {
    if (typeof kind === "string" && !kindIsShown(kind)) return true;
  }
  return false;
}

/**
 * Whether a command may be offered now: no plugin owns it or its plugin is on, it sets no tool of
 * a plugin that is off, and its input makes no block of a hidden kind.
 */
export function commandIsShown(name: unknown, input: unknown = undefined): boolean {
  if (typeof name !== "string") return false;
  const owner = pluginOfCommand(name);
  if (owner !== undefined && !PAGE_PLUGINS.isEnabled(owner)) return false;
  // A command a feature held back owns is not registered (ADR-0421).
  if (!PAGE_PLUGINS.isCommandFeatureOn(name)) return false;
  if (name === "app.tool.set" && !toolIsOn(ownField(input, "tool"))) return false;
  // A picture or a PDF export is the export extras plugin's; every other export is core.
  const format = ownField(input, "format");
  if ((format === "png" || format === "pdf") && !PAGE_PLUGINS.isEnabled("exportExtras")) {
    return false;
  }
  return !namesHiddenKind(input);
}

/**
 * Whether what a row does may be offered: a command (or each of its inputs), a board menu add of
 * a kind, or an edit, which every plugin's state allows. A submenu is judged by its rows.
 */
function actionIsShown(does: ActionTarget): boolean {
  if ("view" in does) return kindIsShown(does.kind);
  if ("edit" in does || "items" in does) return true;
  if ("each" in does) return commandIsShown(does.command) && !eachNamesHiddenKind(does);
  return commandIsShown(does.command, does.input);
}

/**
 * Whether a row that runs its command once per input names a hidden kind in an input (#1635).
 * Nothing is read while no kind is hidden. Inputs made when first read, as a reaction row's are,
 * are an accessor rather than an own value, and are read as nothing, as every getter is here:
 * reading them would build tens of thousands of inputs for a menu that is only looked at.
 */
function eachNamesHiddenKind(does: object): boolean {
  if (!anyKindHidden()) return false;
  const inputs = ownField(does, "each");
  return Array.isArray(inputs) && inputsNameHiddenKind(inputs);
}

/**
 * One row as it is shown: null when it is hidden, and a submenu with its hidden rows taken out,
 * or null when it had rows and none is left.
 */
function shownRow(row: MenuRow): MenuRow | null {
  if (!featureChoiceIsOn("row", row.id)) return null;
  const does = row.does;
  if (!("items" in does)) return actionIsShown(does) ? row : null;
  const items = shownRows(does.items);
  // A submenu filled when it opens has no rows yet, and stays; one emptied by the plugins goes.
  if (items.length === 0 && does.items.length > 0) return null;
  return items === does.items ? row : { ...row, does: { items } };
}

/**
 * Answers kept per list until the host's version changes.
 */
class KeptAnswers<T extends object> {
  readonly #kept = new WeakMap<T, { readonly version: number; readonly value: T }>();

  /**
   * The kept answer for `list`, or `make`'s, kept for this version.
   */
  of(list: T, make: (list: T) => T): T {
    const version = PAGE_PLUGINS.version;
    const kept = this.#kept.get(list);
    if (kept !== undefined && kept.version === version) return kept.value;
    const value = make(list);
    this.#kept.set(list, { version, value });
    return value;
  }
}

const ROWS = new KeptAnswers<readonly MenuRow[]>();
const SECTIONS = new KeptAnswers<readonly ToolbarSection[]>();
const SLOTS = new KeptAnswers<readonly RailSlot[]>();
const CONTROLS = new WeakMap<ToolbarControl, { readonly version: number; readonly on: boolean }>();

/**
 * The rows of `rows` that may be offered now, the same array when none is hidden.
 */
export function shownRows(rows: readonly MenuRow[]): readonly MenuRow[] {
  return ROWS.of(rows, (list) => {
    const shown = list.flatMap((row) => shownRow(row) ?? []);
    return shown.length === list.length && shown.every((row, at) => row === list[at])
      ? list
      : shown;
  });
}

/**
 * A menu's groups with their hidden rows taken out, and a group left empty dropped.
 */
export function shownMenuSections(
  sections: readonly (readonly MenuRow[])[],
): readonly (readonly MenuRow[])[] {
  return sections.map(shownRows).filter((rows) => rows.length > 0);
}

/**
 * Whether a menu control's choice may be offered: its command, and the kind it makes.
 */
function choiceIsShown(choice: ControlChoice): boolean {
  return featureChoiceIsOn("choice", choice.id) && declaredFeatureIsOn(choice.feature) &&
    commandIsShown(choice.command) &&
    (choice.makes === undefined || kindIsShown(choice.makes));
}

/**
 * A toolbar control as it is shown: null when it is hidden, and a menu with its hidden choices
 * taken out, or null when none is left. Tags are the tags plugin's whatever the kind.
 */
export function shownControl(control: ToolbarControl): ToolbarControl | null {
  if (!featureChoiceIsOn("control", control.id)) return null;
  const action = control.action;
  if ("tags" in action) return PAGE_PLUGINS.isEnabled("tags") ? control : null;
  if ("markColor" in action) return commandIsShown(action.markColor.command) ? control : null;
  if ("edit" in action || "style" in action || "popover" in action) return control;
  if ("choices" in action) {
    const choices = action.choices.filter(choiceIsShown);
    if (choices.length === action.choices.length) return control;
    // A menu emptied by the plugins goes; one that holds no choices of its own stays as it is.
    if (choices.length === 0) return null;
    return { ...control, action: { ...action, choices } };
  }
  const on = commandIsShown(action.command) &&
    (action.whenOn === undefined || commandIsShown(action.whenOn.command));
  return on ? control : null;
}

/**
 * The toolbar sections of `sections` with their hidden controls taken out, a section left with
 * none dropped; the same array when nothing is hidden.
 */
export function shownSections(sections: readonly ToolbarSection[]): readonly ToolbarSection[] {
  return SECTIONS.of(sections, (list) => {
    let changed = false;
    const shown = list.flatMap((section): ToolbarSection[] => {
      // A control id is unique within its section, so a held one may name its section too.
      const controls = section.controls.flatMap((control) =>
        featureChoiceIsOn("control", `${section.id}/${control.id}`)
          ? shownControl(control) ?? []
          : []
      );
      const same = controls.length === section.controls.length &&
        controls.every((control, at) => control === section.controls[at]);
      if (same) return [section];
      changed = true;
      return controls.length === 0 ? [] : [{ ...section, controls }];
    });
    return changed ? shown : list;
  });
}

/**
 * Whether a toolbar control is shown at all, kept per control until the host's version changes,
 * for the sections the bar composes itself (reactions, comments) on every selection change.
 */
export function controlIsShown(control: ToolbarControl): boolean {
  const version = PAGE_PLUGINS.version;
  const kept = CONTROLS.get(control);
  if (kept !== undefined && kept.version === version) return kept.on;
  const on = shownControl(control) !== null;
  CONTROLS.set(control, { version, on });
  return on;
}

/**
 * Whether a control the bar composed itself may be offered: the control, and what it does, a
 * submenu judged by its rows (#1546). The reaction picker's control names no choices of its own,
 * so only its rows, each the presence plugin's `board.block.react`, say it is hidden.
 */
export function composedControlIsShown(control: ToolbarControl, does: ActionTarget): boolean {
  return controlIsShown(control) && shownRow({ id: control.id, label: "", does }) !== null;
}

/**
 * One rail slot as it is shown: null when a tool of it is hidden, and its flyout's choices that
 * run a hidden command taken out (More blocks' New sub board), or null when a flyout of choices
 * is left with none.
 */
function shownSlot(slot: RailSlot): RailSlot | null {
  if (!slot.tools.every(toolIsOn) || !featureChoiceIsOn("slot", slot.id)) return null;
  const pick = slot.pick;
  const variants = slot.variants.filter((variant) => {
    if (!featureChoiceIsOn("variant", variant.id) || !declaredFeatureIsOn(variant.feature)) {
      return false;
    }
    const call = pick?.(variant.id) ?? null;
    return call === null || commandIsShown(call.command, call.input);
  });
  if (variants.length === slot.variants.length) return slot;
  return variants.length === 0 ? null : Object.freeze({ ...slot, variants });
}

/**
 * The rail's slots that are shown now, the same array when none is hidden.
 */
export function shownSlots(slots: readonly RailSlot[]): readonly RailSlot[] {
  return SLOTS.of(slots, (list) => {
    const shown = list.flatMap((slot) => shownSlot(slot) ?? []);
    return shown.length === list.length && shown.every((slot, at) => slot === list[at])
      ? list
      : shown;
  });
}
