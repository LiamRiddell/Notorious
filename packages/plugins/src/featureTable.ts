/**
 * @module
 * The features held back inside a plugin that ships (ADR-0421): one level below the plugin table
 * of ADR-0403. A plugin that stays on can still hold back one command, one menu row, one toolbar
 * control, one flyout row or one set of shape outlines until its own release, with the same
 * developer switch that opens an unreleased plugin.
 *
 * A row names what it holds in two ways:
 *
 * - `commands`: the commands the feature owns. A held feature's commands are never registered, so
 *   its toolbar control, menu row, key, palette row, shortcuts sheet row and MCP tool all go
 *   together, and an agent is told honestly that the command is held back.
 * - `choices`: the ids of choices that are not commands (a shape outline, a preference's choice, a
 *   flyout row), which the page's filter drops while the feature is held.
 *
 * A held choice inside a command that stays (a shape outline that `board.block.add` would draw) is
 * refused by its plugin's own check (`CommandPlugin.refuses` in `@notorious/commands`), which reads
 * the host. What a block already stores is kept byte for byte; only the writing is refused.
 *
 * The table is code, frozen, and every lookup by a name that came from outside goes through a
 * `Map`, so `__proto__`, a look-alike spelling or a name that is no feature's holds and opens
 * nothing. A test in this package proves every command a row names is its plugin's, and that no
 * command or choice belongs to two rows.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Feature row: plugin, release, returns in"] --> COMMANDS["commands: never registered"]
 *   ROW --> CHOICES["choices: dropped by the page's filter"]
 *   SWITCH["NOTORIOUS_UNRELEASED=on in a development run"] -->|"opens"| ROW
 * ```
 */
import type { PluginAvailability, PluginId } from "./pluginTable.ts";

/**
 * What a choice id names, the start of every id in a row's `choices` before a colon: a menu row,
 * a toolbar control, a toolbar menu's choice, a rail slot, a rail flyout's choice, a shape
 * outline, a preference's choice and a panel, each by the id the page declares it with.
 */
export const FEATURE_CHOICE_KINDS = [
  "row",
  "control",
  "choice",
  "slot",
  "variant",
  "outline",
  "preference",
  "panel",
] as const;

/**
 * What a choice id names.
 */
export type FeatureChoiceKind = typeof FEATURE_CHOICE_KINDS[number];

/**
 * The shape of a feature's id: its plugin's id, a dot, and a name, each a lowercase start and
 * letters after, at most 40 each. The snapshot's schema reads the same shape.
 */
export const FEATURE_ID_PATTERN = /^[a-z][A-Za-z]{0,39}\.[a-z][A-Za-z]{0,39}$/;

/**
 * What the table says about one feature.
 */
export interface FeatureManifest {
  /**
   * The feature's id: its plugin's id, a dot, and a name (`connectors.insertBlock`).
   */
  readonly id: string;
  /**
   * The plugin the feature lives in. The feature is on only while that plugin is on.
   */
  readonly plugin: PluginId;
  /**
   * Whether the feature ships. An unreleased feature is held back unless the developer switch of a
   * development run opens it.
   */
  readonly release: PluginAvailability;
  /**
   * The release the feature returns in (`0.39.0`), or `later` while no release is named.
   */
  readonly returnsIn: string;
  /**
   * The commands the feature owns, which are absent from the registry while it is held.
   */
  readonly commands: readonly string[];
  /**
   * The ids of the choices the feature owns that are not commands, each its kind, a colon and the
   * id the page declares it with (`row:flip.horizontal`, `outline:cylinder`).
   */
  readonly choices: readonly string[];
}

/**
 * What a row leaves to its default: no commands and no choices.
 */
interface Row {
  readonly plugin: PluginId;
  readonly returnsIn: string;
  readonly commands?: readonly string[];
  readonly choices?: readonly string[];
}

/**
 * The table, keyed by id. Each row is held back until the release it names (`docs/releases.md`);
 * the cut back of the alpha (fiveStars 30) fills it from the hide list.
 */
const ROWS: Readonly<Record<string, Row>> = {
  // Putting a block into the middle of a line is not in the reference whiteboard; it returns with
  // the lines release. Add object at the end is the reference whiteboard's and ships through the
  // same command with `place` `end` (ADR-0459), so the command stays and the connectors' own check
  // refuses the middle while this is held.
  "connectors.insertBlock": {
    plugin: "connectors",
    returnsIn: "0.39.0",
    choices: ["control:lineInsert/along"],
  },
  // The flow picker (still, forward, backward) is not in the reference whiteboard; a line that
  // flows keeps flowing, and the connectors' own check refuses a new `flow` written through
  // board.connector.style.
  "connectors.flowAnimation": {
    plugin: "connectors",
    returnsIn: "0.39.0",
    choices: ["control:lineStyle/flow"],
  },
  // The style of the line drawn while a connector is dragged out is not in the reference
  // whiteboard.
  "connectors.previewStyle": {
    plugin: "connectors",
    returnsIn: "0.39.0",
    commands: ["app.view.connector_preview_style"],
  },
  // Joining blocks brought close (the Preferences switch Connect near) is not in the reference
  // whiteboard.
  "connectors.connectNear": {
    plugin: "connectors",
    returnsIn: "0.39.0",
    commands: ["board.block.connect_near"],
    choices: ["row:preferences.proximity"],
  },
  // Collapse flow and Expand flow on the block menu are not in the reference whiteboard;
  // board.block.fold stays, as the core's command an agent folds a flow with.
  "connectors.flowFold": {
    plugin: "connectors",
    returnsIn: "0.39.0",
    choices: ["row:fold", "row:unfold"],
  },
  // Delete and reconnect is not in the reference whiteboard; the connectors' own check refuses
  // board.block.remove with `reconnect` while it is held.
  "connectors.deleteReconnect": {
    plugin: "connectors",
    returnsIn: "0.39.0",
    choices: ["row:delete.reconnect"],
  },
  // Connect on the block menu is not in the reference whiteboard; board.connector.add_many stays as
  // an agent's way to join many blocks at once.
  "connectors.connectMany": {
    plugin: "connectors",
    returnsIn: "0.39.0",
    choices: ["row:connect.many"],
  },
  // Mind maps are held back for quality (ADR-0549, quality-plan.md section 4): the tree grows one way
  // and its rail tile, branch colors, curves, collapse, reparenting by drag and typing keys are
  // unbuilt. Nothing that adds, grows, moves, collapses or colors a map is registered, so the keys,
  // the palette, the menus and the MCP tools go together. `board.mindmap.read` stays: reading what
  // a board stores changes nothing. A mind map already on a board is a marked shape tree: it draws,
  // moves, edits and exports as stored, and its marks are kept byte for byte.
  "connectors.mindMap": {
    plugin: "connectors",
    returnsIn: "later",
    commands: [
      "board.mindmap.add",
      "board.mindmap.child",
      "board.mindmap.sibling",
      "board.mindmap.reparent",
      "board.mindmap.promote",
      "board.mindmap.reorder",
      "board.mindmap.layout",
      "board.mindmap.collapse",
      "board.mindmap.color",
    ],
  },
  // Set as default line (make the selected line's style the one every new line takes, kept on this
  // device) is a palette command; its menu row is placed in no menu. Held for the MVP.
  "connectors.defaultLine": {
    plugin: "connectors",
    returnsIn: "later",
    commands: ["app.connector.set_default"],
  },
  // Clip contents, Fit to contents and Select contents of a frame are held for the MVP. A frame
  // that already clips keeps clipping and draws as stored; nothing stored changes.
  "frames.clipContents": {
    plugin: "frames",
    returnsIn: "later",
    commands: ["board.frame.clip"],
  },
  "frames.fitToContents": {
    plugin: "frames",
    returnsIn: "later",
    commands: ["board.frame.fit"],
  },
  // Select contents of a frame is a view command of the canvas, not of the frames plugin.
  "canvas.selectContents": {
    plugin: "canvas",
    returnsIn: "later",
    commands: ["app.selection.contents"],
  },
  // Organize frames, which lays every frame out in its order, is not in the reference whiteboard;
  // it returns with the frames release.
  "frames.organize": {
    plugin: "frames",
    returnsIn: "0.47.0",
    commands: ["board.frame.organize"],
  },
  // Folding every block a frame holds is not in the reference whiteboard.
  "frames.collapseInFrame": {
    plugin: "frames",
    returnsIn: "0.47.0",
    commands: ["app.selection.collapse_in_frame"],
  },
  // The pen's Pressure row (app.pen.pressure.set) is held for the MVP: the flyout's editor draws
  // Done alone. The switch the device already holds is kept and the pen reads it as before.
  "drawings.penPressure": {
    plugin: "drawings",
    returnsIn: "later",
    commands: ["app.pen.pressure.set"],
  },
  // Match size (board.image.match_size, and board.block.match_size, the choices of the Align menu
  // the toolbar's shared Match size control runs) is held for the MVP. Sizes already set stay.
  "images.matchSize": {
    plugin: "images",
    returnsIn: "later",
    commands: ["board.image.match_size"],
  },
  "arranging.matchSize": {
    plugin: "arranging",
    returnsIn: "later",
    commands: ["board.block.match_size"],
  },
  // The outlines past the reference whiteboard's nine basic shapes (the flowchart, BPMN, network,
  // wireframe and UML libraries), named on each choice's declaration by the shapes plugin; a new
  // use of one is refused by the plugin's own check, and a stored shape keeps its outline.
  "shapes.libraryOutlines": {
    plugin: "shapes",
    returnsIn: "0.38.0",
  },
  // Reactions, the owner's alpha list holds back: the emoji on blocks with the toolbar's and the
  // menu's React, the floating emoji (Shift+E) and the emoji picker. Cursor chat is not a reaction
  // and stays. A block's stored reactions are kept byte for byte, and their pills are not drawn.
  "presence.reactions": {
    plugin: "presence",
    returnsIn: "0.56.0",
    commands: ["board.block.react", "app.view.float_emoji", "app.view.emoji_picker"],
  },
  // The words offered under the caret while a Solve note is typed (ADR-0161) felt janky, the
  // owner said; the note's editor draws no list and binds no key while this is held. It owns no
  // command: `solve.suggest` is the page's call to the core, never a command or an MCP tool.
  "solve.suggestions": {
    plugin: "solve",
    returnsIn: "later",
  },
  // Select inverse is not in the reference whiteboard's menus: its rows on the main menu and the
  // board menu are held, and its key (Ctrl+Shift+A), which has no visible surface, stays.
  "canvas.selectInverseRow": {
    plugin: "canvas",
    returnsIn: "later",
    choices: ["row:edit.select-inverse"],
  },
  // Toolbar on select's keyboard choice is a second toolbar mode the reference whiteboard has not:
  // the switch is held, and a kept choice of it reads as the toolbar showing on select.
  "canvas.toolbarKeyboard": {
    plugin: "canvas",
    returnsIn: "later",
    choices: ["row:preferences.toolbar"],
  },
  // Find and replace (Ctrl+H, the find bar's chevron and replace row) is held for the MVP, which is
  // agentic the reference whiteboard and nothing else (docs/mvp.md section 8). Find (Ctrl+F) stays.
  // An agent loses the three replace tools while this is held, and can still change text with the
  // block commands.
  "search.findReplace": {
    plugin: "search",
    returnsIn: "later",
    commands: ["app.find.replace_open", "app.find.replace", "app.find.replace_all"],
  },
  // Settings, Numbers (the exchange rates Solve reads) goes with Solve's hold (open question 64).
  // The section, its settings, their search results and `app.settings.open` by their ids are not
  // offered; a kept choice of the rates switch keeps its value.
  "solve.numbers": {
    plugin: "solve",
    returnsIn: "later",
    choices: ["panel:settings.numbers"],
  },
  // The examples (ADR-0564): the Budget, Plan and Brainstorm starting points on Home, in the new
  // board menu and in the board prompt's More, and the app's five built-in templates (the
  // Templates dialog's Built in section, vault.template.list, read and copy). The owner judged they
  // add no value for now and need better images (ADR-0424's visibility of them is superseded).
  // Blank board, and the templates a vault keeps itself, stay. A board made from an example earlier
  // keeps its blocks as stored. It owns no command: nothing creates a board from an example by a
  // command.
  "templates.examples": {
    plugin: "templates",
    returnsIn: "later",
  },
  // Reset default style (forgetting the style last set on each kind) is not in the reference
  // whiteboard. The default each kind took stays as kept on the device; only the command that
  // forgets it is held.
  "canvas.resetDefaultStyle": {
    plugin: "canvas",
    returnsIn: "later",
    commands: ["app.style.reset_default"],
  },
  // Select similar (every block of the same kind, or kind and color) is held for the MVP. An agent
  // loses `board_selection_similar` and can still find blocks with `board_find`.
  "canvas.selectSimilar": {
    plugin: "canvas",
    returnsIn: "later",
    commands: ["board.selection.similar"],
  },
  // Save style as preset is held for the MVP. The presets a vault already holds are kept and
  // read, and the templates plugin's other rows (Save as template, the gallery) stay.
  "templates.saveStylePreset": {
    plugin: "templates",
    returnsIn: "later",
    commands: ["app.selection.save_style_preset"],
  },
  // The Apply preset submenu (Style presets) is held for the MVP, apart from saving one.
  "templates.stylePresets": {
    plugin: "templates",
    returnsIn: "later",
    commands: ["app.selection.apply_style_preset"],
  },
  // Layout (grid and tree arranging of the selection) is held for the MVP. An agent loses
  // `board_block_layout` and Code Mode's `layout.grid` and `layout.tree`, and can still move blocks.
  "arranging.layout": {
    plugin: "arranging",
    returnsIn: "later",
    commands: ["board.block.layout"],
  },
  // Flip (Shift+H, Shift+V and the menu's Flip) is held for the MVP. A block's stored flip is kept
  // and drawn as stored.
  "arranging.flip": {
    plugin: "arranging",
    returnsIn: "later",
    commands: ["app.selection.flip", "board.block.flip"],
  },
  // Separate overlaps on the toolbar's layout is not in the reference whiteboard.
  "arranging.separate": {
    plugin: "arranging",
    returnsIn: "later",
    commands: ["board.block.separate"],
  },
};

/**
 * Every feature in the table, in the table's order.
 */
export const FEATURES: readonly FeatureManifest[] = Object.freeze(
  Object.entries(ROWS).map(([id, row]): FeatureManifest =>
    Object.freeze({
      id,
      plugin: row.plugin,
      release: "unreleased",
      returnsIn: row.returnsIn,
      commands: Object.freeze([...(row.commands ?? [])]),
      choices: Object.freeze([...(row.choices ?? [])]),
    })
  ),
);

/**
 * The longest feature id read from outside; anything longer is no feature.
 */
export const MAX_FEATURE_ID = 81;

/**
 * The features by id, for ids that came from outside.
 */
const BY_ID: ReadonlyMap<string, FeatureManifest> = new Map(
  FEATURES.map((feature) => [feature.id, feature]),
);

/**
 * The feature that owns each command, by the command's name and by its MCP tool's name (the dots
 * become underscores), so a call by either finds it.
 */
const BY_COMMAND: ReadonlyMap<string, FeatureManifest> = new Map(
  FEATURES.flatMap((feature) =>
    feature.commands.flatMap((name): [string, FeatureManifest][] => [
      [name, feature],
      [name.replaceAll(".", "_"), feature],
    ])
  ),
);

/**
 * The feature that owns each choice, by the choice's id.
 */
const BY_CHOICE: ReadonlyMap<string, FeatureManifest> = new Map(
  FEATURES.flatMap((feature) =>
    feature.choices.map((choice): [string, FeatureManifest] => [choice, feature])
  ),
);

/**
 * The feature an id stands for, or undefined for anything that is no feature's id.
 */
export function featureOf(id: unknown): FeatureManifest | undefined {
  if (typeof id !== "string" || id.length > MAX_FEATURE_ID) return undefined;
  return BY_ID.get(id);
}

/**
 * The feature that owns a command, by the command's name or its MCP tool's name, or undefined for
 * a command no feature owns and for anything that is no name.
 */
export function featureOfCommand(name: unknown): FeatureManifest | undefined {
  return typeof name === "string" ? BY_COMMAND.get(name) : undefined;
}

/**
 * The feature that owns a choice that is not a command, or undefined.
 */
export function featureOfChoice(choice: unknown): FeatureManifest | undefined {
  return typeof choice === "string" ? BY_CHOICE.get(choice) : undefined;
}

/**
 * Whether a feature is held back until its own release: true only for a feature's id whose row
 * says `unreleased`, never for anything that is no feature's id.
 */
export function isFeatureUnreleased(id: unknown): boolean {
  return featureOf(id)?.release === "unreleased";
}
