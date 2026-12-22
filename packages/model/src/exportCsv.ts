/**
 * @module
 *
 * A board as a CSV file, with the tags and reactions of its blocks.
 */
import { type Reaction, type Tag } from "@notorious/protocol";
import type { Block } from "./blocks/block.ts";
import { type BlockDefinition, CSV_PLACE_COLUMNS } from "./blocks/definition.ts";
import { csvTable } from "./blocks/csvText.ts";
import { CSV_STYLE_COLUMNS, csvStyleCells, exportedBlock } from "./blocks/exportParts.ts";
import { blockDefinition } from "./blocks/registry.ts";
import { NO_EXPORT_LINKS } from "./blocks/links.ts";
import { type ExportBoard, type ExportFile, safeFileName } from "./exportFiles.ts";
import type { DefinitionLookup } from "./exportJsonCanvas.ts";

/**
 * The board as CSV: a table per kind, named by the kind's plural (`Stickies.csv`), in the order the
 * protocol lists the kinds, its rows in board order from top left to bottom right. Each row
 * starts with the block's id and place (`CSV_PLACE_COLUMNS`), then its style (`CSV_STYLE_COLUMNS`),
 * then the kind's own columns, and for a kind that carries tags a last `tags` column, its tags'
 * names joined by commas (ADR-0123), and for every kind a final `reactions` column, its emoji
 * with their counts (ADR-0184). A kind
 * that writes no table, or one this build does not know, is left out. After them, a file for each
 * block that writes one of its own, named by its title, in board order: each table's rows
 * (ADR-0331).
 */
export function boardToCsv(
  board: ExportBoard,
  definitions: DefinitionLookup = blockDefinition,
): ExportFile[] {
  const tables = new Map<BlockDefinition, string[][]>();
  // The files of a block's own (a table's rows, ADR-0331), in board order.
  const ownFiles: { readonly title: string; readonly rows: readonly (readonly string[])[] }[] = [];
  const ordered = board.blocks.toSorted((first, second) =>
    first.y - second.y || first.x - second.x
  );
  for (const block of ordered) {
    const definition = definitions(block.kind);
    if (definition === undefined || "none" in definition.formats.csv) continue;
    const { columns, row, file } = definition.formats.csv;
    const exported = exportedBlock(block, definition);
    if (file !== undefined) ownFiles.push(file(exported));
    const cells = row(exported, board.links ?? NO_EXPORT_LINKS, board.results.get(block.id) ?? []);
    // A row the kind wrote short or long is fitted to its columns, so every table stays square.
    const own = columns.map((_column, index) => cells[index] ?? "");
    const tagged = definition.fields.tags === true;
    const tagColumn = tagged ? [TAGS_COLUMN] : [];
    const rows = tables.get(definition) ??
      [[...CSV_PLACE_COLUMNS, ...CSV_STYLE_COLUMNS, ...columns, ...tagColumn, REACTIONS_COLUMN]];
    const tagCell = tagged ? [tagsOf(block, board.tags).map((tag) => tag.name).join(", ")] : [];
    const reactionCell = reactionCounts(block.reactions, ", ");
    rows.push([
      ...csvPlace(block),
      ...csvStyleCells(exported, definition),
      ...own,
      ...tagCell,
      reactionCell,
    ]);
    tables.set(definition, rows);
  }
  const taken = new Set<string>();
  const kinds = [...tables].map(([definition, rows]) => ({
    name: safeFileName(capitalized(definition.noun.plural), ".csv", taken),
    text: csvTable(rows),
  }));
  return [
    ...kinds,
    ...ownFiles.map((file) => ({
      name: safeFileName(file.title, ".csv", taken),
      text: csvTable(file.rows),
    })),
  ];
}

/**
 * The last column of a table of a kind that carries tags (ADR-0123).
 */
export const TAGS_COLUMN = "tags";

/**
 * The last column of every table (ADR-0184): the block's emoji with how many reacted with each.
 */
export const REACTIONS_COLUMN = "reactions";

/**
 * Reactions as emoji with their counts, `<emoji> 3, <emoji> 1`, joined by `separator`; empty for none.
 */
export function reactionCounts(
  reactions: readonly Reaction[] | undefined,
  separator: string,
): string {
  return (reactions ?? []).map(({ emoji, by }) => `${emoji} ${by.length}`).join(separator);
}

/**
 * Reactions as a Markdown line (ADR-0184): `Reactions: <emoji> 3, <emoji> 1`; empty for none.
 */
export function reactionLine(reactions: readonly Reaction[] | undefined): string {
  const counts = reactionCounts(reactions, ", ");
  return counts === "" ? "" : `Reactions: ${counts}`;
}

/**
 * The cells every CSV row starts with: id, place and size, unturned and rounded, and the lock.
 */
function csvPlace(block: Block): string[] {
  return [
    block.id,
    String(Math.round(block.x)),
    String(Math.round(block.y)),
    String(Math.round(block.w)),
    String(Math.round(block.h)),
    String(block.locked),
  ];
}

/**
 * A word with its first letter capital: "stickies" to "Stickies".
 */
function capitalized(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * The tags `block` carries, by the board's tags (ADR-0123), in the board's order.
 */
export function tagsOf(block: Block, tags: readonly Tag[] | undefined): Tag[] {
  if (block.tags === undefined || tags === undefined) return [];
  const carried = new Set(block.tags);
  return tags.filter((tag) => carried.has(tag.id));
}

/**
 * Tags as a Markdown line of hashtags (ADR-0123): each name with its spaces as hyphens and the
 * characters a hashtag cannot hold (`#`, brackets, punctuation that ends a tag) left out, so
 * `Big idea` is `#Big-idea`; a name left with nothing is skipped. Empty for no tags.
 */
export function tagLine(tags: readonly Tag[]): string {
  return tags
    .map((tag) => tag.name.trim().replace(/\s+/g, "-").replace(/[#[\](){},.;:!?"'`]/g, ""))
    .filter((name) => name !== "")
    .map((name) => `#${name}`)
    .join(" ");
}
