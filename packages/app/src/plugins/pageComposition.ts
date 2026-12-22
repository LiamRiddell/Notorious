/**
 * @module
 * The page's side of the composition (ADR-0364): `composePage` takes the plugin packages the app
 * lists (`apps/desktop/plugins/page.ts`) once, before the first draw, and hands each part to the
 * layer that reads it: the commands to the page's registry, the handlers to `PageCommands`, the
 * block kinds to the canvas's drawings and the app's views (`kindComposition.ts`), the parts of
 * notes to the note's card and editor (`noteParts.ts`), and the board
 * parts, the board views, the menus' rows and the context toolbar's panels to the readers below.
 * Every reader follows the page's plugin host, so a part shows only while its plugin is on; a block
 * kind is joined whatever the switch, and the view lookup answers its placeholder while its plugin
 * is off.
 *
 * ```mermaid
 * flowchart LR
 *   APP["apps/desktop/plugins/page.ts"] -->|"composePage"| HERE["The page's composition"]
 *   HERE --> REGISTRY["PAGE_REGISTRY: joinPluginCommands"]
 *   HERE --> HANDLERS["PageCommands: joinPageHandlers"]
 *   HERE --> KINDS["Canvas and app tables: joinBlockKinds"]
 *   HERE --> PARTS["PluginParts over PAGE_PLUGINS"]
 *   PARTS --> CONTROLLER["BoardController: boardPart"]
 *   PARTS --> SCREEN["BoardScreen: boardViews"]
 *   PARTS --> MENU["Board menu: viewMenu"]
 *   PARTS --> EDIT["Main menu: editMenu, mainMenuView"]
 *   PARTS --> TOOLBAR["Context toolbar: toolbarPanels"]
 *   PARTS --> SIDE["Side panel: sidePanelViews"]
 *   PARTS --> LINES["Line's toolbar, menu, label editor and picker: shownLines, makeLabelEdits, makeLineDrops"]
 * ```
 */
import { useSyncExternalStore } from "react";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { joinPluginCommands } from "@notorious/commands";
import { ownedHost, releasingPart } from "./boardPartOwner.ts";
import { joinModelParts } from "@notorious/model/plugin";
import { type PluginId, PluginParts } from "@notorious/plugins";
import { PAGE_PLUGINS } from "../pagePlugins.ts";
import { commandsJoined } from "./commandsJoined.ts";
import { joinPageHandlers, PAGE_REGISTRY } from "../pageCommands/pageCommands.ts";
import type { PageEvent } from "../bridge.ts";
import type { PresenceEntry } from "../types.ts";
import type { MenuEntry } from "../overlays.tsx";
import type { PageCall } from "../toolSlots.ts";
import type {
  BoardPart,
  BoardPartHost,
  MenuRun,
  PagePlugin,
  PluginPresence,
  SidePanelViews,
  ToolbarPanels,
} from "./pagePlugin.ts";
import { joinHeaderIcons, joinOverlayGlyphs } from "@notorious/canvas";
import { iconPath } from "@notorious/ui";
import { joinBlockKinds } from "./kindComposition.ts";
import { cleanWindowParts } from "./windowParts.ts";
import { bringPluginWords, wantPluginWords } from "../language.ts";
import {
  type BoardEditor,
  type BoardEditorHost,
  gatedBoardEditor,
  NO_BOARD_EDITOR,
} from "./boardEditor.ts";
import { joinNoteParts } from "../blocks/shared/noteParts.ts";
import { ArgumentError, fallbackWhenExpected } from "@notorious/validation/errors";
import { registerSections } from "../blocks/toolbarRegistry.ts";
import {
  gatedLabelEdits,
  gatedLineDrops,
  type LabelEditHost,
  type LabelEdits,
  type LineDropHost,
  type LineDrops,
  type LinesPart,
  NO_LABEL_EDITS,
  noLineDrops,
} from "./linesPart.ts";

/**
 * The plugin packages the page was composed with, each shown while its plugin is on.
 */
const COMPOSED = new PluginParts<PagePlugin>(PAGE_PLUGINS);

// The page brings in the words of the composed plugins that are on, and a plugin's words as it is
// turned on (ADR-0401); a plugin that is off has none brought.
wantPluginWords(() =>
  COMPOSED.shown.flatMap((plugin) => plugin.words === undefined ? [] : [plugin.words.plugin])
);
COMPOSED.onChange(() => bringPluginWords());

/**
 * What a composition left out, for its test: a handler for a command its plugin does not own,
 * a second `PagePlugin` for a plugin already composed, and a block kind refused (ADR-0364
 * addendum), left to its placeholder.
 */
export interface CompositionRefusals {
  readonly handlers: readonly string[];
  readonly repeated: readonly string[];
  readonly kinds: readonly string[];
}

/**
 * Composes the page with `plugins`: their commands join the page's registry, their handlers the
 * page's runner, their block kinds the canvas's and the app's tables, and their board parts, views
 * and menu rows the readers here. A plugin composed already is left as it is, so composing twice
 * (a story, a test) changes nothing.
 */
export function composePage(plugins: readonly PagePlugin[]): CompositionRefusals {
  const handlers: string[] = [];
  const repeated: string[] = [];
  const fresh: PagePlugin[] = [];
  for (const plugin of plugins) {
    const known = [...COMPOSED.all, ...fresh].some((one) => one.plugin === plugin.plugin);
    if (known) repeated.push(plugin.plugin);
    else fresh.push(cleanWindowParts(plugin));
  }
  joinPluginCommands(PAGE_PLUGINS, PAGE_REGISTRY, fresh.map((plugin) => plugin.commands));
  // The key map is made again with the keys of the commands that joined.
  if (fresh.length > 0) commandsJoined();
  for (const plugin of fresh) {
    handlers.push(...joinPageHandlers(plugin.plugin, plugin.handlers ?? {}));
  }
  // A kind's definition joins the model before its view checks that it names it (ADR-0368); a
  // refused part leaves its kinds without one, so they are refused below by name.
  joinModelParts(fresh.flatMap((plugin) => plugin.model ?? []));
  // The block headers draw the kit's icons, which the canvas never imports (blockHeaders.ts).
  joinHeaderIcons(iconPath);
  // So do the overlay's badges, rotate arrow and quick create plus (overlayGlyphs.ts).
  joinOverlayGlyphs(iconPath);
  const kinds = joinBlockKinds(fresh);
  for (const plugin of fresh) {
    if (!linesFit(plugin)) kinds.push("connector");
  }
  joinNoteParts(
    fresh.flatMap((plugin) =>
      plugin.note === undefined ? [] : [{ plugin: plugin.plugin, note: plugin.note }]
    ),
  );
  COMPOSED.join(fresh);
  // Words already in hand (a second script that has loaded) come in for the plugins just joined.
  bringPluginWords();
  return { handlers, repeated, kinds };
}

/**
 * Every plugin package the page was composed with, whatever its state: each open board makes a
 * part of every one, so a plugin turned on mid-session finds its part ready.
 */
export function composedPlugins(): readonly PagePlugin[] {
  return COMPOSED.all;
}

/**
 * How each open board's parts stop hearing the plugins' switches, by the parts, until the board
 * closes them (`closeBoardParts`).
 */
const SWITCH_WATCHES = new WeakMap<ReadonlyMap<PluginId, BoardPart>, () => void>();

/**
 * The parts one open board keeps, one for each composed plugin that has one, by plugin. A
 * plugin whose part cannot be made is left out and handed to the page's watchdog, and the board
 * opens without it. A part whose plugin is turned off while the board is open hears it (`off`),
 * so what it shows on its own ends (ADR-0396).
 */
export function makeBoardParts(host: BoardPartHost): ReadonlyMap<PluginId, BoardPart> {
  const parts = new Map<PluginId, BoardPart>();
  for (const plugin of COMPOSED.all) {
    if (plugin.boardPart === undefined) continue;
    try {
      const owned = ownedHost(host, plugin.plugin);
      parts.set(plugin.plugin, releasingPart(plugin.boardPart(owned), owned, plugin.plugin));
    } catch (error) {
      // One plugin's part never keeps a board from opening (ADR-0319).
      reportError(error);
    }
  }
  SWITCH_WATCHES.set(parts, COMPOSED.onChange(() => switchedOff(parts)));
  return parts;
}

/**
 * Tells each part whose plugin is off now that it is; ending what it shows twice changes nothing.
 */
function switchedOff(parts: ReadonlyMap<PluginId, BoardPart>): void {
  const shown = new Set(COMPOSED.shown.map((plugin) => plugin.plugin));
  for (const [plugin, part] of parts) {
    if (part.off === undefined || shown.has(plugin)) continue;
    try {
      part.off();
    } catch (error) {
      reportError(error);
    }
  }
}

/**
 * Closes a board's parts: they stop hearing the plugins' switches, and each closes, a part that
 * throws handed to the page's watchdog while the others still close.
 */
export function closeBoardParts(parts: ReadonlyMap<PluginId, BoardPart>): void {
  SWITCH_WATCHES.get(parts)?.();
  SWITCH_WATCHES.delete(parts);
  eachBoardPart(parts, (part) => part.close());
}

/**
 * The editor one open board keeps (ADR-0389): the first composed plugin's that has one, taking no
 * key or press while its plugin is off, or `NO_BOARD_EDITOR` when none has one or it cannot be
 * made, which is handed to the page's watchdog so the board opens without it. Files dropped on
 * one of its places while its plugin is off go to `refuseDrop` (ADR-0400).
 */
export function makeBoardEditor(
  host: BoardEditorHost,
  refuseDrop?: () => void,
): BoardEditor {
  const plugin = COMPOSED.all.find((one) => one.boardEditor !== undefined);
  if (plugin?.boardEditor === undefined) return NO_BOARD_EDITOR;
  try {
    const editor = plugin.boardEditor(host);
    return gatedBoardEditor(
      editor,
      () => COMPOSED.shown.includes(plugin),
      (listener) => COMPOSED.onChange(listener),
      refuseDrop,
    );
  } catch (error) {
    // One plugin's editor never keeps a board from opening (ADR-0319).
    reportError(error);
    return NO_BOARD_EDITOR;
  }
}

/**
 * Runs `use` on each of a board's parts; a part that throws is handed to the page's watchdog and
 * the others still run, so one plugin never stops the board's presence or its closing.
 */
export function eachBoardPart(
  parts: ReadonlyMap<PluginId, BoardPart>,
  use: (part: BoardPart) => void,
): void {
  for (const part of parts.values()) {
    try {
      use(part);
    } catch (error) {
      reportError(error);
    }
  }
}

/**
 * Tells each part that blocks were drawn somewhere else or at another size (a gesture's preview, a
 * card measured): a part that reads where the blocks are on its own (`arranged`) is told so, and
 * every other hears `moved`, as every part did before the two were told apart (#2926). A part that
 * throws is handed to the watchdog. `then` is what else is done once every part is told.
 */
export function blocksArranged(
  parts: ReadonlyMap<PluginId, BoardPart>,
  then?: () => void,
): void {
  eachBoardPart(parts, (part) => {
    if (part.arranged !== undefined) part.arranged();
    else part.moved?.();
  });
  then?.();
}

/**
 * The presence fields every part of a board adds now, merged in the order the plugins were
 * composed; a part that throws adds nothing.
 */
export function boardPartsPresence(parts: ReadonlyMap<PluginId, BoardPart>): PluginPresence {
  let presence: PluginPresence = {};
  eachBoardPart(parts, (part) => {
    const fields = part.presence?.();
    if (fields !== undefined) presence = { ...presence, ...fields };
  });
  return presence;
}

/**
 * Hands an event the board does not read itself to each of its parts: false when a part reads the
 * event and its data does not fit, so the board reads itself again; a part that throws is handed
 * to the page's watchdog and counts as reading it.
 */
export function boardPartsEvent(
  parts: ReadonlyMap<PluginId, BoardPart>,
  event: PageEvent,
): boolean {
  let fits = true;
  eachBoardPart(parts, (part) => {
    if (part.event?.(event) === false) fits = false;
  });
  return fits;
}

/**
 * Escape on a board's parts: the first part that ends something it shows stops it there. True
 * when one did; a part that throws ends nothing.
 */
export function dismissBoardParts(parts: ReadonlyMap<PluginId, BoardPart>): boolean {
  for (const part of parts.values()) {
    try {
      if (part.dismiss?.() === true) return true;
    } catch (error) {
      reportError(error);
    }
  }
  return false;
}

/**
 * The plugin packages whose line part was refused when the page was composed: its toolbar
 * sections were malformed or declared one id twice differently (ADR-0397).
 */
const REFUSED_LINES = new WeakSet<PagePlugin>();

/**
 * Whether `plugin`'s line part fits: its toolbar sections are checked as a kind's are, and a part
 * that does not fit is left out, named in the composition's refused kinds as `connector`.
 */
function linesFit(plugin: PagePlugin): boolean {
  const lines = plugin.lines;
  if (lines === undefined) return true;
  try {
    registerSections([{ kind: "connector", toolbar: lines.toolbar }]);
    return true;
  } catch (error) {
    // A section that does not fit is a refusal by name; anything else is thrown on.
    const fits = fallbackWhenExpected(error, false, ArgumentError);
    if (!fits) REFUSED_LINES.add(plugin);
    return fits;
  }
}

/**
 * The first composed plugin package that hands in the line's editing view, whatever its switch.
 */
function linesPlugin(): PagePlugin | undefined {
  return COMPOSED.all.find((plugin) => plugin.lines !== undefined && !REFUSED_LINES.has(plugin));
}

/**
 * The line's editing view of the first composed plugin that has one, while that plugin is on, or
 * undefined: the line's toolbar, its menu rows and joining blocks brought close read it each time
 * they are built (ADR-0397).
 */
export function shownLines(): LinesPart | undefined {
  const plugin = linesPlugin();
  return plugin === undefined || !COMPOSED.shown.includes(plugin) ? undefined : plugin.lines;
}

/**
 * The label edit one open board keeps (ADR-0397): the line plugin's, opening nothing while its
 * plugin is off, or `NO_LABEL_EDITS` when none has one or it cannot be made, which is handed to the
 * page's watchdog so the board opens without it.
 */
export function makeLabelEdits(host: LabelEditHost): LabelEdits {
  const plugin = linesPlugin();
  if (plugin?.lines === undefined) return NO_LABEL_EDITS;
  try {
    return gatedLabelEdits(plugin.lines.labelEdits(host), () => COMPOSED.shown.includes(plugin));
  } catch (error) {
    // One plugin's editor never keeps a board from opening (ADR-0319).
    reportError(error);
    return NO_LABEL_EDITS;
  }
}

/**
 * The dropped line's picker one open board keeps (ADR-0397): the line plugin's while its plugin
 * is on, and otherwise one that lets the dropped line go, as it does when none has one or it
 * cannot be made, which is handed to the page's watchdog.
 */
export function makeLineDrops(host: LineDropHost): LineDrops {
  const off = noLineDrops(host);
  const plugin = linesPlugin();
  if (plugin?.lines === undefined) return off;
  try {
    return gatedLineDrops(plugin.lines.lineDrops(host), off, () => COMPOSED.shown.includes(plugin));
  } catch (error) {
    // One plugin's picker never keeps a board from opening (ADR-0319).
    reportError(error);
    return off;
  }
}

/**
 * The composed plugin packages whose plugin is on now, drawn again as one is turned on or off.
 */
export function useShownPlugins(): readonly PagePlugin[] {
  return useSyncExternalStore(
    (listener) => COMPOSED.onChange(listener),
    () => COMPOSED.shown,
    () => COMPOSED.shown,
  );
}

/**
 * The rows the composed plugins add to the board menu's View. Every plugin's rows are listed;
 * the menu leaves out a row whose commands are not shown, as it does its own.
 */
export function pluginViewMenuItems(): NuiMenuItem[] {
  return COMPOSED.all.flatMap((plugin) => (plugin.viewMenu ?? []).map((entry) => entry.item()));
}

/**
 * The rows the composed plugins whose plugin is on add to the main menu's Edit, each running its
 * commands through `run`.
 */
export function pluginEditMenuEntries(run: MenuRun): MenuEntry[] {
  return COMPOSED.shown.flatMap((plugin) => (plugin.editMenu ?? []).map((one) => one.entry(run)));
}

/**
 * The rows the composed plugins whose plugin is on add to the main menu's View, made now; a row
 * that cannot be made is left out and handed to the page's watchdog.
 */
export function pluginMainMenuViews(
  run: MenuRun,
): MenuEntry[] {
  return COMPOSED.shown.flatMap((plugin) =>
    (plugin.mainMenuView ?? []).flatMap((view) => {
      try {
        return [view.entry(run)];
      } catch (error) {
        reportError(error);
        return [];
      }
    })
  );
}

/**
 * The panel a shown plugin draws for the context toolbar's `action` row, or undefined while no
 * plugin that draws one is on; drawn again as a plugin is turned on or off.
 */
export function useToolbarPanel<Action extends keyof ToolbarPanels>(
  action: Action,
): ToolbarPanels[Action] | undefined {
  const plugins = useShownPlugins();
  return plugins.map((plugin) => plugin.toolbarPanels?.[action]).find((panel) =>
    panel !== undefined
  );
}

/**
 * The view a shown plugin draws in the board's side panel for `view`, or undefined while no
 * plugin that draws one is on; drawn again as a plugin is turned on or off (ADR-0378).
 */
export function useSidePanelView<View extends keyof SidePanelViews>(
  view: View,
): SidePanelViews[View] | undefined {
  const plugins = useShownPlugins();
  return plugins.map((plugin) => plugin.sidePanelViews?.[view]).find((drawn) =>
    drawn !== undefined
  );
}

/**
 * The page call a board menu row of a composed plugin makes, by the row's value, or undefined for
 * a value no plugin's row has.
 */
export function pluginMenuCall(value: string): PageCall | undefined {
  for (const plugin of COMPOSED.all) {
    for (const entry of plugin.viewMenu ?? []) {
      const call = entry.calls.get(value);
      if (call !== undefined) return call;
    }
  }
  return undefined;
}

/**
 * The rows the composed plugins whose plugin is on add to `peer`'s menu in the people bar, in
 * the order the plugins were composed (ADR-0373).
 */
export function pluginPersonRows(
  peer: PresenceEntry,
  run: (call: PageCall) => void,
): { readonly first: readonly MenuEntry[]; readonly last: readonly MenuEntry[] } {
  const first: MenuEntry[] = [];
  const last: MenuEntry[] = [];
  for (const plugin of COMPOSED.shown) {
    for (const entry of plugin.peopleMenu ?? []) {
      const rows = entry.person(peer, run);
      first.push(...rows.first);
      last.push(...rows.last);
    }
  }
  return { first, last };
}

/**
 * The rows the composed plugins whose plugin is on add to the person's own menu.
 */
export function pluginOwnRows(run: (call: PageCall) => void): MenuEntry[] {
  return COMPOSED.shown.flatMap((plugin) =>
    (plugin.peopleMenu ?? []).flatMap((entry) => entry.own(run))
  );
}

/**
 * A count that goes up each time what a plugin's people menu rows read changes, or a plugin is
 * turned on or off, so the people bar's open menu is drawn again.
 */
let peopleRowsVersion = 0;

/**
 * Hears every composed plugin's people menu rows and the plugins' switches.
 */
function hearPeopleRows(listener: () => void): () => void {
  const tell = () => {
    peopleRowsVersion += 1;
    listener();
  };
  const stops = [
    COMPOSED.onChange(tell),
    ...COMPOSED.all.flatMap((plugin) =>
      (plugin.peopleMenu ?? []).map((entry) => entry.subscribe(tell))
    ),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

/**
 * Draws the caller again when the plugins' people menu rows would change.
 */
export function usePeopleRowsVersion(): number {
  return useSyncExternalStore(hearPeopleRows, () => peopleRowsVersion, () => peopleRowsVersion);
}
