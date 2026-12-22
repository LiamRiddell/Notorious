/**
 * @module
 * Find on a board (#210): what a search for words on one board means, shared by the find bar
 * and `board.find`, so a person and an agent who ask the same question get the same blocks in
 * the same order. The words are matched by the search index (`@notorious/search`); this module
 * decides what is left to the board itself: which filter means which kinds, the reading order
 * of the matches, and which of them sit inside a frame that hides its contents.
 *
 * ```mermaid
 * flowchart LR
 *   QUERY["A query and a filter"] --> KINDS["findKinds: the kinds to search"]
 *   KINDS --> INDEX["Search index: the matching ids"]
 *   INDEX --> ORDER["matchOrder: top to bottom, then left to right"]
 *   BOARD["The board: places and frames"] --> ORDER
 *   ORDER --> HIDDEN["hiddenIds: matches inside a hidden frame"]
 *   HIDDEN --> ANSWER["The matches, in order"]
 * ```
 */
import { BOARD_LINK, FRAME, hidesContents, NOTE, TEXT } from "@notorious/model/blocks";
import type { BlocksMessage } from "@notorious/protocol";
import { MAX_SEARCH_QUERY } from "@notorious/protocol";
import type { FoundHits, RequestAnswer } from "./registry.ts";
import { list, object, oneOf, optional, text } from "./schema.ts";

/**
 * The longest query Find reads, in characters: the field stops there and the search index reads
 * no more.
 */
export const MAX_FIND_QUERY = MAX_SEARCH_QUERY;

/**
 * The filters Find offers beside "All content", each a family of what a board holds. Comments are
 * not among them: they are searched when the comments feature lands.
 */
export const FIND_FILTERS = Object.freeze(
  [
    "all",
    "notes",
    "stickies",
    "frames",
    "shapes",
    "tables",
    "links",
    "images",
    "connectors",
  ] as const,
);

/**
 * A filter's name.
 */
export type FindFilter = (typeof FIND_FILTERS)[number];

/**
 * The words a person reads for each filter.
 */
export const FIND_FILTER_LABELS: Readonly<Record<FindFilter, string>> = Object.freeze({
  all: "All content",
  notes: "Notes",
  stickies: "Stickies",
  frames: "Frames",
  shapes: "Shapes",
  tables: "Tables",
  links: "Links",
  images: "Images",
  connectors: "Connectors",
});

/**
 * The kinds of block, or `connector`, each filter searches. "All content" has none listed: it
 * searches everything the index holds for the board.
 */
const FILTER_KINDS: Readonly<Record<FindFilter, readonly string[]>> = Object.freeze({
  all: [],
  notes: [NOTE.kind, TEXT.kind],
  stickies: ["sticky"],
  frames: [FRAME.kind],
  // The shapes plugin's kind (#1544), searched by its stored name whatever the switch.
  shapes: ["shape"],
  tables: ["table"],
  links: [BOARD_LINK.kind],
  // The image is the images plugin's kind (ADR-0388); its name is the protocol's.
  images: ["image"],
  connectors: ["connector"],
});

/**
 * The kinds to give the search index for the filters chosen, or null for everything: no filter,
 * "All content" among them, or none that names a kind.
 */
export function findKinds(filters: readonly FindFilter[]): readonly string[] | null {
  if (filters.length === 0 || filters.includes("all")) return null;
  const kinds = new Set<string>();
  for (const filter of filters) for (const kind of FILTER_KINDS[filter]) kinds.add(kind);
  return kinds.size === 0 ? null : [...kinds];
}

/**
 * Whether the filters read a given name: for a name from outside, such as a saved choice.
 */
export function isFindFilter(value: unknown): value is FindFilter {
  return FIND_FILTERS.some((filter) => filter === value);
}

/**
 * The query as Find reads it: cut at MAX_FIND_QUERY characters, broken characters replaced. A
 * query of nothing but spaces reads as empty, which finds nothing and dims nothing.
 */
export function findQuery(value: unknown): string {
  if (typeof value !== "string") return "";
  const cut = [...value.slice(0, MAX_FIND_QUERY * 2)].slice(0, MAX_FIND_QUERY).join("");
  return cut.toWellFormed().trim() === "" ? "" : cut.toWellFormed();
}

/**
 * Blocks whose tops lie within this many board units of the row's first block are one row.
 */
export const ROW_TOLERANCE = 20;

/**
 * Where an item sits on the board: its top left corner.
 */
export interface FoundPlace {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/**
 * The items in reading order: top to bottom by row, then left to right inside a row. Items whose
 * tops are within ROW_TOLERANCE of the first item of a row share it. An item with a place that is
 * not finite goes last, and equal places keep the order of their ids, so the order is the same
 * wherever it is worked out.
 */
export function matchOrder<Item extends FoundPlace>(items: readonly Item[]): Item[] {
  const finite = (item: FoundPlace) => Number.isFinite(item.x) && Number.isFinite(item.y);
  const placed = items.filter(finite).sort((one, other) => one.y - other.y || compare(one, other));
  const rows: Item[][] = [];
  let top = Number.NaN;
  for (const item of placed) {
    if (rows.length === 0 || item.y - top > ROW_TOLERANCE) {
      rows.push([]);
      top = item.y;
    }
    rows[rows.length - 1]?.push(item);
  }
  const ordered = rows.flatMap((row) =>
    row.sort((one, other) => one.x - other.x || compare(one, other))
  );
  return [...ordered, ...items.filter((item) => !finite(item)).sort(compare)];
}

/**
 * Orders two items by id, as text.
 */
function compare(one: FoundPlace, other: FoundPlace): number {
  return one.id < other.id ? -1 : one.id > other.id ? 1 : 0;
}

/**
 * The blocks inside a frame that hides its contents, at any depth, read from each block's holder:
 * `holders` gives a block's holder or null, `hiding` the frames that hide. A loop in the holders
 * is walked once.
 */
export function hiddenIds(
  holders: ReadonlyMap<string, string | null>,
  hiding: ReadonlySet<string>,
): Set<string> {
  const hidden = new Set<string>();
  for (const id of holders.keys()) {
    const seen = new Set<string>([id]);
    for (let holder = holders.get(id); typeof holder === "string"; holder = holders.get(holder)) {
      if (seen.has(holder)) break;
      seen.add(holder);
      if (hiding.has(holder)) {
        hidden.add(id);
        break;
      }
    }
  }
  return hidden;
}

/**
 * The input of `board.find`: the words, and the filters to narrow to.
 */
export const FIND_INPUT = object({
  query: text({
    max: MAX_FIND_QUERY,
    description: "The words to find, read as plain text: case and accents do not matter, the " +
      "last word may be a start, and a near spelling is found",
  }),
  types: optional(
    list(oneOf(FIND_FILTERS, "A family of content to search"), {
      max: FIND_FILTERS.length,
      unique: true,
      description: "Narrow the search to these families; all content unless given",
    }),
  ),
});

/**
 * What `board.find` searches the index for: the query as Find reads it and the kinds to narrow to.
 */
export function findSearch(
  input: { readonly query: string; readonly types?: readonly FindFilter[] | undefined },
): { readonly query: string; readonly kinds: readonly string[] | null } {
  return { query: findQuery(input.query), kinds: findKinds(input.types ?? []) };
}

/**
 * One match of `board.find`: its id, kind, and whether it sits inside a frame that hides its
 * contents, which hides it from the screen but not from a search.
 */
export interface FoundMatch {
  readonly id: string;
  readonly kind: string;
  readonly inHiddenFrame: boolean;
}

/**
 * The matches of `hits` on the board `reply` read, in reading order. A connector sits where its
 * ends do (the top left of the box around them); a hit the board no longer holds is left out.
 */
export function foundMatches(hits: readonly string[], reply: BlocksMessage): FoundMatch[] {
  // Index the read by id, note which blocks hide their contents, then place each hit in turn.
  const blocks = new Map(reply.blocks.map((block) => [block.id, block]));
  const hiders = reply.blocks.filter((block) => hidesContents(block));
  const hiding = new Set(hiders.map((block) => block.id));
  const hidden = hiddenIds(new Map(reply.blocks.map((block) => [block.id, block.parent])), hiding);
  const places = new Map<string, FoundPlace & { readonly kind: string }>();
  for (const id of hits) {
    const block = blocks.get(id);
    if (block !== undefined) places.set(id, { id, x: block.x, y: block.y, kind: block.kind });
  }
  const asked = new Set(hits);
  for (const connector of reply.connectors) {
    if (!asked.has(connector.id)) continue;
    const ends = [connector.from, connector.to].map((end) =>
      typeof end === "string" ? blocks.get(end) : end
    );
    const xs = ends.flatMap((end) => (end === undefined ? [] : [end.x]));
    const ys = ends.flatMap((end) => (end === undefined ? [] : [end.y]));
    places.set(connector.id, {
      id: connector.id,
      x: xs.length === 0 ? Number.NaN : Math.min(...xs),
      y: ys.length === 0 ? Number.NaN : Math.min(...ys),
      kind: "connector",
    });
  }
  return matchOrder([...places.values()]).map(({ id, kind }) => ({
    id,
    kind,
    inHiddenFrame: hidden.has(id),
  }));
}

/**
 * What `board.find` answers: the matching ids in reading order, how many blocks matched in all
 * (more than the ids when the index answered its best only), and each match's kind and whether it
 * is inside a hidden frame.
 */
export function findAnswer(
  found: FoundHits | undefined,
  reply: BlocksMessage,
): RequestAnswer {
  const hits = found ?? { ids: [], total: 0 };
  const matches = foundMatches(hits.ids, reply);
  return {
    ok: true,
    value: {
      ids: matches.map((match) => match.id),
      total: Math.max(hits.total, matches.length),
      indexing: (hits.reading ?? 0) > 0,
      matches,
    },
  };
}
