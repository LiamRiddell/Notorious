/**
 * @module
 * A board's screen for the keyboard and command tests: a `BoardPort` that records, as text, what
 * each command asks of it, with the state the tests set (the selection, a gesture under way, an
 * edit open, a sticky that types). A run of presses sees what the presses before it left: Escape
 * stops the gesture, then returns to Select, then clears the selection.
 */
import type { Tool } from "@notorious/canvas";
import { GROUP } from "@notorious/model/blocks";
import { CONNECTOR_KIND, type SelectionItem, type SelectionSource } from "@notorious/commands";
import type { BoardPort } from "../src/pageCommands/pageCommandTypes.ts";
import type { BoardPart } from "../src/plugins/pagePlugin.ts";
import type { NavActions } from "../src/navigation.ts";
import type { SettingsNavigation } from "../src/settingsNavigation.ts";
import { railLayoutActions } from "../src/railLayoutActions.ts";

/**
 * The state a recording port starts from.
 */
export interface PortState {
  selection?: readonly string[];
  connectors?: readonly string[];
  busy?: boolean;
  /**
   * Whether a held arrow nudge is showing (#1398).
   */
  nudging?: boolean;
  editing?: boolean;
  typing?: boolean;
  tool?: Tool;
  toolLocked?: boolean;
  overlay?: boolean;
  peek?: boolean;
  gridVisible?: boolean;
  wheelChoice?: "pans" | "zooms";
  minimapVisible?: boolean;
  layersOpen?: boolean;
  commentsShown?: boolean;
  /**
   * Whether the find bar is open (#210).
   */
  findOpen?: boolean;
  framesOpen?: boolean;
  /**
   * The pinned tools of the rail (#207), the default when absent; and whether all chrome is hidden.
   */
  railPinned?: readonly string[];
  toolsPanelOpen?: boolean;
  chromeHidden?: boolean;
  /**
   * The frames `showFrame` knows, by id; none when absent.
   */
  frames?: readonly string[];
  sidePanel?: "activity" | "history" | null;
  pastIndex?: number | null;
  canGoBack?: boolean;
  /**
   * Whether the board has a start view.
   */
  startView?: boolean;
  /**
   * The board link cards whose board can be opened.
   */
  openable?: readonly string[];
  /**
   * The notes on the board, n1 to n3 when not given, which the selection commands read.
   */
  notes?: readonly string[];
  /**
   * The connectors on the board, c1 and c2 when not given.
   */
  lines?: readonly string[];
  /**
   * The blocks each line joins, by line id; a line named nowhere here joins none.
   */
  lineEnds?: Readonly<Record<string, readonly string[]>>;
  /**
   * Groups on the board, each with the notes or groups it holds directly (#189); none when not
   * given.
   */
  groups?: Readonly<Record<string, readonly string[]>>;
}

/**
 * A recording port and its log.
 */
export interface RecordingPort {
  readonly port: BoardPort;
  readonly log: string[];
  /**
   * The browser clipboard keys the dispatcher left to the page and named (#129).
   */
  readonly clipboardKeys: string[];
  readonly state: PortState;
}

/**
 * Going to the start view, logged, and the rectangle on screen the port reports.
 */
function startViewParts(log: string[]): Pick<BoardPort, "goToStartView" | "visibleRect"> {
  return {
    goToStartView: () => void log.push("start view"),
    visibleRect: () => ({ x: 10, y: 20, w: 1000, h: 500 }),
  };
}

/**
 * What the port does to the selection, each written to `log`.
 */
function selectionActions(
  log: string[],
): Pick<
  BoardPort,
  | "removeSelection"
  | "unwrapSelection"
  | "selectionEdits"
  | "toggleLock"
  | "stepFontSize"
  | "formatText"
  | "colorText"
  | "editTextLink"
  | "pastePlainText"
  | "listText"
  | "markdownText"
  | "frameSelection"
  | "selectContents"
  | "collapseSelection"
  | "collapseInFrame"
  | "duplicate"
  | "nudge"
> {
  return {
    removeSelection: () => void log.push("remove"),
    unwrapSelection: () => void log.push("unwrap"),
    // A plugin's edits to the selection, each call logged as its command and its input's values
    // ("align left"), as the arranging plugin's stand-ins write them (arrangingStandIns.ts).
    selectionEdits: {
      unlocked: () => ({ free: [], locked: 0 }),
      changeable: () => [],
      write: (calls) => {
        for (const call of calls) {
          log.push([call.command, ...Object.values(call.input).map(String)].join(" "));
        }
        return Promise.resolve({ changed: true });
      },
      lockedHint: () => "locked",
    },
    toggleLock: () => void log.push("lock"),
    stepFontSize: (step) => void log.push(`font size ${step}`),
    formatText: (mark) => void log.push(`format ${mark}`),
    colorText: (mark, value) => void log.push(`color ${mark} ${value ?? "none"}`),
    editTextLink: () => void log.push("link"),
    pastePlainText: () => void log.push("paste plain"),
    listText: (list) => void log.push(`list ${list}`),
    markdownText: (format) => void log.push(`markdown ${format}`),
    frameSelection: () => void log.push("frame"),
    selectContents: () => void log.push("contents"),
    collapseSelection: (mode) => void log.push(`collapse ${mode}`),
    collapseInFrame: () => void log.push("collapse in frame"),
    duplicate: (direction, repeat) =>
      void log.push(`duplicate ${direction ?? "free"}${repeat ? " repeat" : ""}`),
    // A key's nudge names the key held, and its repeats say so (#1398).
    nudge: (dx, dy, held) => {
      const key = held === undefined ? "" : ` held ${held.key}${held.repeat ? " repeat" : ""}`;
      log.push(`nudge ${dx} ${dy}${key}`);
    },
  };
}

/**
 * Stepping back from an open menu or a peek, logged: each answers whether one was open.
 */
function overlayParts(
  state: PortState,
  log: string[],
): Pick<BoardPort, "closeOverlay" | "closePeek"> {
  return {
    closeOverlay: () => {
      const open = state.overlay === true;
      if (open) log.push("close overlay");
      state.overlay = false;
      return open;
    },
    closePeek: () => {
      const open = state.peek === true;
      if (open) log.push("close peek");
      state.peek = false;
      return open;
    },
  };
}

/**
 * The find bar's steps, logged: it opens, steps, selects and closes as the state says.
 */
function findParts(state: PortState, log: string[]): BoardPort["find"] {
  // Each step logs itself and moves the open flag the way the real bar does.
  return {
    get isOpen() {
      return state.findOpen === true;
    },
    open: (query, replacing) => {
      state.findOpen = true;
      const rows = replacing === true ? " replacing" : "";
      log.push(query === undefined ? `find open${rows}` : `find open ${query}${rows}`);
    },
    set: (query, filter, options) => {
      state.findOpen = true;
      const given = Object.entries(options ?? {}).filter(([, value]) => value !== undefined);
      const more = given.length === 0
        ? ""
        : ` ${given.map(([name, value]) => `${name}=${String(value)}`).join(" ")}`;
      log.push(`find set ${query} ${filter}${more}`);
    },
    replace: (all) => {
      log.push(all ? "find replace all" : "find replace");
      return Promise.resolve();
    },
    next: () => void log.push("find next"),
    previous: () => void log.push("find previous"),
    selectAll: () => {
      state.findOpen = false;
      log.push("find select all");
    },
    close: () => {
      const was = state.findOpen === true;
      state.findOpen = false;
      if (was) log.push("find close");
      return was;
    },
  };
}

/**
 * The presence plugin's part as a recording board keeps it: the stand-ins of its keyed commands
 * (`presenceStandIns.ts`) tell it what they were asked, and it logs that.
 */
export class PresenceRecorder implements BoardPart {
  readonly #log: string[];

  constructor(log: string[]) {
    this.#log = log;
  }

  /**
   * Logs what a stand-in was asked.
   */
  record(line: string): void {
    this.#log.push(line);
  }

  close(): void {}
}

/**
 * The AI agent plugin's part as a recording board keeps it: the stand-ins of its chat view commands
 * (`aiAgentStandIns.ts`) ask it, and each toggle, open and send is logged.
 */
export class ChatRecorder implements BoardPart {
  readonly #log: string[];

  constructor(log: string[]) {
    this.#log = log;
  }

  /**
   * Toggles the chat.
   */
  toggle(): void {
    this.#log.push("chat toggle");
  }

  /**
   * Opens the chat in `shape`, or its default.
   */
  open(shape: string): void {
    this.#log.push(`chat open ${shape}`);
  }

  /**
   * Sends `text` through the chat.
   */
  send(text: string): void {
    this.#log.push(`chat send ${text}`);
  }

  close(): void {}
}

/**
 * Moving the view by pixels and centering it on a board point, logged. No part is composed here,
 * so the person's own move reaches none and Escape finds none to let go of; a plugin's own tests
 * give its part (ADR-0364).
 */
function viewMoves(
  log: string[],
): Pick<
  BoardPort,
  | "panBy"
  | "centerOn"
  | "showBlocks"
  | "copyLink"
  | "copyId"
  | "goTo"
  | "editLink"
  | "followLink"
  | "playEmbed"
  | "stopEmbed"
  | "openAddress"
  | "personMoved"
  | "dismissParts"
  | "part"
> {
  const presence = new PresenceRecorder(log);
  const chat = new ChatRecorder(log);
  return {
    // No plugin package is composed here; a plugin's own tests give its part (ADR-0364). The
    // presence and AI agent plugins' stand-ins log through recorders (`presenceStandIns.ts`,
    // `aiAgentStandIns.ts`).
    part: (plugin) => plugin === "presence" ? presence : plugin === "aiAgent" ? chat : undefined,
    // No part hears the person's own move here; a test that counts it gives its own.
    personMoved: () => {},
    // The plugins' parts end nothing on Escape here: the port keeps no board parts.
    dismissParts: () => false,
    panBy: (dx, dy) => void log.push(`pan ${dx} ${dy}`),
    showBlocks: (ids) => void log.push(`show ${ids.join(" ")}`),
    copyLink: (ids) => log.push(ids === undefined ? "copy link" : `copy link ${ids.join(",")}`) > 0,
    copyId: () => log.push("copy id") > 0,
    goTo: (board, blocks) => log.push(`go to ${board} ${blocks.join(",")}`) > 0,
    editLink: () => log.push("edit link") > 0,
    openAddress: (href) => log.push(`open ${href}`) > 0,
    followLink: (block) => log.push(`follow ${block}`) > 0,
    playEmbed: (block) => log.push(`play ${block}`) > 0,
    stopEmbed: () => log.push("stop playing") > 0,
    centerOn: (point) => void log.push(`center ${point.x} ${point.y}`),
  };
}

/**
 * Undo and redo, and the keyboard shortcuts opened, logged.
 */
function historyAndHelp(
  log: string[],
): Pick<BoardPort, "history" | "openShortcuts" | "toggleShortcuts"> {
  return {
    history: (step) => void log.push(step),
    openShortcuts: () => void log.push("shortcuts"),
    toggleShortcuts: () => void log.push("shortcuts toggled"),
  };
}

/**
 * The tools a recording board's rail has: Select and Hand, a sticky, a frame and the line.
 */
export const RECORDED_TOOLS: readonly string[] = ["select", "sticky", "frame", "line"];

/**
 * The tools of the recording rail's slots that are not named for their slot.
 */
const RECORDED_SLOT_TOOLS: ReadonlyMap<string, readonly string[]> = new Map([
  ["select", ["select", "hand"]],
  ["line", ["connect"]],
]);

/**
 * The rail's layout over the real operations, kept in memory, with each change logged.
 */
function recordedLayout(state: PortState, log: string[]): BoardPort["railLayout"] {
  const kept = new Map<string, string>();
  const actions = railLayoutActions({
    slotIds: () => RECORDED_TOOLS,
    // Each slot's tools, the first the one its number key picks (fiveStars 02).
    toolsOf: (id) => RECORDED_SLOT_TOOLS.get(id) ?? [id],
    storage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
    },
    layout: () => state.railPinned ?? null,
    setLayout: (layout) => {
      state.railPinned = layout;
      log.push(`rail ${layout.join(",")}`);
    },
    panelOpen: () => state.toolsPanelOpen === true,
    setPanelOpen: (open) => {
      state.toolsPanelOpen = open;
      log.push(`tools panel ${open ? "open" : "closed"}`);
    },
  });
  return actions;
}

/**
 * The Layers panel opened and closed, the active layer chosen and the selection moved, logged.
 */
function layerParts(
  log: string[],
  state: PortState,
): Pick<
  BoardPort,
  | "setLayersOpen"
  | "setSidePanel"
  | "viewPast"
  | "setActiveLayer"
  | "moveToLayer"
  | "setFramesOpen"
  | "setFramesView"
  | "showFrame"
  | "stepFrame"
  | "addFrameAfter"
  | "railLayout"
  | "setChromeHidden"
> {
  return {
    setFramesOpen: (open) => {
      state.framesOpen = open;
      log.push(`frames ${open ? "open" : "closed"}`);
    },
    setFramesView: (view) => {
      log.push(`frames as ${view}`);
    },
    showFrame: (id) => {
      const known = state.frames?.includes(id) === true;
      log.push(`show frame ${id}${known ? "" : " refused"}`);
      return known;
    },
    stepFrame: (step) => void log.push(`frame ${step === 1 ? "next" : "previous"}`),
    addFrameAfter: (id) => void log.push(`add frame after ${id}`),
    railLayout: recordedLayout(state, log),
    setChromeHidden: (hidden) => {
      state.chromeHidden = hidden;
      log.push(`chrome ${hidden ? "hidden" : "shown"}`);
    },
    setSidePanel: (view) => {
      state.sidePanel = view;
      log.push(`panel ${view ?? "closed"}`);
    },
    viewPast: (index) => {
      state.pastIndex = index;
      log.push(`past ${index ?? "now"}`);
    },
    setLayersOpen: (open) => {
      state.layersOpen = open;
      log.push(`layers ${open ? "open" : "closed"}`);
    },
    setActiveLayer: (name) => void log.push(`active layer ${name}`),
    moveToLayer: (name) => void log.push(`move to layer ${name}`),
  };
}

/**
 * The comment pins shown or hidden, logged (#209): picking the Comment tool shows them.
 */
function commentParts(log: string[], state: PortState): Pick<BoardPort, "setCommentsShown"> {
  return {
    setCommentsShown: (shown) => {
      state.commentsShown = shown;
      log.push(`comments ${shown ? "shown" : "hidden"}`);
    },
  };
}

/**
 * Copy, cut and paste logged, and the browser's clipboard keys the dispatcher named kept apart.
 */
function clipboardParts(
  log: string[],
  clipboardKeys: string[],
): Pick<
  BoardPort,
  | "copy"
  | "paste"
  | "pasteInPlace"
  | "addBlock"
  | "bulkStickies"
  | "copyImage"
  | "clipboardKey"
  | "copyStyle"
  | "pasteStyle"
  | "savePreset"
  | "applyPreset"
  | "resetDefaultStyle"
  | "setDefaultLine"
> {
  return {
    copy: (cut) => void log.push(cut ? "cut" : "copy"),
    copyStyle: () => (log.push("copy style"), true),
    pasteStyle: () => (log.push("paste style"), true),
    savePreset: () => (log.push("save preset"), true),
    applyPreset: (id) => (log.push(`apply preset ${id}`), true),
    resetDefaultStyle: () => (log.push("reset default style"), true),
    setDefaultLine: () => (log.push("set line default"), true),
    paste: (at) => void log.push(at === undefined ? "paste" : `paste ${at.x} ${at.y}`),
    pasteInPlace: () => void log.push("paste in place"),
    addBlock: (kind, at, variant) =>
      void log.push(
        [`add ${kind}`, ...(at === undefined ? [] : [`${at.x} ${at.y}`]), ...(variant ?? [])]
          .join(" "),
      ),
    bulkStickies: (text) => void log.push(`bulk ${JSON.stringify(text)}`),
    copyImage: (theme) => void log.push(theme === undefined ? "copy image" : `copy image ${theme}`),
    clipboardKey: (command) => void clipboardKeys.push(command),
  };
}

/**
 * The board link actions, logged, opening the blocks `state` names as openable.
 */
function linkParts(state: PortState, log: string[]): BoardPort["links"] {
  return {
    canOpen: (block) => state.openable?.includes(block) === true,
    open: (block) => void log.push(`open link ${block}`),
    openInWindow: (block) => void log.push(`open link window ${block}`),
    newSubBoard: (at) => {
      log.push(at === null ? "new sub board" : `new sub board ${at.x} ${at.y}`);
      return Promise.resolve();
    },
    pick: (pick) => {
      if ("block" in pick) log.push(`change link ${pick.block}`);
      else log.push(pick.at === null ? "link board" : `link board ${pick.at.x} ${pick.at.y}`);
    },
    // Each step after the picker is logged and answered at once.
    chosen: (_, document) => {
      log.push(`chosen ${document}`);
      return Promise.resolve();
    },
    fresh: () => {
      log.push("fresh");
      return Promise.resolve();
    },
    restore: (block) => {
      log.push(`restore link ${block}`);
      return Promise.resolve();
    },
    rename: (block, name) => {
      log.push(`rename link ${block} ${name}`);
      return Promise.resolve();
    },
  };
}

/**
 * The tool requests, logged, keeping the tool and its lock in `state`.
 */
function toolParts(state: PortState, log: string[]): Pick<BoardPort, "setTool" | "lockTool"> {
  return {
    setTool: (tool, variant, locked) => {
      state.tool = tool;
      state.toolLocked = locked === true;
      const words = [`tool ${tool}`, ...(variant === undefined ? [] : [variant])];
      log.push([...words, ...(locked === true ? ["locked"] : [])].join(" "));
    },
    lockTool: (locked) => {
      state.toolLocked = locked;
      log.push(locked ? "lock" : "unlock");
    },
  };
}

/**
 * Stopping a gesture and choosing blocks or connectors, logged, keeping the choice in `state`.
 */
function selectionParts(
  state: PortState,
  log: string[],
): Pick<BoardPort, "cancelGesture" | "select" | "selectConnectors"> {
  return {
    cancelGesture: () => {
      const stopped = state.busy === true || state.nudging === true;
      log.push("cancel");
      state.busy = false;
      state.nudging = false;
      return stopped;
    },
    select: (ids) => {
      state.selection = ids;
      log.push(`select ${ids.length}`);
    },
    selectConnectors: (ids) => {
      state.connectors = ids;
      log.push(`select connectors ${ids.length}`);
    },
  };
}

/**
 * The grid, snapping and minimap setters, logged, keeping what they show in `state`.
 */
function gridParts(
  state: PortState,
  log: string[],
): Pick<
  BoardPort,
  | "setSnapToGrid"
  | "setConnectorPreviewStyle"
  | "setGridVisible"
  | "setGridStyle"
  | "setMinimapVisible"
  | "setWheelChoice"
> {
  return {
    setSnapToGrid: (on) => void log.push(`snap ${on}`),
    setConnectorPreviewStyle: (style) => void log.push(`preview style ${JSON.stringify(style)}`),
    setGridVisible: (visible) => {
      state.gridVisible = visible;
      log.push(`grid ${visible}`);
    },
    setGridStyle: (style) => {
      state.gridVisible = style !== "none";
      log.push(`grid style ${style}`);
    },
    setMinimapVisible: (visible) => {
      state.minimapVisible = visible;
      log.push(`minimap ${visible}`);
    },
    setWheelChoice: (choice) => {
      state.wheelChoice = choice;
      log.push(`wheel ${choice}`);
    },
  };
}

/**
 * The port's image actions (ADR-0124), each recorded as text.
 */
function imageParts(log: string[]): BoardPort["images"] {
  return {
    crop: (block) => void log.push(`crop ${block}`),
    replace: (block) => void log.push(`replace ${block}`),
    replaceFromClipboard: () => void log.push("replace from clipboard"),
    save: (block) => void log.push(`save picture ${block}`),
    copyPicture: (block) => void log.push(`copy picture ${block}`),
    altText: (block) => void log.push(`alt text ${block}`),
  };
}

/**
 * The settings commands, each writing what it was asked to `log`.
 */
function settingsParts(log: string[]): SettingsNavigation {
  return {
    open: (section, setting) => void log.push(`settings open ${section ?? "-"} ${setting ?? "-"}`),
    find: (query) => void log.push(`settings find ${query}`),
  };
}

/**
 * The navigation actions, each writing what it was asked to `log`.
 */
function navParts(log: string[]): NavActions {
  return {
    go: (level) => void log.push(`go ${level}`),
    switch: (kind, id) => {
      log.push(`switch ${kind} ${id}`);
      return Promise.resolve();
    },
    open: (column, query) => void log.push(`go to panel ${column ?? "-"} ${query ?? "-"}`),
    panel: (open) => void log.push(`panel ${open ?? "toggle"}`),
    newBoard: () => {
      log.push("new board");
      return Promise.resolve();
    },
    newProject: () => void log.push("new project"),
    newVault: () => void log.push("new vault"),
    openVault: () => void log.push("open vault"),
    newWindow: (vault) => {
      log.push(`new window ${vault ?? "-"}`);
      return Promise.resolve();
    },
  };
}

/**
 * A port that records each request as text, starting from `start`.
 */
export function recordingPort(start: PortState = {}): RecordingPort {
  const log: string[] = [];
  const clipboardKeys: string[] = [];
  const state: PortState = { selection: ["n1"], tool: "select", ...start };
  // Each request is logged as text; the state it changes is kept, so later presses see it.
  const port: BoardPort = {
    get selection() {
      return state.selection ?? [];
    },
    get busy() {
      return state.busy === true;
    },
    get nudging() {
      return state.nudging === true;
    },
    get chromeHidden() {
      return state.chromeHidden === true;
    },
    get editing() {
      return state.editing === true;
    },
    get tool() {
      return state.tool ?? "select";
    },
    get toolLocked() {
      return state.toolLocked === true;
    },
    focusToolbar: () => log.push("toolbar") > 0,
    eyedropper: (field) => log.push(`eyedropper ${field}`) > 0,
    cycleRegion: (direction) => log.push(`region ${direction}`) > 0,
    ...toolParts(state, log),
    ...overlayParts(state, log),
    ...selectionParts(state, log),
    get connectorSelection() {
      return state.connectors ?? [];
    },
    selectionSource: () => boardOf(state),
    // No blocks are drawn: the groups plugin's stand-ins read none (groupsStandIns.ts).
    drawn: { block: () => undefined, blocks: () => [] },
    say: (message) => void log.push(`say ${message}`),
    describeLine: (id) => `Line ${id}`,
    ...selectionActions(log),
    edit: (id) => log.push(`edit ${id}`) > 0,
    rename: (id) => log.push(`rename ${id}`) > 0,
    editLineLabel: (add) => log.push(`label ${add}`) > 0,
    canTypeInto: () => state.typing === true,
    typeInto: (text) => log.push(`type ${text}`) > 0,
    viewport: () => ({ width: 1000, height: 500 }),
    zoomStep: (direction, anchor) =>
      void log.push(anchor === "pointer" ? direction : `${direction} ${JSON.stringify(anchor)}`),
    zoomTo: (zoom) => void log.push(`zoom ${zoom}`),
    fit: (selection) => void log.push(selection ? "fit selection" : "fit all"),
    hasStartView: state.startView === true,
    ...startViewParts(log),
    ...historyAndHelp(log),
    get framesOpen() {
      return state.framesOpen === true;
    },
    get layersOpen() {
      return state.layersOpen === true;
    },
    get sidePanel() {
      return state.sidePanel ?? null;
    },
    get pastIndex() {
      return state.pastIndex ?? null;
    },
    ...layerParts(log, state),
    get commentsShown() {
      return state.commentsShown !== false;
    },
    ...commentParts(log, state),
    ...viewMoves(log),
    ...clipboardParts(log, clipboardKeys),
    ...gridParts(state, log),
    snapToGrid: false,
    get gridVisible() {
      return state.gridVisible !== false;
    },
    get minimapVisible() {
      return state.minimapVisible !== false;
    },
    openMenu: () => void log.push("menu"),
    find: findParts(state, log),
    openCommandBar: () => void log.push("command bar"),
    nav: navParts(log),
    settings: settingsParts(log),
    exportBoard: (picture) =>
      void log.push(
        picture === undefined
          ? "export"
          : `export picture ${picture.blocks?.join(" ") ?? "selection"}${
            picture.format === "markdown" || picture.format === "csv" || picture.format === "canvas"
              ? ` as ${picture.format}`
              : ""
          }`,
      ),
    importFiles: () => void log.push("import"),
    addImages: (at) => void log.push(at === null ? "images" : `images ${at.x},${at.y}`),
    images: imageParts(log),
    get canGoBack() {
      return state.canGoBack === true;
    },
    back: () => void log.push("back"),
    links: linkParts(state, log),
    run: (calls) => void log.push(calls.map((call) => call.command).join(",")),
  };
  return { port, log, clipboardKeys, state };
}

/**
 * The board a recording port's selection commands read: notes in a row 200 units apart, then
 * connectors, none locked or hidden.
 */
function boardOf(state: PortState): SelectionSource {
  const notes = state.notes ?? ["n1", "n2", "n3"];
  const lines = state.lines ?? ["c1", "c2"];
  const items = new Map<string, SelectionItem>();
  const groups = Object.entries(state.groups ?? {});
  const parents = new Map(groups.flatMap(([group, held]) => held.map((id) => [id, group])));
  // Each group sits over the row of notes; what it holds names it as its parent.
  for (const [group] of groups) {
    const place = { x: 0, y: 0, w: 600, h: 100, parent: parents.get(group) ?? null, z: group };
    items.set(group, {
      id: group,
      kind: GROUP.kind,
      locked: false,
      concealed: false,
      ends: [],
      place,
    });
  }
  for (const [at, id] of notes.entries()) {
    const place = { x: at * 200, y: 0, w: 100, h: 100, parent: parents.get(id) ?? null, z: id };
    items.set(id, { id, kind: "note", locked: false, concealed: false, ends: [], place });
  }
  for (const id of lines) {
    const ends = Object.hasOwn(state.lineEnds ?? {}, id) ? state.lineEnds?.[id] ?? [] : [];
    items.set(id, { id, kind: CONNECTOR_KIND, locked: false, concealed: false, ends });
  }
  return {
    item: (id) => items.get(id),
    items: () => items.values(),
    descendantsOf: () => [],
    area: () => [...items.keys()],
    lasso: () => [...items.keys()],
  };
}
