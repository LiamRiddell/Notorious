/**
 * @module
 * The vault tree: the projects and boards in a vault, their names, order and nesting
 * (docs/architecture/vault-format.md). It is one CRDT document holding a movable tree, so
 * renaming or moving a board on two devices at once is an ordinary merge, never a clash of
 * folder names. Folders on disk are named by id; names live only here.
 *
 * The document also keeps the vault's settings: how long it keeps every change (`settings`),
 * its brand colors (`brandColors`, brandColors.ts), its templates (`templates`, templates.ts), its
 * style presets (`stylePresets`, stylePresets.ts) and its recipes (`recipes`, recipes.ts, ADR-0511).
 * Its `meta` map holds the tree's schema; a tree with none is schema 1, and
 * `migrateTree` brings it to TREE_SCHEMA (ADR-0182, ADR-0233).
 *
 * ```mermaid
 * flowchart LR
 *   TREE["tree: projects and boards"] --- SETTINGS["settings: retention"]
 *   SETTINGS --- BRAND["brandColors: id to name, hex, z"]
 *   BRAND --- PRESETS["stylePresets: id to name, kind, style"]
 *   PRESETS --- META["meta: schema"]
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";
import { LoroMap, LoroTree, type LoroTreeNode, type TreeID } from "loro-crdt";
import {
  BLOCK_STYLE,
  BRAND_COLOR_ID,
  BRAND_COLOR_NAME,
  type BrandColor,
  brandColorNamed,
  DEFAULT_RETENTION,
  ENTRY_ICON_PATTERN,
  ENTRY_TONE_PATTERN,
  FORMAT_VERSIONS,
  isRetention,
  MAX_BRAND_COLORS,
  MAX_ENTRY_ICON,
  MAX_ENTRY_NAME,
  MAX_STYLE_PRESETS,
  MAX_TEMPLATES,
  MY_COLOR,
  RAIL_PINNED,
  type RailLayoutSetting,
  railLayoutValue,
  readRailLayout,
  type Retention,
  STYLE_PRESET_ID,
  STYLE_PRESET_KIND,
  STYLE_PRESET_NAME,
  type StylePreset,
  stylePresetNamed,
  TEMPLATE,
  TEMPLATE_DESCRIPTION,
  TEMPLATE_FRAGMENT_BLOB,
  TEMPLATE_ID,
  TEMPLATE_NAME,
  TREE_ENTRY_PATTERN,
  type TreeEntryView,
  UNFILED_PROJECT_NAME,
  withoutHiddenCharacters,
} from "@notorious/protocol";
import {
  MAX_RECIPES,
  RECIPE,
  type Recipe,
  RECIPE_DESCRIPTION,
  RECIPE_NAME,
  type RemovedRecipe,
} from "@notorious/protocol/recipe";
import { check } from "@notorious/validation";
import { CrdtDocument, hasRoot, loroOf } from "./crdt.ts";
import { type DocumentFamily, migrateDocument } from "./migrations/family.ts";
import { TREE_MIGRATIONS } from "./migrations/treeRegistry.ts";
import type { Migration } from "./migrations/step.ts";
import {
  BRAND_COLORS_ROOT,
  placeBrandColor,
  readBrandColors,
  type StoredBrandColor,
} from "./brandColors.ts";
import { readTemplates, type StoredTemplate, TEMPLATES_ROOT } from "./templates.ts";
import {
  keepRemoval,
  readRecipe,
  readRecipes,
  readRemovedRecipes,
  RECIPES_ROOT,
  REMOVED_RECIPES_ROOT,
} from "./recipes.ts";
import { isBuiltInId } from "./builtInTemplates.ts";
import { readStylePresets, STYLE_PRESETS_ROOT } from "./stylePresets.ts";

/**
 * What a tree entry is.
 */
export type TreeKind = "project" | "board";

/**
 * One entry, as read: the shared `TREE_ENTRY` model in `@notorious/protocol`, so the tree, the
 * core that sends it and the page that reads it hold one shape.
 */
export type TreeEntry = TreeEntryView;

/**
 * What an icon name may be: a kit name or an `ms:` Material Symbols name, in lowercase words
 * joined by hyphens or underscores.
 */
export const ENTRY_ICON = ENTRY_ICON_PATTERN;

/**
 * What a tone name may be: one lowercase word.
 */
export const ENTRY_TONE = ENTRY_TONE_PATTERN;

/**
 * An entry's look as stored: a valid icon and tone, or null for either one that is not.
 */
export function readLook(
  icon: unknown,
  tone: unknown,
): { icon: string | null; tone: string | null } {
  return {
    icon: typeof icon === "string" && icon.length <= MAX_ENTRY_ICON && ENTRY_ICON.test(icon)
      ? icon
      : null,
    tone: typeof tone === "string" && ENTRY_TONE.test(tone) ? tone : null,
  };
}

/**
 * A stored name as the tree reads it. A name this tree wrote passes unchanged; one written by
 * hand or by another build loses hidden characters and broken halves of characters, and is cut
 * to MAX_NAME, so every entry reads as the shared `TREE_ENTRY` model.
 */
export function readName(name: unknown): string {
  if (typeof name !== "string") return "";
  let kept = "";
  for (const character of withoutHiddenCharacters(name.slice(0, MAX_NAME * 4), MAX_NAME)) {
    if (kept.length + character.length > MAX_NAME) break;
    kept += character;
  }
  return kept;
}

/**
 * A name is 1 to 200 characters, with no control or invisible formatting characters.
 */
export const MAX_NAME = MAX_ENTRY_NAME;
const UNFILED = UNFILED_PROJECT_NAME;
const DOCUMENT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const NODE_ID = TREE_ENTRY_PATTERN;

/**
 * True when a value is a tree entry id in Loro's form: a counter and a peer, `12@345`.
 */
function isTreeId(id: unknown): id is TreeID {
  return typeof id === "string" && NODE_ID.test(id);
}

/**
 * Why a tree edit was refused.
 */
export type TreeProblem =
  | "bad_name"
  | "missing"
  | "bad_parent"
  | "needs_parent"
  | "bad_doc_id"
  | "bad_look"
  | "bad_retention"
  | "bad_layout"
  | "newer_layout"
  | "bad_id"
  | "bad_color"
  | "duplicate"
  | "too_many_colors"
  | "too_many_templates"
  | "bad_template"
  | "too_many_recipes"
  | "bad_recipe"
  | "bad_kind"
  | "bad_style"
  | "too_many_presets"
  | "newer_schema"
  | "bad_schema"
  | "migration_failed";

/**
 * A tree edit that was refused, with the reason.
 */
export class TreeError extends ArgumentError {
  readonly problem: TreeProblem;

  constructor(problem: TreeProblem, message: string, options: { readonly cause?: unknown } = {}) {
    super({ code: "tree.refused", message, context: { problem }, cause: options.cause });
    this.name = "TreeError";
    this.problem = problem;
  }
}

/**
 * Cleans a name: trims it, folds runs of whitespace (tabs and new lines included) to one
 * space, and refuses other control, zero-width and direction-override characters, which make
 * two names look alike.
 */
export function cleanName(name: unknown): string {
  if (typeof name !== "string") throw new TreeError("bad_name", "a name must be text");
  // Invisible characters are refused before whitespace is folded, since JavaScript counts
  // some of them (the byte-order mark) as space.
  if (/[\p{Cf}\p{Cs}\p{Co}\p{Cn}]|[^\P{Cc}\t\n\r]/u.test(name)) {
    throw new TreeError("bad_name", "a name cannot hold control or invisible characters");
  }
  const cleaned = name.normalize("NFC").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0 || cleaned.length > MAX_NAME) {
    throw new TreeError("bad_name", `a name is 1 to ${MAX_NAME} characters`);
  }
  return cleaned;
}

/**
 * The vault tree of one vault.
 */
export class VaultTree {
  readonly document: CrdtDocument;

  constructor(document: CrdtDocument = CrdtDocument.create()) {
    this.document = document;
    this.#tree.enableFractionalIndex(0);
  }

  get #tree(): LoroTree {
    return loroOf(this.document).getTree("tree");
  }

  #node(id: unknown): LoroTreeNode {
    if (!isTreeId(id)) throw new TreeError("missing", "not a tree entry id");
    const tree = this.#tree;
    if (!tree.has(id) || tree.isNodeDeleted(id)) {
      throw new TreeError("missing", `no tree entry ${id}`);
    }
    const node = tree.getNodeByID(id);
    if (node === undefined) throw new TreeError("missing", `no tree entry ${id}`);
    return node;
  }

  #parent(parent: string | null | undefined): LoroTreeNode | undefined {
    if (parent === null || parent === undefined) return undefined;
    const node = this.#node(parent);
    if (node.data.get("kind") !== "project") {
      throw new TreeError("bad_parent", "only a project can hold other entries");
    }
    return node;
  }

  /**
   * Adds a project, at the top or inside another project. Returns its id.
   */
  createProject(name: string, parent: string | null = null): string {
    const clean = cleanName(name);
    const under = this.#parent(parent);
    const node = under === undefined ? this.#tree.createNode() : under.createNode();
    node.data.set("kind", "project");
    node.data.set("name", clean);
    return node.id;
  }

  /**
   * Adds a board whose document lives in `docs/<docId>/`. Returns its id.
   */
  createBoard(name: string, documentId: string, parent: string | null = null): string {
    const clean = cleanName(name);
    if (typeof documentId !== "string" || !DOCUMENT_ID.test(documentId)) {
      throw new TreeError("bad_doc_id", "a board's document id is a 26-character vault id");
    }
    const under = this.#parent(parent);
    const node = under === undefined ? this.#tree.createNode() : under.createNode();
    node.data.set("kind", "board");
    node.data.set("name", clean);
    node.data.set("doc", documentId);
    return node.id;
  }

  /**
   * The project that holds boards which had no project: the first top-level project named
   * "Unfiled", in tree order, or null when the tree has none. A project a person made with that
   * name is the one reused (ADR-0186).
   */
  unfiledProject(): string | null {
    for (const node of this.#tree.roots()) {
      if (node.data.get("kind") === "project" && readName(node.data.get("name")) === UNFILED) {
        return node.id;
      }
    }
    return null;
  }

  /**
   * The id of the Unfiled project, made at the top when the tree has none.
   */
  ensureUnfiled(): string {
    return this.unfiledProject() ?? this.createProject(UNFILED);
  }

  /**
   * Moves every top-level board into the Unfiled project, keeping their order, and answers how
   * many moved. A tree with no top-level board is left untouched (the project is not made), so
   * running it again changes nothing. Nothing is renamed or removed, and each board keeps its
   * document, star, icon and color (the migration of ADR-0186).
   */
  moveTopLevelBoardsToUnfiled(): number {
    const loose = this.#tree.roots().filter((node) => node.data.get("kind") === "board");
    if (loose.length === 0) return 0;
    const unfiled = this.#node(this.ensureUnfiled()).id;
    for (const node of loose) this.#tree.move(node.id, unfiled);
    return loose.length;
  }

  /**
   * Renames an entry.
   */
  rename(id: string, name: string): void {
    this.#node(id).data.set("name", cleanName(name));
  }

  /**
   * Sets an entry's icon and its color; null puts either back to the default.
   */
  setLook(id: string, icon: string | null, tone: string | null): void {
    const look = readLook(icon, tone);
    if ((icon !== null && look.icon === null) || (tone !== null && look.tone === null)) {
      throw new TreeError("bad_look", "an icon is a kit icon name and a color a tone name");
    }
    const data = this.#node(id).data;
    // A key set to null reads as the default; deleting it keeps the document smallest.
    for (const [key, value] of [["icon", look.icon], ["tone", look.tone]] as const) {
      if (value === null) data.delete(key);
      else data.set(key, value);
    }
  }

  /**
   * Stars an entry, or takes its star away. An unstarred entry keeps no key, so the document
   * stays smallest and older readers see nothing new.
   */
  setStar(id: string, starred: boolean): void {
    if (typeof starred !== "boolean") throw new TreeError("bad_look", "a star is true or false");
    const data = this.#node(id).data;
    if (starred) data.set("star", true);
    else data.delete("star");
  }

  /**
   * Moves an entry under a project (or to the top with null), at a position among its siblings.
   */
  move(id: string, parent: string | null, index?: number): void {
    const node = this.#node(id);
    const under = this.#parent(parent);
    if (under !== undefined) {
      // The tree refuses a move into an entry's own descendant; say so plainly.
      for (let at: LoroTreeNode | undefined = under; at !== undefined; at = at.parent()) {
        if (at.id === node.id) {
          throw new TreeError("bad_parent", "an entry cannot move inside itself");
        }
      }
    }
    const siblings = under === undefined ? this.#tree.roots().length : under.children()?.length ??
      0;
    if (index !== undefined && (!Number.isInteger(index) || index < 0 || index > siblings)) {
      throw new TreeError("bad_parent", `position must be a whole number from 0 to ${siblings}`);
    }
    this.#tree.move(node.id, under?.id, index);
  }

  /**
   * Removes an entry and everything inside it. Board documents stay on disk for history.
   */
  remove(id: string): void {
    this.#tree.delete(this.#node(id).id);
  }

  /**
   * Every entry, parents before children, siblings in order.
   */
  entries(): TreeEntry[] {
    const out: TreeEntry[] = [];
    const walk = (nodes: LoroTreeNode[] | undefined, parent: string | null) => {
      (nodes ?? []).forEach((node, index) => {
        const kind = node.data.get("kind");
        const name = node.data.get("name");
        const document = node.data.get("doc");
        if (kind !== "project" && kind !== "board") return;
        out.push({
          id: node.id,
          kind,
          name: readName(name),
          parent,
          index,
          documentId: kind === "board" && typeof document === "string" && DOCUMENT_ID.test(document)
            ? document
            : null,
          ...readLook(node.data.get("icon"), node.data.get("tone")),
          // Only a stored `true` is a star; any other value reads as none.
          ...(node.data.get("star") === true ? { starred: true } : {}),
        });
        walk(node.children(), node.id);
      });
    };
    walk(this.#tree.roots(), null);
    return out;
  }

  /**
   * How long the vault keeps every change. A vault that never set one, or holds a value this
   * build does not know (from a newer one), reads as the default.
   */
  retention(): Retention {
    const stored = loroOf(this.document).getMap("settings").get("retention");
    return isRetention(stored) ? stored : DEFAULT_RETENTION;
  }

  /**
   * Sets how long the vault keeps every change. Two devices setting it at once settle on one
   * choice, the same on both, as any other edit of the tree does.
   */
  setRetention(retention: Retention): void {
    if (!isRetention(retention)) {
      throw new TreeError("bad_retention", "retention is 7d, 30d, 90d or forever");
    }
    loroOf(this.document).getMap("settings").set("retention", retention);
  }

  /**
   * What the vault keeps for the rail's pinned tools and their order (ADR-0465): none, a layout, one
   * of a later version, or one that does not read. Reading changes nothing.
   */
  railLayout(): RailLayoutSetting {
    return readRailLayout(loroOf(this.document).getMap("settings").get("railLayout"));
  }

  /**
   * Sets the rail's pinned tools and their order, one plain value written whole, so two devices
   * setting it at once settle on one list. Refused with `bad_layout` for a list that does not read
   * (a repeated id, an id out of form, over MAX_PINNED_TOOLS) and with `newer_layout` while the
   * vault holds a layout of a later version, which this build never writes over.
   */
  setRailLayout(pinned: readonly string[]): void {
    const read = check(RAIL_PINNED, pinned);
    if (!read.ok || new Set(read.value).size !== read.value.length) {
      throw new TreeError("bad_layout", "the rail layout is a list of distinct tool ids");
    }
    if (this.railLayout().state === "newer") {
      throw new TreeError("newer_layout", "the vault's rail layout was made by a newer Notorious");
    }
    loroOf(this.document).getMap("settings").set("railLayout", railLayoutValue(read.value));
  }

  /**
   * The document's `brandColors` root map, or null when no brand color was ever written and
   * `create` is false. Only a write makes it, so reading a vault never changes its bytes.
   */
  #brandRoot(create: boolean): LoroMap | null {
    const loro = loroOf(this.document);
    if (!create && !hasRoot(loro, BRAND_COLORS_ROOT)) return null;
    return loro.getMap(BRAND_COLORS_ROOT);
  }

  /**
   * The stored brand colors with their keys, in order, the lowest MAX_BRAND_COLORS of them.
   */
  #storedBrandColors(): StoredBrandColor[] {
    return readBrandColors(this.#brandRoot(false));
  }

  /**
   * The vault's brand colors in their order (#221, ADR-0182): each id, name and hex, at most
   * MAX_BRAND_COLORS. An entry that cannot be read is left out.
   */
  brandColors(): BrandColor[] {
    return this.#storedBrandColors().map(({ id, name, hex }) => ({ id, name, hex }));
  }

  /**
   * One stored brand color's own map, refused with `missing` for an id the vault's brand colors
   * do not hold.
   */
  #brandColor(id: unknown): LoroMap {
    const known = typeof id === "string" &&
      this.#storedBrandColors().some((color) => color.id === id);
    const value: unknown = known ? this.#brandRoot(false)?.get(id) : undefined;
    if (!(value instanceof LoroMap)) throw new TreeError("missing", "no such brand color");
    return value;
  }

  /**
   * Adds a brand color with id `id`, before the color `before` or last. Refused with `bad_id`
   * for an id that is not one, `bad_name` for a name that is not 1 to 64 plain characters,
   * `bad_color` for a hex that is not `#rrggbb` in lower case, `duplicate` for an id the vault
   * holds or a name another color reads as (any case or look-alike), `too_many_colors` past
   * MAX_BRAND_COLORS, and `missing` for a `before` the vault does not hold.
   */
  addBrandColor(id: string, name: string, hex: string, before: string | null = null): void {
    if (!check(BRAND_COLOR_ID, id).ok) throw new TreeError("bad_id", "not a brand color id");
    const cleaned = checkBrandName(name);
    if (!check(MY_COLOR, hex).ok) {
      throw new TreeError("bad_color", "a brand color is #rrggbb in lower case");
    }
    const colors = this.#storedBrandColors();
    if (this.#brandRoot(false)?.get(id) !== undefined) {
      throw new TreeError("duplicate", `a brand color ${id} exists`);
    }
    refuseNamed(colors, cleaned);
    if (colors.length >= MAX_BRAND_COLORS) {
      throw new TreeError("too_many_colors", `a vault keeps at most ${MAX_BRAND_COLORS} colors`);
    }
    const placement = placeBrandColor(colors, gapBefore(colors, before));
    this.#renumber(placement.renumbered);
    const color = this.#brandRoot(true)?.setContainer(id, new LoroMap());
    color?.set("name", cleaned);
    color?.set("hex", hex);
    color?.set("z", placement.z);
  }

  /**
   * Gives colors the new keys a placement made room with.
   */
  #renumber(renumbered: readonly { readonly id: string; readonly z: string }[]): void {
    for (const { id, z } of renumbered) this.#brandColor(id).set("z", z);
  }

  /**
   * Renames a brand color. Refused with `missing` for no such color, `bad_name` for a name that
   * is not 1 to 64 plain characters and `duplicate` for one another color reads as. Blocks store
   * the hex, so none of them changes.
   */
  renameBrandColor(id: string, name: string): void {
    const color = this.#brandColor(id);
    const cleaned = checkBrandName(name);
    refuseNamed(this.#storedBrandColors(), cleaned, id);
    color.set("name", cleaned);
  }

  /**
   * Removes a brand color. Refused with `missing` for no such color. Blocks that use its hex keep
   * it.
   */
  removeBrandColor(id: string): void {
    this.#brandColor(id);
    this.#brandRoot(false)?.delete(id);
  }

  /**
   * Moves a brand color to just before the color `before`, or last for null. Refused with
   * `missing` for either color the vault does not hold. Placing a color before itself changes
   * nothing.
   */
  reorderBrandColor(id: string, before: string | null): void {
    const color = this.#brandColor(id);
    if (before === id) return;
    const others = this.#storedBrandColors().filter((one) => one.id !== id);
    const placement = placeBrandColor(others, gapBefore(others, before));
    this.#renumber(placement.renumbered);
    color.set("z", placement.z);
  }

  /**
   * The document's `templates` root map, or null when no template was ever written and `create`
   * is false (#228). Only a write makes it.
   */
  #templateRoot(create: boolean): LoroMap | null {
    const loro = loroOf(this.document);
    if (!create && !hasRoot(loro, TEMPLATES_ROOT)) return null;
    return loro.getMap(TEMPLATES_ROOT);
  }

  /**
   * The vault's templates by name, each with the blob of its fragment, at most MAX_TEMPLATES
   * (#228, ADR-0232). An entry that cannot be read is left out.
   */
  templates(): StoredTemplate[] {
    return readTemplates(this.#templateRoot(false));
  }

  /**
   * One stored template's own map, refused with `missing` for an id the vault does not hold.
   */
  #template(id: unknown): LoroMap {
    const known = typeof id === "string" && this.templates().some((template) => template.id === id);
    const value: unknown = known ? this.#templateRoot(false)?.get(id) : undefined;
    if (!(value instanceof LoroMap)) throw new TreeError("missing", "no such template");
    return value;
  }

  /**
   * The document's `recipes` root map, or null when no recipe was ever written and `create` is
   * false (ADR-0511). Only a write makes it.
   */
  #recipeRoot(create: boolean): LoroMap | null {
    const loro = loroOf(this.document);
    if (!create && !hasRoot(loro, RECIPES_ROOT)) return null;
    return loro.getMap(RECIPES_ROOT);
  }

  /**
   * The vault's recipes by name, each with the blob of its latest script, at most MAX_RECIPES
   * (ADR-0511). An entry that cannot be read, a header that claims more than the schema allows
   * among them, is left out and never rewritten by a read.
   */
  recipes(): Recipe[] {
    return readRecipes(this.#recipeRoot(false));
  }

  /**
   * One stored recipe's own map, refused with `missing` for an id the vault does not hold.
   */
  #recipe(id: unknown): LoroMap {
    const known = typeof id === "string" && this.recipes().some((recipe) => recipe.id === id);
    const value: unknown = known ? this.#recipeRoot(false)?.get(id) : undefined;
    if (!(value instanceof LoroMap)) throw new TreeError("missing", "no such recipe");
    return value;
  }

  /**
   * Adds recipe `recipe`, whose script blob is already stored. Refused with `bad_recipe` for one
   * that does not read as a recipe, `duplicate` for an id the vault holds, and `too_many_recipes`
   * past MAX_RECIPES.
   */
  addRecipe(recipe: Recipe): void {
    const read = readRecipeInput(recipe);
    if (this.#recipeRoot(false)?.get(read.id) !== undefined) {
      throw new TreeError("duplicate", `a recipe ${read.id} exists`);
    }
    if (this.recipes().length >= MAX_RECIPES) {
      throw new TreeError("too_many_recipes", `a vault keeps at most ${MAX_RECIPES} recipes`);
    }
    const stored = this.#recipeRoot(true)?.setContainer(read.id, new LoroMap());
    stored?.set("name", read.name);
    stored?.set("description", read.description);
    stored?.set("author", read.author);
    stored?.set("scope", read.scope);
    stored?.set("script", read.script);
  }

  /**
   * Points recipe `id` at a new version of its script: the new blob, who saved it and the scope it
   * was saved under (ADR-0511 decision 3). The old blob stays. Refused with `missing` for no such
   * recipe and `bad_recipe` for a header or a blob that does not read.
   */
  updateRecipe(id: string, update: Pick<Recipe, "script" | "author" | "scope">): void {
    const stored = this.#recipe(id);
    const current = readRecipe(id, stored);
    if (current === undefined) throw new TreeError("missing", "no such recipe");
    const read = readRecipeInput({ ...current, ...update });
    stored.set("author", read.author);
    stored.set("scope", read.scope);
    stored.set("script", read.script);
  }

  /**
   * Renames a recipe and, when given, sets its description. Refused with `missing` for no such
   * recipe and `bad_name` for a name or a description that does not read as one.
   */
  renameRecipe(id: string, name: string, description?: string): void {
    const recipe = this.#recipe(id);
    const named = check(RECIPE_NAME, name);
    if (!named.ok) throw new TreeError("bad_name", "a recipe's name is 1 to 120 characters");
    const described = description === undefined ? null : check(RECIPE_DESCRIPTION, description);
    if (described !== null && !described.ok) {
      throw new TreeError("bad_name", "a recipe's description is at most 500 characters");
    }
    recipe.set("name", named.value);
    if (described !== null && described.ok) recipe.set("description", described.value);
  }

  /**
   * Removes a recipe and keeps a record of it as removed at `at` milliseconds (0 when not known),
   * so it can be put back (ADR-0604). Refused with `missing` for no such recipe. Its blobs stay,
   * as every blob does.
   */
  removeRecipe(id: string, at = 0): void {
    const recipe = readRecipe(id, this.#recipe(id));
    if (recipe === undefined) throw new TreeError("missing", "no such recipe");
    const loro = loroOf(this.document);
    keepRemoval(loro.getMap(REMOVED_RECIPES_ROOT), recipe, at);
    this.#recipeRoot(false)?.delete(id);
  }

  /**
   * The recipes the vault kept when they were removed, the latest first, at most MAX_RECIPES.
   */
  removedRecipes(): RemovedRecipe[] {
    const loro = loroOf(this.document);
    return readRemovedRecipes(
      hasRoot(loro, REMOVED_RECIPES_ROOT) ? loro.getMap(REMOVED_RECIPES_ROOT) : null,
    );
  }

  /**
   * Puts a removed recipe back as the same recipe: its id, name, description, author, scope and
   * script. Refused with `missing` for no kept removal, `duplicate` when a recipe holds the id or
   * is named alike now (a rename of another recipe to its name since), and `too_many_recipes`.
   */
  restoreRecipe(id: string): void {
    const kept = this.removedRecipes().find((each) => each.id === id);
    if (kept === undefined) throw new TreeError("missing", "no such removed recipe");
    const alike = (name: string) =>
      name.localeCompare(kept.name, "en", { sensitivity: "base" }) === 0;
    if (this.recipes().some((each) => alike(each.name))) {
      throw new TreeError("duplicate", "a recipe with that name exists; rename it first");
    }
    const { name, description, author, scope, script } = kept;
    this.addRecipe({ id, name, description, author, scope, script });
    loroOf(this.document).getMap(REMOVED_RECIPES_ROOT).delete(id);
  }

  /**
   * The document's `stylePresets` root map, or null when no preset was ever written and `create`
   * is false. Only a write makes it, so reading a vault never changes its bytes.
   */
  #presetRoot(create: boolean): LoroMap | null {
    const loro = loroOf(this.document);
    if (!create && !hasRoot(loro, STYLE_PRESETS_ROOT)) return null;
    return loro.getMap(STYLE_PRESETS_ROOT);
  }

  /**
   * The vault's style presets by name (#223, ADR-0233), at most MAX_STYLE_PRESETS. An entry that
   * cannot be read is left out, and a style field this build cannot read is left out of its style.
   */
  stylePresets(): StylePreset[] {
    return readStylePresets(this.#presetRoot(false));
  }

  /**
   * One stored preset's own map, refused with `missing` for an id the vault's presets do not hold.
   */
  #stylePreset(id: unknown): LoroMap {
    const known = typeof id === "string" && this.stylePresets().some((one) => one.id === id);
    const value: unknown = known ? this.#presetRoot(false)?.get(id) : undefined;
    if (!(value instanceof LoroMap)) throw new TreeError("missing", "no such style preset");
    return value;
  }

  /**
   * Adds template `template`, whose fragment and preview blobs are already stored. Refused with
   * `bad_id`, `bad_name` or `bad_template` for a template that does not read as one, `duplicate`
   * for an id the vault holds, and `too_many_templates` past MAX_TEMPLATES.
   */
  addTemplate(template: StoredTemplate): void {
    const read = readTemplateInput(template);
    if (this.#templateRoot(false)?.get(read.id) !== undefined) {
      throw new TreeError("duplicate", `a template ${read.id} exists`);
    }
    if (this.templates().length >= MAX_TEMPLATES) {
      throw new TreeError("too_many_templates", `a vault keeps at most ${MAX_TEMPLATES} templates`);
    }
    const stored = this.#templateRoot(true)?.setContainer(read.id, new LoroMap());
    stored?.set("name", read.name);
    stored?.set("description", read.description);
    stored?.set("blocks", read.blocks);
    stored?.set("fragment", read.fragment);
    if (read.preview !== undefined) stored?.set("preview", read.preview);
  }

  /**
   * Renames a template and, when given, sets its description. Refused with `missing` for no such
   * template and `bad_name` for a name or a description that does not read as one.
   */
  renameTemplate(id: string, name: string, description?: string): void {
    const template = this.#template(id);
    const named = check(TEMPLATE_NAME, name);
    if (!named.ok) throw new TreeError("bad_name", "a template's name is 1 to 120 characters");
    const described = description === undefined ? null : check(TEMPLATE_DESCRIPTION, description);
    if (described !== null && !described.ok) {
      throw new TreeError("bad_name", "a template's description is at most 500 characters");
    }
    template.set("name", named.value);
    if (described !== null && described.ok) template.set("description", described.value);
  }

  /**
   * Removes a template. Refused with `missing` for no such template. Its blobs stay, as every
   * blob does; boards it was placed on keep their blocks.
   */
  removeTemplate(id: string): void {
    this.#template(id);
    this.#templateRoot(false)?.delete(id);
  }

  /**
   * Saves a style preset with id `id`: the style a block of `kind` showed. Refused with `bad_id`
   * for an id that is not one, `bad_name` for a name that is not 1 to 64 plain characters,
   * `bad_kind` for a kind that is not a block kind's name, `bad_style` for a style that is not
   * one, `duplicate` for an id the vault holds or a name another preset reads as (any case or
   * look-alike) and `too_many_presets` past MAX_STYLE_PRESETS.
   */
  saveStylePreset(id: string, name: string, kind: string, style: unknown): void {
    if (!check(STYLE_PRESET_ID, id).ok) throw new TreeError("bad_id", "not a style preset id");
    const cleaned = checkPresetName(name);
    if (!check(STYLE_PRESET_KIND, kind).ok) {
      throw new TreeError("bad_kind", "a preset's kind is a block kind's name");
    }
    const read = check(BLOCK_STYLE, style);
    if (!read.ok) throw new TreeError("bad_style", "not a block's style");
    const presets = this.stylePresets();
    if (this.#presetRoot(false)?.get(id) !== undefined) {
      throw new TreeError("duplicate", `a style preset ${id} exists`);
    }
    refusePresetNamed(presets, cleaned);
    if (presets.length >= MAX_STYLE_PRESETS) {
      throw new TreeError(
        "too_many_presets",
        `a vault keeps at most ${MAX_STYLE_PRESETS} style presets`,
      );
    }
    const preset = this.#presetRoot(true)?.setContainer(id, new LoroMap());
    preset?.set("name", cleaned);
    preset?.set("kind", kind);
    preset?.set("style", read.value);
  }

  /**
   * Renames a style preset. Refused with `missing` for no such preset, `bad_name` for a name that
   * is not 1 to 64 plain characters and `duplicate` for one another preset reads as.
   */
  renameStylePreset(id: string, name: string): void {
    const preset = this.#stylePreset(id);
    const cleaned = checkPresetName(name);
    refusePresetNamed(this.stylePresets(), cleaned, id);
    preset.set("name", cleaned);
  }

  /**
   * Removes a style preset. Refused with `missing` for no such preset. Blocks it was applied to
   * keep their style.
   */
  removeStylePreset(id: string): void {
    this.#stylePreset(id);
    this.#presetRoot(false)?.delete(id);
  }

  /**
   * Commits the pending edits as one change.
   */
  commit(message?: string): void {
    this.document.commit(message);
  }
}

/**
 * A template to add, checked as a whole: refused with `bad_id`, `bad_name` or `bad_template`.
 */
function readTemplateInput(template: StoredTemplate): StoredTemplate {
  if (!check(TEMPLATE_ID, template.id).ok) throw new TreeError("bad_id", "not a template id");
  // The built-in templates' ids are kept for them (ADR-0242), so a vault's never shadows one.
  if (isBuiltInId(template.id)) throw new TreeError("bad_id", "builtin- ids are the app's own");
  if (!check(TEMPLATE_NAME, template.name).ok) {
    throw new TreeError("bad_name", "a template's name is 1 to 120 characters, shown as written");
  }
  const { fragment, ...shown } = template;
  const read = check(TEMPLATE, shown);
  const blob = check(TEMPLATE_FRAGMENT_BLOB, fragment);
  if (!read.ok || !blob.ok) throw new TreeError("bad_template", "not a template");
  return { ...read.value, fragment: blob.value };
}

/**
 * A recipe to store, checked as a whole: refused with `bad_recipe`.
 */
function readRecipeInput(recipe: Recipe): Recipe {
  const read = check(RECIPE, recipe);
  if (!read.ok) throw new TreeError("bad_recipe", "not a recipe: its header or its script blob");
  return read.value;
}

/**
 * A brand color's name checked: 1 to 64 characters, shown as written. Refused with `bad_name`.
 */
function checkBrandName(name: unknown): string {
  const read = check(BRAND_COLOR_NAME, name);
  if (!read.ok) {
    throw new TreeError("bad_name", "a brand color's name is 1 to 64 characters, shown as written");
  }
  return read.value;
}

/**
 * A style preset's name checked: 1 to 64 characters, shown as written. Refused with `bad_name`.
 */
function checkPresetName(name: unknown): string {
  const read = check(STYLE_PRESET_NAME, name);
  if (!read.ok) {
    throw new TreeError(
      "bad_name",
      "a style preset's name is 1 to 64 characters, shown as written",
    );
  }
  return read.value;
}

/**
 * Refuses with `duplicate` a name that another style preset reads as, any case or look-alike.
 */
function refusePresetNamed(presets: readonly StylePreset[], name: string, except?: string): void {
  const same = stylePresetNamed(presets, name, except);
  if (same !== undefined) {
    throw new TreeError("duplicate", `a style preset named ${same.name} exists`);
  }
}

/**
 * Refuses with `duplicate` a name that another brand color reads as, any case or look-alike.
 */
function refuseNamed(colors: readonly BrandColor[], name: string, except?: string): void {
  const same = brandColorNamed(colors, name, except);
  if (same !== undefined) {
    throw new TreeError("duplicate", `a brand color named ${same.name} exists`);
  }
}

/**
 * Where a color goes among `colors`: just before `before`, or last for null. Refused with
 * `missing` for a `before` that is not among them.
 */
function gapBefore(colors: readonly StoredBrandColor[], before: string | null): number {
  if (before === null) return colors.length;
  const gap = colors.findIndex((color) => color.id === before);
  if (gap < 0) throw new TreeError("missing", "no such brand color to place it before");
  return gap;
}

/**
 * The tree schema this build writes and reads. Vault format 3 started it again at 1 (ADR-0404 §1),
 * holding brand colors (ADR-0182), templates (#228, ADR-0232) and style presets (#223, ADR-0233);
 * a tree that names no schema is schema 1.
 */
export const TREE_SCHEMA = FORMAT_VERSIONS.treeSchema;

/**
 * Reads a tree's schema version, 1 for a tree that names none, refusing one this build cannot
 * read with `newer_schema` and one that is not a whole number with `bad_schema`.
 */
export function readTreeSchema(document: CrdtDocument, current: number = TREE_SCHEMA): number {
  const loro = loroOf(document);
  if (!hasRoot(loro, "meta")) return 1;
  const schema: unknown = loro.getMap("meta").get("schema");
  if (schema === undefined) return 1;
  if (typeof schema !== "number" || !Number.isSafeInteger(schema) || schema < 1) {
    throw new TreeError("bad_schema", "the vault tree's schema is not a whole number");
  }
  if (schema > current) {
    throw new TreeError(
      "newer_schema",
      `this vault's tree uses schema ${schema}, made by a newer Notorious; this version reads up to ${current}`,
    );
  }
  return schema;
}

/**
 * The tree as the shared migration engine sees a document family (migrations/family.ts).
 */
const TREE_FAMILY: DocumentFamily = {
  name: "tree",
  noun: "vault tree schema",
  message: "tree.migrated",
  read: readTreeSchema,
  refuse: (problem, message) => new TreeError(problem, message),
};

/**
 * Brings a tree up to TREE_SCHEMA through the tree's registry (ADR-0305), as one ordinary change
 * with no writer (`tree.migrated:from->to`) saved like any other, and answers the schema it had.
 * Writing the new number is what makes a build that reads only an older
 * schema refuse a newer tree by name, rather than miss what that tree holds. The steps write the
 * same value on every replica, so two devices that migrate at once merge to one tree.
 */
export function migrateTree(
  document: CrdtDocument,
  steps: readonly Migration[] = TREE_MIGRATIONS,
  current: number = TREE_SCHEMA,
): number {
  const schema = readTreeSchema(document, current);
  migrateDocument(TREE_FAMILY, document, steps, current);
  return schema;
}
