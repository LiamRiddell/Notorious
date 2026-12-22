/**
 * @module
 * The templates plugin's commands (#228, #223, ADR-0242): the vault's templates, style presets
 * and brand colors, which the core answers from the vault's tree, and the five view commands a
 * person runs from the board. Data only, so the core, its MCP gateway and the page read the same
 * table (ADR-0364, ADR-0380).
 *
 * ```mermaid
 * flowchart LR
 *   TABLE["TEMPLATES_COMMANDS"] --> CORE["The core's registry: vault.template.*, vault.style.preset.*, vault.brand.color.*"]
 *   TABLE --> PAGE["The page's registry: app.templates.open, app.template.place, ..."]
 *   CORE --> MCP["MCP tools"]
 * ```
 */
import {
  type CommandPlugin,
  FIELDS,
  list,
  nullable,
  number,
  object,
  optional,
  type Schema,
  text,
  type VaultCommand,
  type ViewCommand,
} from "@notorious/commands";
import {
  BLOCK_STYLE,
  BOARD_ID_PATTERN,
  BRAND_COLOR_ID,
  BRAND_COLOR_NAME,
  ITEM_ID_PATTERN,
  MAX_LOCK_BLOCKS,
  MAX_TEMPLATES,
  MY_COLOR,
  STYLE_PRESET_ID,
  STYLE_PRESET_KIND,
  STYLE_PRESET_NAME,
  TEMPLATE_DESCRIPTION,
  TEMPLATE_ID,
  TEMPLATE_NAME,
} from "@notorious/protocol";

/**
 * A vault command of this plugin that writes, as the shared vault table makes one.
 */
function vault<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
): VaultCommand<Input> {
  return { kind: "vault", name, title, description, effect: "write", input };
}

/**
 * A view command of this plugin, which only the page runs.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
): ViewCommand<Input> {
  return { kind: "view", name, title, description, effect: "write", input };
}

/**
 * No input.
 */
const NOTHING = object({});

/**
 * The input of `app.selection.apply_style_preset`: a style preset by its id (#223).
 */
export const PRESET_INPUT = object({ id: STYLE_PRESET_ID });

/**
 * The input of `app.save_template.open` (#228): the blocks the template holds, the selection when
 * left out.
 */
export const SAVE_TEMPLATE_OPEN_INPUT = object({
  blocks: optional(list(FIELDS.block, {
    min: 1,
    max: MAX_LOCK_BLOCKS,
    unique: true,
    description: "The blocks the template holds, what their frames hold included; the " +
      "selection when left out",
  })),
});

/**
 * The input of `app.template.place` (#228, #3431): the template, by its id, and the board point its
 * top start goes at, the middle of the view when left out.
 */
export const TEMPLATE_PLACE_INPUT = object({
  template: TEMPLATE_ID,
  at: optional(object({
    x: number({ min: -1e9, max: 1e9 }),
    y: number({ min: -1e9, max: 1e9 }),
  })),
});

/**
 * The vault's brand colors, templates and style presets, which the core answers from the vault's
 * tree (`core/src/brandColors.ts`, `templates.ts`, `stylePresets.ts`).
 */
export const TEMPLATE_VAULT_COMMANDS: readonly VaultCommand[] = Object.freeze([
  {
    ...vault(
      "vault.brand.color.list",
      "List brand colors",
      "Answers `brandColors`, the vault's brand colors in the order every palette shows them, " +
        "each with its id, name and hex color, so a color can be renamed, moved or removed by " +
        "id, or its hex put on a block. Nothing changes.",
      object({}),
    ),
    effect: "read",
  },
  vault(
    "vault.brand.color.add",
    "Add a brand color",
    "Adds a named color to the vault's brand colors, which every color palette on every board " +
      "of the vault shows first, for everyone who opens it: last, or just before the brand " +
      "color `before`. A vault keeps at most 50, and no two with names that read the same. The " +
      "id is made when left out. Answers `brandColors`, the vault's brand colors in order.",
    object({
      name: BRAND_COLOR_NAME,
      hex: MY_COLOR,
      id: optional(BRAND_COLOR_ID),
      before: optional(BRAND_COLOR_ID),
    }),
  ),
  vault(
    "vault.brand.color.rename",
    "Rename a brand color",
    "Renames one of the vault's brand colors. Blocks store the color's hex, never its name, so " +
      "no block changes. Answers `brandColors`, the vault's brand colors in order.",
    object({ id: BRAND_COLOR_ID, name: BRAND_COLOR_NAME }),
  ),
  vault(
    "vault.brand.color.remove",
    "Remove a brand color",
    "Takes a color out of the vault's brand colors. Blocks store the color's hex, so every " +
      "block that uses it keeps it. Answers `brandColors`, the vault's brand colors in order.",
    object({ id: BRAND_COLOR_ID }),
  ),
  vault(
    "vault.brand.color.reorder",
    "Move a brand color",
    "Moves one of the vault's brand colors to just before the brand color `before`, or last " +
      "with null. Palettes show them in this order. Answers `brandColors`, the vault's brand " +
      "colors in order.",
    object({
      id: BRAND_COLOR_ID,
      before: nullable(BRAND_COLOR_ID),
    }),
  ),
  vault(
    "vault.template.save",
    "Save as template",
    "Saves blocks of a board of the vault on screen as a template every board of the vault can " +
      "place again: each block named, everything its frames hold, and the connectors among them, " +
      "with a picture of them when a window shows the board. A vault keeps at most " +
      `${MAX_TEMPLATES} templates. Nothing on the board changes. Answers \`templates\`, the ` +
      "vault's templates by name.",
    object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
      blocks: list(text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block id" }), {
        min: 1,
        max: MAX_LOCK_BLOCKS,
        unique: true,
        description: "The blocks to save",
      }),
      name: TEMPLATE_NAME,
      description: optional(TEMPLATE_DESCRIPTION),
    }),
  ),
  vault(
    "vault.template.rename",
    "Rename a template",
    "Renames one of the vault's templates and, when given, sets what it is for. Answers " +
      "`templates`, the vault's templates by name.",
    object({
      template: TEMPLATE_ID,
      name: TEMPLATE_NAME,
      description: optional(TEMPLATE_DESCRIPTION),
    }),
  ),
  vault(
    "vault.template.remove",
    "Delete a template",
    "Removes one of the vault's templates. Boards it was placed on keep their blocks. Answers " +
      "`templates`, the vault's templates by name.",
    object({ template: TEMPLATE_ID }),
  ),
  vault(
    "vault.template.copy",
    "Copy to My templates",
    "Saves a copy of a built-in template into the vault as an ordinary template, named `name` " +
      "or the built-in's name, which can then be renamed or deleted. The built-in templates are " +
      "held back for now, so a copy of one is refused as not released yet. Answers `templates`, " +
      "the vault's templates by name.",
    object({ template: TEMPLATE_ID, name: optional(TEMPLATE_NAME) }),
  ),
  {
    ...vault(
      "vault.template.list",
      "List templates",
      "Answers the templates a board can place, without their blocks: `templates`, the vault's " +
        "own by name (id, name, description, how many blocks it holds and its preview picture's " +
        "blob when it has one), and `builtIn`, the starter templates the app ships (id, name, " +
        "description and how many blocks), which is empty while the examples are held back. " +
        "Read one's blocks with vault.template.read. Nothing changes.",
      object({}),
    ),
    effect: "read",
  },
  {
    ...vault(
      "vault.template.read",
      "Read a template",
      "Answers one of the vault's templates as `fragment`, the JSON text of its blocks, for " +
        "board.blocks.paste. A built-in template is held back for now and is refused as not " +
        "released yet. Nothing changes.",
      object({ template: TEMPLATE_ID }),
    ),
    effect: "read",
  },
  {
    ...vault(
      "vault.style.preset.list",
      "List style presets",
      "Reads the vault's style presets (#223): each id, name, the kind of block it was saved " +
        "from and its style, by name. To apply one, give its `style` to board_style_paste with " +
        "the blocks: each block takes the fields its kind takes, as one change and one undo " +
        "step. Answers `stylePresets`. Nothing changes.",
      object({}),
    ),
    effect: "read",
  },
  vault(
    "vault.style.preset.save",
    "Save style as preset",
    "Saves a style as a named preset in the vault, for everyone who opens it to apply from More " +
      "(#223): `kind` and `style` as board_style_copy answers them. A vault keeps at most 50, " +
      "and no two with names that read the same, compared as brand color names are. The id is " +
      "made when left out. Answers `stylePresets`, the vault's presets by name.",
    object({
      name: STYLE_PRESET_NAME,
      kind: STYLE_PRESET_KIND,
      style: BLOCK_STYLE,
      id: optional(STYLE_PRESET_ID),
    }),
  ),
  vault(
    "vault.style.preset.rename",
    "Rename a style preset",
    "Renames one of the vault's style presets. Answers `stylePresets`, the vault's presets by " +
      "name.",
    object({ id: STYLE_PRESET_ID, name: STYLE_PRESET_NAME }),
  ),
  vault(
    "vault.style.preset.remove",
    "Remove a style preset",
    "Takes a preset out of the vault's style presets. Blocks it was applied to keep their " +
      "style. Answers `stylePresets`, the vault's presets by name.",
    object({ id: STYLE_PRESET_ID }),
  ),
]);

/**
 * The view commands a person runs from the board: Save style as preset and Apply preset (#223),
 * Save as template, Templates and placing one (#228).
 */
export const TEMPLATE_VIEW_COMMANDS: readonly ViewCommand[] = Object.freeze([
  view(
    "app.selection.save_style_preset",
    "Save style as preset",
    "Asks for a name and saves the style of the first selected block as a preset in the vault " +
      "(#223), for everyone in it to apply from More. The board does not change.",
    NOTHING,
  ),
  view(
    "app.selection.apply_style_preset",
    "Apply preset",
    "Sets a style preset of the vault on the selected blocks as one change (#223), each taking " +
      "only the fields its kind takes, as Paste style does.",
    PRESET_INPUT,
  ),
  view(
    "app.save_template.open",
    "Save as template",
    "Opens the Save as template dialog on `blocks`, or on the selection when they are left out " +
      "(#228): the template is saved only when the person names it and presses Save.",
    SAVE_TEMPLATE_OPEN_INPUT,
  ),
  view(
    "app.templates.open",
    "Templates",
    "Opens the vault's templates (#228): each with its picture, name and what it is for, to " +
      "place on the board, rename or delete.",
    NOTHING,
  ),
  view(
    "app.template.place",
    "Place a template",
    "Places a copy of one of the vault's templates under new ids, as one change, and selects " +
      "it (#228): its top start at the board point `at`, as a drop puts it (#3431), or in the " +
      "middle of the view when `at` is left out.",
    TEMPLATE_PLACE_INPUT,
  ),
]);

/**
 * The templates plugin's commands, which join the registry while the plugin is on.
 */
export const TEMPLATES_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "templates",
  commands: Object.freeze([...TEMPLATE_VAULT_COMMANDS, ...TEMPLATE_VIEW_COMMANDS]),
});
