/**
 * @module
 *
 * The inputs and key lists the view commands declare, and `view`, which builds one view command from them (ADR-0051).
 */
import { BLOCK_KINDS } from "@notorious/model/blocks";
import { DUPLICATE_DIRECTIONS } from "@notorious/model/fragment";
import { FIELDS } from "./boardCommandInputs.ts";
import { FIND_FILTERS, MAX_FIND_QUERY } from "./findPlans.ts";
import type { KeyBinding } from "./keyBindings.ts";
import { MAX_REPLACEMENT } from "./replaceMatches.ts";
import type { ViewCommand } from "./registry.ts";
import {
  BLOCK_LINK_MAX_IDS,
  BOARD_ID_PATTERN,
  HREF,
  ITEM_ID_PATTERN,
  MAX_LOCK_BLOCKS,
} from "@notorious/protocol";
import {
  boolean,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
} from "./schema.ts";

/**
 * Every tool the person can pick: selecting, panning, drawing a line between blocks, erasing
 * drawings (#201), selecting with a lasso (#169), pinning comments (#208), and one add tool per
 * kind.
 */
export const TOOL_NAMES = Object.freeze(
  ["select", "hand", "connect", "erase", "lasso", "comment", ...BLOCK_KINDS] as const,
);

/**
 * A tool's name.
 */
export type ToolName = (typeof TOOL_NAMES)[number];

/**
 * The smallest and largest zoom, 1% and 400% (the settled limits).
 */
export const ZOOM_LIMITS = Object.freeze({ min: 0.01, max: 4 });

/**
 * How far one arrow key nudges the selection, in board units, and with Shift.
 */
export const NUDGE = Object.freeze({ step: 1, large: 10 });

/**
 * How far one arrow key moves the view with nothing selected: 80 screen pixels, and with Shift
 * 80% of the view.
 */
export const ARROW_PAN = Object.freeze({ pixels: 80, viewport: 0.8 });

/**
 * An input with no fields.
 */
export const NOTHING = object({});

/**
 * The input of `app.tool.set`: the tool to pick, and the choice of its flyout to pick with it (a
 * shape's outline, such as `circle`, #63), kept as the tool's last choice, and whether a one-time
 * tool stays after each placement (#175).
 */
export const TOOL_INPUT = object({
  tool: oneOf(TOOL_NAMES, "The tool"),
  variant: optional(text({
    max: 64,
    pattern: /^[a-z][a-z0-9_-]*$/,
    description: "The choice of the tool's flyout to pick with it, such as a shape's outline",
  })),
  locked: optional(
    boolean("Keep a one-time tool after each placement, as a double click on its rail button does"),
  ),
});

/**
 * The input of `app.tool.lock`: lock or unlock the tool in use, or switch its lock when left out
 * (Q, #175).
 */
export const TOOL_LOCK_INPUT = object({
  locked: optional(boolean("Lock (true) or unlock (false); left out, switch the lock")),
});

/**
 * The input of `app.selection.nudge`: how far to move the selection, in board units.
 */
export const NUDGE_INPUT = object({
  x: number({ min: -10_000, max: 10_000, description: "Board units to the right" }),
  y: number({ min: -10_000, max: 10_000, description: "Board units down" }),
});

/**
 * The input of `app.selection.duplicate`: the direction the copy goes, or none for the first free
 * side (Ctrl+D).
 */
export const DUPLICATE_INPUT = object({
  direction: optional(oneOf(DUPLICATE_DIRECTIONS, "Where the copy goes")),
});

/**
 * The keys that duplicate: Ctrl+D anywhere on the board, so the webview's own Ctrl+D never runs,
 * and Alt with an arrow in that direction, repeating while held. Alt with Left or Right is the
 * webview's Back and Forward, so those two are the board's in every scope, editing included,
 * where they do nothing.
 */
export function duplicateKeys(): KeyBinding[] {
  const directions = [
    ["ArrowRight", "right", "always"],
    ["ArrowLeft", "left", "always"],
    ["ArrowDown", "down", "selection"],
    ["ArrowUp", "up", "selection"],
  ] as const;
  return [
    { keys: "Ctrl+D", when: "board" },
    ...directions.map(([key, direction, when]): KeyBinding => ({
      keys: `Alt+${key}`,
      when,
      repeat: true,
      input: { direction },
    })),
  ];
}

/**
 * The input of `app.block.reload`: the block whose card is drawn again (#95).
 */
export const BLOCK_RELOAD_INPUT = object({ block: FIELDS.block });

/**
 * The input of `app.selection.font_size`: one step up the type sizes, or one down (#217).
 */
export const FONT_SIZE_STEP_INPUT = object({
  step: oneOf(["up", "down"] as const, "One type size up or down"),
});

/**
 * What the eyedropper sets (#220): the fill unless the border or the text color is named.
 */
export const EYEDROPPER_INPUT = object({
  field: optional(oneOf(["fill", "border", "textColor"] as const, "The field the color goes to")),
});

/**
 * The keys that step the selection's type size (#217), a design tool's: Ctrl with Shift and the
 * full stop for a size up, the comma for one down, read by the key's place, so they are the same
 * keys on every layout. They repeat while held.
 */
export function fontSizeKeys(): KeyBinding[] {
  const keys = [["Ctrl+Shift+.", "up"], ["Ctrl+Shift+,", "down"]] as const;
  return keys.map(([chord, step]): KeyBinding => ({
    keys: chord,
    when: "selection",
    input: { step },
    repeat: true,
  }));
}

/**
 * The marks a key turns on and off (#170, ADR-0121): those that are on or off, each with no
 * value to choose.
 */
export const TOGGLED_MARKS = Object.freeze(["bold", "italic", "underline", "strike"] as const);

/**
 * One mark a key turns on and off.
 */
export type ToggledMark = (typeof TOGGLED_MARKS)[number];

/**
 * The input of `app.text.format`: the mark to turn on or off.
 */
export const TEXT_FORMAT_INPUT = object({
  mark: oneOf(TOGGLED_MARKS, "The mark to turn on or off: bold, italic, underline or strike"),
});

/**
 * The marks that hold a color (#211, ADR-0121): the text's own color, and its highlight, a fill
 * behind it.
 */
export const COLOR_MARKS = Object.freeze(["color", "highlight"] as const);

/**
 * One mark that holds a color.
 */
export type ColorMark = (typeof COLOR_MARKS)[number];

/**
 * The longest color the input of `app.text.color` reads: the longest palette name is 12
 * characters and a hex code 7, so anything longer is refused before it is looked at.
 */
export const MAX_MARK_COLOR = 32;

/**
 * The input of `app.text.color`: the mark, and the color to set, or null to take it away.
 */
export const TEXT_COLOR_INPUT = object({
  mark: oneOf(COLOR_MARKS, "The mark: color for the text's own color, highlight for a fill"),
  value: nullable(text({
    max: MAX_MARK_COLOR,
    description: "A palette color's name, such as yellow, or #rrggbb; null takes it away",
  })),
});

/**
 * The keys that turn a mark on and off (#170), the reference whiteboard's and a design tool's: Ctrl
 * with B, I and U, and Ctrl with Shift and X for strikethrough. They apply in every scope: while
 * editing to the text being edited, with blocks selected to the whole text of each, and with
 * nothing selected they do nothing, so Ctrl+U never opens the webview's page source.
 */
export function textFormatKeys(): KeyBinding[] {
  const keys = [
    ["Ctrl+B", "bold"],
    ["Ctrl+I", "italic"],
    ["Ctrl+U", "underline"],
    ["Ctrl+Shift+X", "strike"],
  ] as const;
  return keys.map(([chord, mark]): KeyBinding => ({
    keys: chord,
    when: "always",
    input: { mark },
  }));
}

/**
 * The input of `app.board.paste`: the board point to paste around, or none for the pointer over
 * the board, else the middle of the view.
 */
export const PASTE_INPUT = object({
  at: optional(object({
    x: number({ min: -1e9, max: 1e9 }),
    y: number({ min: -1e9, max: 1e9 }),
  })),
});

/**
 * The input of `app.board.add` (#534): the kind of block, where its middle goes in board units
 * (the middle of the view when left out), and the add tool's choice it takes (its own when left
 * out or one the tool does not offer).
 */
export const ADD_BLOCK_INPUT = object({
  kind: oneOf(BLOCK_KINDS, "The kind of block to add"),
  variant: optional(
    text({ max: 64, description: "The add tool's choice: a sticky's color, a shape's outline" }),
  ),
  at: optional(object({
    x: number({ min: -1e9, max: 1e9 }),
    y: number({ min: -1e9, max: 1e9 }),
  })),
});

/**
 * A board point a command places something at, or none for the middle of the view.
 */
const PLACE = optional(object({
  x: number({ min: -1e9, max: 1e9 }),
  y: number({ min: -1e9, max: 1e9 }),
}));

/**
 * The input of the board link commands that act on one card (ADR-0072): the card.
 */
export const LINK_BLOCK_INPUT = object({ block: FIELDS.block });

/**
 * The input of `app.link.follow`: the block whose link is followed, or `href`, an address written
 * in a comment (#208), which is followed in its place.
 */
export const LINK_FOLLOW_INPUT = object({ block: optional(FIELDS.block), href: optional(HREF) });

/**
 * The input of `app.selection.copy_link` (#225): `ids`, the blocks to link to in place of the
 * selection, as a Frames panel row names its frame (#1309); left out, the selected blocks.
 */
export const COPY_LINK_INPUT = object({
  ids: optional(list(
    text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block on the board" }),
    {
      min: 1,
      max: BLOCK_LINK_MAX_IDS,
      description: "The blocks to link to in place of the selection",
    },
  )),
});

/**
 * The input of `app.view.go_to` (#225): a board and blocks on it, as a block link names them.
 */
export const GO_TO_INPUT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's id" }),
  blocks: list(
    text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block on the board" }),
    { min: 1, max: BLOCK_LINK_MAX_IDS, description: "The blocks to go to" },
  ),
});

/**
 * The three levels of the path above a board: the vault, the project and the board.
 */
export const NAV_LEVELS = Object.freeze(["vault", "project", "board"] as const);

/**
 * The columns of the Go to panel: the vault, its projects, and the boards of the chosen project.
 */
export const NAV_COLUMNS = Object.freeze(["vault", "projects", "boards"] as const);

/**
 * The longest search the Go to panel is opened with.
 */
export const MAX_NAV_QUERY = 200;

/**
 * The input of `app.nav.go` (ADR-0278): the level whose page to go to.
 */
export const NAV_GO_INPUT = object({
  level: oneOf(NAV_LEVELS, "vault goes to Home, project to the project page, board renames"),
});

/**
 * The input of `app.nav.switch` (ADR-0278): the vault, project or board to show instead. A vault
 * is named by its id in the recent list, a project or a board by its id in the vault's tree.
 */
export const NAV_SWITCH_INPUT = object({
  kind: oneOf(NAV_LEVELS, "What the id names"),
  id: text({ max: 32, description: "The vault's id, or the project's or board's tree id" }),
});

/**
 * The input of `app.nav.open` (ADR-0278): the column the Go to panel starts in, and what it starts
 * searching for.
 */
export const NAV_OPEN_INPUT = object({
  column: optional(oneOf(NAV_COLUMNS, "The column to start in")),
  query: optional(text({ max: MAX_NAV_QUERY, description: "What to search for" })),
});

/**
 * The input of `app.nav.new_window` (#1380, ADR-0271): the vault to show in a window of its own, by
 * its id on the recent list, or none for the vault opened most recently that no window shows.
 */
export const NAV_NEW_WINDOW_INPUT = object({
  vault: optional(text({
    max: 26,
    pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/,
    description: "The vault to show, by its id from the recent list",
  })),
});

/**
 * The input of `app.board.link_board`, and of the sub boards plugin's `app.board.new_sub_board`
 * (ADR-0395): where the card goes, or none for the middle of the view.
 */
export const LINK_PLACE_INPUT = object({ at: PLACE });

/**
 * The input of `app.board.rename_link`: the card, and the new name of the board it links to.
 */
export const LINK_NAME_INPUT = object({
  block: FIELDS.block,
  name: text({ max: 200, description: "The board's new name, 1 to 200 characters" }),
});

/**
 * The input of `app.view.pan`: how far to move the view, and in what.
 */
export const PAN_INPUT = object({
  x: number({ min: -100_000, max: 100_000 }),
  y: number({ min: -100_000, max: 100_000 }),
  unit: oneOf(["pixels", "viewport"] as const, "What x and y count"),
});

/**
 * The input of `app.view.center_on`: the board point to put in the middle of the view.
 */
export const CENTER_INPUT = object({
  x: number({ min: -1e9, max: 1e9 }),
  y: number({ min: -1e9, max: 1e9 }),
});

/**
 * The input of `app.view.zoom_in` and `app.view.zoom_out`: what the step zooms about, the
 * pointer over the board (the keys) or the middle of the view (the buttons and menus).
 */
export const ZOOM_STEP_INPUT = object({
  anchor: optional(oneOf(["pointer", "center"] as const, "What the zoom keeps still")),
});

/**
 * The input of `app.view.zoom` (#157): one step up or down the ladder, or a level in percent
 * kept within 1% to 400%, about a screen point in pixels or the middle of the view.
 */
export const ZOOM_ANY_INPUT = object({
  step: optional(oneOf(["in", "out"] as const, "One step in or out")),
  to: optional(number({ min: -1e12, max: 1e12, description: "A level in percent" })),
  anchor: optional(object({
    x: number({ min: -100_000, max: 100_000 }),
    y: number({ min: -100_000, max: 100_000 }),
  })),
});

/**
 * The input of `app.view.zoom_to`: the zoom level, 1 being 100%.
 */
export const ZOOM_INPUT = object({ zoom: number({ min: ZOOM_LIMITS.min, max: ZOOM_LIMITS.max }) });

/**
 * The input of `app.view.grid` and `app.view.minimap`: shown or hidden, or switched without it.
 */
export const SHOWN_INPUT = object({ visible: optional(boolean()) });

/**
 * The input of `app.export.open` (#236): the format the dialog opens on, and the blocks a picture
 * shows; both left out for the board's own export.
 */
export const EXPORT_OPEN_INPUT = object({
  format: optional(oneOf(
    ["png", "svg", "mmd", "markdown", "csv", "canvas"],
    "png to open on a picture; svg or mmd on the Mermaid diagrams' drawings or sources; " +
      "markdown or csv on the blocks' text files (#2612); canvas on the board's JSON Canvas file",
  )),
  blocks: optional(list(FIELDS.block, {
    min: 1,
    max: MAX_LOCK_BLOCKS,
    unique: true,
    description: "The blocks the picture or the Markdown or CSV files are of, what their frames " +
      "hold included; the selection when left out",
  })),
});

/**
 * How the Frames panel shows its frames (#104): as a list of names, or as pictures with names.
 */
export const FRAMES_VIEWS = ["list", "thumbnails"] as const;

/**
 * The grid's styles, as `app.view.grid` takes them (#149).
 */
export const GRID_STYLE_NAMES = ["dots", "lines", "none"] as const;

/**
 * The input of `app.view.grid`: a style, or shown or hidden; with neither, the grid switches
 * between hidden and the last style shown.
 */
export const GRID_INPUT = object({
  visible: optional(boolean()),
  style: optional(oneOf(GRID_STYLE_NAMES, "The grid style")),
});

/**
 * What a mouse wheel does, as `app.view.wheel` takes it (#2664).
 */
export const WHEEL_CHOICE_NAMES = ["pans", "zooms"] as const;

/**
 * The input of `app.view.wheel`: one of the two choices.
 */
export const WHEEL_INPUT = object({
  choice: oneOf(WHEEL_CHOICE_NAMES, "What a mouse wheel does"),
});

/**
 * The input of `app.view.snap_to_grid`: on or off.
 */
export const SNAP_INPUT = object({ on: boolean() });

/**
 * The input of `app.find.set`: the query and the family of content to look in, and what the
 * replace row reads (#1252): the replacement, match case, whole word, and whether the row shows.
 * Each of those left out stays as it was.
 */
export const FIND_SET_INPUT = object({
  query: text({ max: MAX_FIND_QUERY, description: "The words to find, read as plain text" }),
  type: optional(oneOf(FIND_FILTERS, "The family of content to look in; all content unless given")),
  replacement: optional(text({
    max: MAX_REPLACEMENT,
    description: "The words to replace them with, read as plain text",
  })),
  matchCase: optional(boolean()),
  wholeWord: optional(boolean()),
  replacing: optional(boolean()),
});

/**
 * The input of `app.find.open` and `app.find.replace_open`: the query to open the bar with, the
 * last one unless given.
 */
export const FIND_OPEN_INPUT = object({
  query: optional(text({ max: MAX_FIND_QUERY, description: "The words to start the bar with" })),
});

/**
 * Builds a view command from its parts. Its name stays a literal type.
 */
export function view<const Name extends string, Input>(
  name: Name,
  title: string,
  description: string,
  input: Schema<Input>,
  keys: readonly KeyBinding[] = [],
): ViewCommand<Input> & { readonly name: Name } {
  return {
    kind: "view",
    name,
    title,
    description,
    effect: "write",
    input,
    ...(keys.length === 0 ? {} : { keys }),
  };
}

/**
 * The four arrows' directions, by key.
 */
const ARROWS = Object.freeze(
  [
    ["ArrowLeft", -1, 0],
    ["ArrowRight", 1, 0],
    ["ArrowUp", 0, -1],
    ["ArrowDown", 0, 1],
  ] as const,
);

/**
 * The arrow keys of a command that moves by a distance: each arrow by `step`, and with Shift by
 * `large`, in `when`, repeating while held.
 */
export function arrowKeys(step: number, large: number, when: KeyBinding["when"]): KeyBinding[] {
  return ARROWS.flatMap(([key, x, y]) => [
    { keys: key, when, repeat: true, input: { x: x * step, y: y * step } },
    { keys: `Shift+${key}`, when, repeat: true, input: { x: x * large, y: y * large } },
  ]);
}

/**
 * The arrow keys that move the view: 80 pixels, or with Shift 80% of the view.
 */
export function panKeys(): KeyBinding[] {
  return ARROWS.flatMap(([key, x, y]) => [
    {
      keys: key,
      when: "canvas",
      repeat: true,
      input: { x: x * ARROW_PAN.pixels, y: y * ARROW_PAN.pixels, unit: "pixels" },
    },
    {
      keys: `Shift+${key}`,
      when: "canvas",
      repeat: true,
      input: { x: x * ARROW_PAN.viewport, y: y * ARROW_PAN.viewport, unit: "viewport" },
    },
  ]);
}
