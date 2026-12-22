/**
 * @module
 *
 * A whole vault's export: every board, the brand colors, the style presets and the templates.
 */
import { type BrandColor, type ExportFormat, type StylePreset } from "@notorious/protocol";
import { withKeptColors } from "./blocks/exportParts.ts";
import { blockDefinition } from "./blocks/registry.ts";
import { IMAGE_FOLDER } from "./blocks/picture.ts";
import { ROW_FILE_FOLDER } from "./blocks/tableLayout.ts";
import { contentLinksOf } from "./exportContentLinks.ts";
import {
  type ExportLinks,
  NO_EXPORT_LINKS,
  NO_VAULT_BOARDS,
  type VaultBoards,
} from "./blocks/links.ts";
import {
  type ExportBoard,
  type ExportFile,
  type ExportRename,
  pictureFiles,
  safeFileName,
} from "./exportFiles.ts";
import { boardToJsonCanvas } from "./exportJsonCanvas.ts";
import { boardToMarkdown } from "./exportMarkdown.ts";
import { boardToCsv } from "./exportCsv.ts";

/**
 * A board in a project or vault export, with the folders it sits in, outermost first.
 */
export interface ExportBoardAt {
  readonly folders: readonly string[];
  readonly board: ExportBoard;
}

/**
 * The separator between the folders of a file's place in an export, the same on every system.
 */
export const EXPORT_PATH_SEPARATOR = "/";

/**
 * The file a vault's export keeps its brand colors in, at the export's top (ADR-0182).
 */
export const BRAND_COLORS_FILE = "brand-colors.json";

/**
 * A vault's brand colors as the export writes them: a JSON list of each color's id, name and
 * hex, in their order, two spaces deep.
 */
export function brandColorsJson(colors: readonly BrandColor[]): string {
  const listed = colors.map(({ id, name, hex }) => ({ id, name, hex }));
  return `${JSON.stringify(listed, null, 2)}
`;
}

/**
 * The file a vault's export keeps its style presets in, at the export's top (ADR-0233).
 */
export const STYLE_PRESETS_FILE = "style-presets.json";

/**
 * A vault's style presets as the export writes them: a JSON list of each preset's id, name, kind
 * and style, by name, two spaces deep.
 */
export function stylePresetsJson(presets: readonly StylePreset[]): string {
  const listed = presets.map(({ id, name, kind, style }) => ({ id, name, kind, style }));
  return `${JSON.stringify(listed, null, 2)}
`;
}

/**
 * The brand colors' file at the top of an export named `root`, or none for a vault with none.
 */
function brandColorsFile(root: string, colors: readonly BrandColor[]): ExportFile[] {
  if (colors.length === 0) return [];
  return [{
    name: `${root}${EXPORT_PATH_SEPARATOR}${BRAND_COLORS_FILE}`,
    text: brandColorsJson(colors),
  }];
}

/**
 * The style presets' file at the top of an export named `root`, or none for a vault with none.
 */
function stylePresetsFile(root: string, presets: readonly StylePreset[]): ExportFile[] {
  if (presets.length === 0) return [];
  return [{
    name: `${root}${EXPORT_PATH_SEPARATOR}${STYLE_PRESETS_FILE}`,
    text: stylePresetsJson(presets),
  }];
}

/**
 * The folder a vault's export keeps its templates in, at the export's top (#228, ADR-0232).
 */
export const TEMPLATES_FOLDER = "templates";

/**
 * The format a template's exported file names, beside its version.
 */
export const TEMPLATE_FILE_FORMAT = "notorious.template";

/**
 * A template as a vault's export writes it: its name, what it is for, and its blocks as the
 * fragment a copy makes.
 */
export interface ExportTemplate {
  readonly name: string;
  readonly description: string;
  readonly fragment: unknown;
}

/**
 * A template's file: `{ format, version, name, description, fragment }` as JSON, two spaces deep.
 * The fragment is the one a copy makes (docs/architecture/vault-format.md), so a paste reads it.
 */
export function templateJson(template: ExportTemplate): string {
  const { name, description, fragment } = template;
  const file = { format: TEMPLATE_FILE_FORMAT, version: 1, name, description, fragment };
  return `${JSON.stringify(file, null, 2)}
`;
}

/**
 * The templates' files in the `templates` folder at the top of an export named `root`, each named
 * after its template, made safe and numbered when two read the same; none for a vault with none.
 */
function templateFiles(
  root: string,
  templates: readonly ExportTemplate[],
  renamed?: ExportRename[],
): ExportFile[] {
  const taken = new Set<string>();
  return templates.map((template) => ({
    name: [root, TEMPLATES_FOLDER, safeFileName(template.name, ".json", taken, renamed)].join(
      EXPORT_PATH_SEPARATOR,
    ),
    text: templateJson(template),
  }));
}

/**
 * The files at the top of a vault's export beside its boards: its brand colors' file, its
 * templates' folder and its style presets' file, whose names `taken` then keeps from the boards
 * and projects there.
 */
function topFiles(
  root: string,
  settings: VaultExportSettings,
  taken: Set<string>,
  renamed?: ExportRename[],
): ExportFile[] {
  const brand = brandColorsFile(root, settings.brandColors);
  if (brand.length > 0) taken.add(BRAND_COLORS_FILE);
  const saved = templateFiles(root, settings.templates, renamed);
  if (saved.length > 0) taken.add(TEMPLATES_FOLDER);
  const presets = stylePresetsFile(root, settings.stylePresets);
  if (presets.length > 0) taken.add(STYLE_PRESETS_FILE);
  return [...brand, ...saved, ...presets];
}

/**
 * What a vault's export writes at its top beside its boards.
 */
interface VaultExportSettings {
  readonly brandColors: readonly BrandColor[];
  readonly templates: readonly ExportTemplate[];
  readonly stylePresets: readonly StylePreset[];
}

/**
 * Every file of a project's or a vault's export: one folder named after it, a folder per
 * project inside, and in each a `.canvas` file per board (JSON Canvas) or a folder per board of
 * notes (Markdown). Every name is made safe, and names that clash in one folder are numbered. A
 * vault's export with brand colors writes them as `brand-colors.json` at its top, one with
 * templates writes each as a JSON file in `templates` there, and one with style presets writes
 * them as `style-presets.json`. Each name changed so every system accepts it is told to
 * `renamed` (#1381).
 */
export function exportCollection(
  name: string,
  boards: readonly ExportBoardAt[],
  format: ExportFormat,
  vault: VaultBoards = NO_VAULT_BOARDS,
  brandColors: readonly BrandColor[] = [],
  templates: readonly ExportTemplate[] = [],
  stylePresets: readonly StylePreset[] = [],
  renamed?: ExportRename[],
  content: ReadonlyMap<string, string> = new Map(),
): ExportFile[] {
  // The names already used in each folder, by the folder's path.
  const takenIn = new Map<string, Set<string>>();
  const taken = (path: string): Set<string> => {
    const known = takenIn.get(path);
    if (known !== undefined) return known;
    const made = new Set<string>();
    takenIn.set(path, made);
    return made;
  };
  const folderNames = new Map<string, string>();
  // A folder keeps one safe name, however many boards are in it.
  const folderPath = (parent: string, folder: string) => {
    const key = `${parent}${EXPORT_PATH_SEPARATOR}${folder}`;
    const known = folderNames.get(key);
    if (known !== undefined) return known;
    const safe = safeFileName(folder, "", taken(parent), renamed);
    const made = `${parent}${EXPORT_PATH_SEPARATOR}${safe}`;
    folderNames.set(key, made);
    return made;
  };
  const root = safeFileName(name, "", new Set(), renamed);
  // The pictures' folder, the brand colors' file and the templates' folder keep their names: a
  // project or board named the same is numbered beside them.
  taken(root).add(IMAGE_FOLDER);
  taken(root).add(ROW_FILE_FOLDER);
  const contentOf = contentLinksOf(root, format, content, taken(root));
  const tops = topFiles(root, { brandColors, templates, stylePresets }, taken(root), renamed);
  // Every board's place is chosen first, so a board link names the file its board is written to
  // whichever comes first.
  const placed = boards.map((item) => {
    const place = item.folders.reduce(folderPath, root);
    return format === "canvas"
      ? {
        item,
        path: `${place}${EXPORT_PATH_SEPARATOR}${
          safeFileName(item.board.name, ".canvas", taken(place), renamed)
        }`,
      }
      : { item, path: folderPath(place, item.board.name) };
  });
  const links = exportLinks(vault, format === "canvas" ? writtenBoards(placed, root) : new Map());
  const files = placed.flatMap(({ item, path }) => {
    const board = { ...item.board, links, content: contentOf(item.board.id, path) };
    if (format === "canvas") return [{ name: path, text: boardToJsonCanvas(board) }];
    // Each board's folder holds its files, and the pictures its Markdown and CSV link to.
    return exportBoard(board, format, renamed).map((file) => ({
      ...file,
      name: `${path}${EXPORT_PATH_SEPARATOR}${file.name}`,
    }));
  });
  // A JSON Canvas file names a picture from the export's own folder, as it names a board.
  const blocks = boards.flatMap((item) => item.board.blocks);
  return [...files, ...(format === "canvas" ? pictureFiles(blocks, root) : []), ...tops];
}

/**
 * Where each board is written, by its document id, from the export's own folder, as Obsidian
 * reads a canvas's files and a board link names them.
 */
function writtenBoards(
  placed: readonly { readonly item: ExportBoardAt; readonly path: string }[],
  root: string,
): Map<string, string> {
  const written = new Map<string, string>();
  for (const { item, path } of placed) {
    if (item.board.id !== undefined) written.set(item.board.id, path.slice(root.length + 1));
  }
  return written;
}

/**
 * What each board link's target stands for in an export: the board as the vault knows it, named
 * by the `.canvas` file the export writes for it (`written`, by document id), or by the file it
 * would have beside the board that links to it; its Markdown file by its name (`Budget.md`). A
 * board in Recently deleted or one the vault does not hold is written by neither, and its card
 * as text.
 */
export function exportLinks(
  vault: VaultBoards,
  written: ReadonlyMap<string, string> = new Map(),
): ExportLinks {
  return (target) => {
    // A board outside the reader's scope is written as what it is: not available, with no name.
    if (vault.hides?.(target) === true) {
      return { state: "hidden", name: null, canvas: null, markdown: null };
    }
    const board = vault.board(target);
    if (board === undefined) return NO_EXPORT_LINKS(target);
    if (board.deleted) return { state: "deleted", name: board.name, canvas: null, markdown: null };
    return {
      state: "ok",
      name: board.name,
      canvas: written.get(target) ?? safeFileName(board.name, ".canvas", new Set()),
      markdown: safeFileName(board.name, ".md", new Set()),
    };
  };
}

/**
 * How each format writes a board, keyed by format, so a format with no writer fails to compile.
 * Each writer asks every kind's definition what it writes; none names a kind itself.
 */
const BOARD_WRITERS: {
  readonly [F in ExportFormat]: (board: ExportBoard, renamed?: ExportRename[]) => ExportFile[];
} = {
  canvas: (board, renamed) => [{
    name: safeFileName(board.name, ".canvas", new Set(), renamed),
    text: boardToJsonCanvas(board),
  }],
  markdown: (board, renamed) => boardToMarkdown(board, blockDefinition, renamed),
  // A table is named by its kind, never by anything a person typed.
  csv: (board) => boardToCsv(board),
};

/**
 * Every file of a board's export in `format`, and a copy of each picture its images show in
 * `images`, beside them (ADR-0117). Each name changed so every system accepts it is told to
 * `renamed` (#1381).
 */
export function exportBoard(
  board: ExportBoard,
  format: ExportFormat,
  renamed?: ExportRename[],
  options: { readonly keepColors?: boolean } = {},
): ExportFile[] {
  const write = () => BOARD_WRITERS[format](board, renamed);
  // Keep colors (#1743, text.md section 14): off unless asked, Markdown then carries colors as HTML.
  const files = options.keepColors === true ? withKeptColors(write) : write();
  return [...files, ...pictureFiles(board.blocks, "")];
}
