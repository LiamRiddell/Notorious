/**
 * @module
 *
 * A board as Markdown: its text and its connections.
 */
import {
  type CommentThreadView,
  DEFAULT_LAYER,
  DEFAULT_LAYER_ID,
  labelsOf,
  type Layer,
} from "@notorious/protocol";
import type { Connector } from "./boardTypes.ts";
import type { Block } from "./blocks/block.ts";
import { exportedBlock, frameFrontMatter } from "./blocks/exportParts.ts";
import { framesAround } from "./blocks/frame.ts";
import { blockDefinition } from "./blocks/registry.ts";
import { layersOfBlocks } from "./boardLayers.ts";
import { looseThreadsMarkdown, quotedThreads } from "./commentExport.ts";
import { contentLinkLine } from "./exportContentLinks.ts";
import { headingText, mindMapFiles } from "./mindMapExport.ts";
import { NO_EXPORT_LINKS } from "./blocks/links.ts";
import {
  type ExportBoard,
  type ExportFile,
  type ExportRename,
  firstWords,
  safeFileName,
} from "./exportFiles.ts";
import type { DefinitionLookup } from "./exportJsonCanvas.ts";
import { reactionLine, tagLine, tagsOf } from "./exportCsv.ts";

/**
 * The threads pinned to each block, by the block's id, in the order given (ADR-0192).
 */
function threadsByBlock(threads: readonly CommentThreadView[]): Map<string, CommentThreadView[]> {
  const pinned = new Map<string, CommentThreadView[]>();
  for (const thread of threads) {
    if (thread.anchor.type !== "block") continue;
    pinned.set(thread.anchor.block, [...(pinned.get(thread.anchor.block) ?? []), thread]);
  }
  return pinned;
}

/**
 * A block's exported text with its tags and reaction counts after it (joined by `gap`), then the
 * threads pinned to it.
 */
function withTrailer(text: string, tail: string, gap: string, discussion: string): string {
  return appended(tail === "" ? text : `${text.trimEnd()}${gap}${tail}\n`, discussion);
}

/**
 * `text` with a block's quoted `discussion` after it, or `text` as it is when there is none.
 */
function appended(text: string, discussion: string): string {
  return discussion === "" ? text : `${text.trimEnd()}\n\n${discussion}`;
}

/**
 * The files after the blocks': the threads not pinned to a block this export wrote, in a file of
 * their own (ADR-0192), the labeled connectors (ADR-0176) and the mind maps as nested lists (#1833).
 */
function extraFiles(
  board: ExportBoard,
  quoted: ReadonlySet<string>,
  taken: Set<string>,
): ExportFile[] {
  const files: ExportFile[] = [];
  const loose = looseThreadsMarkdown(
    (board.comments ?? []).filter((thread) =>
      thread.anchor.type !== "block" || !quoted.has(thread.anchor.block)
    ),
  );
  if (loose !== "") {
    files.push({ name: safeFileName("Comments", ".md", taken), text: loose.toWellFormed() });
  }
  const connections = connectionsBody(board);
  if (connections !== "") {
    files.push({
      name: safeFileName(CONNECTIONS_FILE, ".md", taken),
      text: `# ${CONNECTIONS_FILE}\n\n${connections}`.toWellFormed(),
    });
  }
  files.push(
    ...mindMapFiles(board.blocks, board.connectors, (name) => safeFileName(name, ".md", taken)),
  );
  return files;
}

/**
 * Keeps the names the board's links to other boards are written with (`Budget.md`) from its cards,
 * so a link never opens a card that only says the linked board's name. No file has the name until
 * the link points at the board's own folder (#4224).
 */
function keepLinkedNames(board: ExportBoard, taken: Set<string>): void {
  for (const { target } of board.blocks) {
    const name = target === undefined ? null : board.links?.(target).markdown ?? null;
    if (name !== null) taken.add(name.toLowerCase());
  }
}

/**
 * A card written as a file of its own, before it is named: the block as the export writes it, its
 * title and its whole text.
 */
interface UnnamedCard {
  readonly block: Block;
  readonly title: string;
  readonly text: string;
}

/**
 * One card's file: its text with the frame it sits in (a theme, say) kept in its front matter, and
 * named by its title, or when it has none by its first words, so the folder can be read (#3984).
 * Only a name taken from a title is told to `renamed`; one made from words is not the person's.
 */
function cardFile(
  { block, title, text }: UnnamedCard,
  holders: ReadonlyMap<string, Block>,
  taken: Set<string>,
  renamed: ExportRename[] | undefined,
): ExportFile {
  const titled = title.trim() !== "";
  const name = safeFileName(
    titled ? title : firstWords(block.text),
    ".md",
    taken,
    titled ? renamed : undefined,
  );
  const framed = frameFrontMatter(text, block, framesAround(block, holders));
  return { name, text: framed.toWellFormed() };
}

/**
 * The board as Markdown, in the board's order from top left to bottom right: a file per block
 * whose kind writes one (each note and sticky, named by its title), then one file per section
 * holding the entries of the kinds that write into a section. A frame writes nothing: its
 * blocks are written as their own files. The files beside the cards take their names first, so a
 * card saying "Connections" is the one numbered, never the list a reader looks for.
 */
export function boardToMarkdown(
  board: ExportBoard,
  definitions: DefinitionLookup = blockDefinition,
  renamed?: ExportRename[],
): ExportFile[] {
  const cards: UnnamedCard[] = [];
  // Each section's entries by the layer their blocks are on (ADR-0134).
  const sections = new Map<string, Map<string, string[]>>();
  const layers = board.layers ?? [DEFAULT_LAYER];
  const layered = layersOfBlocks(board.blocks, layers);
  const ordered = board.blocks.toSorted((first, second) =>
    first.y - second.y || first.x - second.x
  );
  // Each block's threads quoted under it (ADR-0192), by the block they are pinned to.
  const pinned = threadsByBlock(board.comments ?? []);
  const quoted = new Set<string>();
  // Every block as text, in board order: a card of its own, or an entry of its section.
  for (const block of ordered) {
    const definition = definitions(block.kind);
    const markdown = definition?.formats.markdown;
    const results = board.results.get(block.id) ?? [];
    if (definition === undefined || markdown === undefined || "none" in markdown) continue;
    const exported = exportedBlock(block, definition);
    // A block's tags follow its text as #tags (ADR-0123), as Obsidian reads them, and its
    // reactions as counts (ADR-0184), after the tags.
    const hashtags = tagLine(tagsOf(block, board.tags));
    const counts = reactionLine(block.reactions);
    // A block whose content was written links to it, so a reader opens the data from here.
    const data = contentLinkLine(board.content?.(block.id) ?? null);
    const discussion = quotedThreads(pinned.get(block.id) ?? []);
    if (discussion !== "") quoted.add(block.id);
    if ("file" in markdown) {
      const file = markdown.file(exported, results);
      const tail = [data, hashtags, counts].filter((line) => line !== "").join("\n\n");
      const text = withTrailer(file.text, tail, "\n\n", discussion);
      cards.push({ block: exported, title: file.title, text });
      continue;
    }
    const byLayer = sections.get(markdown.section) ?? new Map<string, string[]>();
    const layer = layered.get(block.id)?.id ?? DEFAULT_LAYER_ID;
    const entries = byLayer.get(layer) ?? [];
    const entry = markdown.entry(exported, results, board.links ?? NO_EXPORT_LINKS);
    const marks = [data, hashtags, counts].filter((mark) => mark !== "").join(" ");
    entries.push(withTrailer(entry, marks, " ", discussion));
    byLayer.set(layer, entries);
    sections.set(markdown.section, byLayer);
  }
  const taken = new Set<string>();
  const beside = [...sectionFiles(sections, layers, taken), ...extraFiles(board, quoted, taken)];
  keepLinkedNames(board, taken);
  const holders = board.holders ?? new Map(board.blocks.map((block) => [block.id, block]));
  return [...cards.map((card) => cardFile(card, holders, taken, renamed)), ...beside];
}

/**
 * A file per section, holding its entries under a heading per layer when they are on several
 * (ADR-0134).
 */
function sectionFiles(
  sections: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>,
  layers: readonly Layer[],
  taken: Set<string>,
): ExportFile[] {
  const used = new Set([...sections.values()].flatMap((byLayer) => [...byLayer.keys()]));
  return [...sections].map(([section, byLayer]) => ({
    name: safeFileName(section, ".md", taken),
    text: `# ${section}\n\n${sectionBody(byLayer, layers, used.size > 1)}`.toWellFormed(),
  }));
}

/**
 * The name of the Markdown file that lists the labeled connectors.
 */
export const CONNECTIONS_FILE = "Connections";

/**
 * The labeled connectors as Markdown list items (ADR-0176): each line's two ends by name, then its
 * labels along it, each on one line, and `(locked)` after the ends of a line locked in place
 * (#1099); empty when no connector has a label or a lock. A connector to a block
 * the board no longer has is left out, as JSON Canvas leaves it out.
 */
export function connectionsBody(board: ExportBoard): string {
  const names = new Map(board.blocks.map((block) => [block.id, endName(block)]));
  const name = (end: Connector["from"]) =>
    typeof end === "string" ? names.get(end) ?? "" : `a point (${end.x}, ${end.y})`;
  return board.connectors.flatMap((connector) => {
    const labels = labelsOf(connector);
    const locked = connector.locked === true;
    if (labels.length === 0 && !locked) return [];
    if (name(connector.from) === "" || name(connector.to) === "") return [];
    const said = labels.map((label) => label.text.replaceAll(/\s*\n\s*/g, " ")).join("; ");
    // A line locked in place is marked, so the Markdown keeps what the board knew (#1099).
    const mark = locked ? " (locked)" : "";
    const ends = `${name(connector.from)} → ${name(connector.to)}`;
    return [said === "" ? `- ${ends}${mark}\n` : `- ${ends}${mark}: ${said}\n`];
  }).join("");
}

/**
 * How a block is named in the list of connections: its title, else its text's first line, else
 * its kind.
 */
function endName(block: Block): string {
  const text = block.title.trim() !== "" ? block.title : block.text.split("\n")[0] ?? "";
  return text.trim() === "" ? block.kind : text.trim();
}

/**
 * A Markdown section's entries (ADR-0134): with `headed`, under a heading per layer from the top
 * layer down, a hidden one marked so, each layer with no entry here left out; otherwise one list.
 */
function sectionBody(
  byLayer: ReadonlyMap<string, readonly string[]>,
  layers: readonly Layer[],
  headed: boolean,
): string {
  if (!headed) return [...byLayer.values()].flat().join("\n");
  return layers.toReversed().flatMap((layer) => {
    const entries = byLayer.get(layer.id);
    if (entries === undefined) return [];
    const hidden = layer.hidden ? " (hidden)" : "";
    return [`## ${headingText(layer.name)}${hidden}\n\n${entries.join("\n")}`];
  }).join("\n");
}
