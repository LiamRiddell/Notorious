/**
 * @module
 * The search index (ADR-0145): for every word, the blocks that hold it and how often, the way the
 * index at the back of a book lists pages. A block is added, replaced or removed on its own, so
 * an edit updates only that block. A query reads the lists of its words, the word being typed as
 * a start of longer words and words long enough to have a typo with their near spellings, keeps
 * the blocks that match every word and ranks them with BM25: rare words count for more, and a
 * long block does not win just by being long.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["A block: id, board,<br/>kind, title, text"] -->|"set"| WORDS["Its words"]
 *   WORDS --> LISTS["Each word's list<br/>of blocks and counts"]
 *   QUERY["A query"] --> EXPAND["Each word, its<br/>longer forms and near spellings"]
 *   EXPAND --> LISTS
 *   LISTS --> RANK["Blocks with every word,<br/>ranked by BM25"]
 * ```
 *
 * A removed block's entries stay in the lists, skipped, until they are as many as the live ones;
 * the lists are then rewritten in one pass, so removing never walks every list.
 */
import { splitQuery, splitWords } from "./words.ts";
import { TermDictionary } from "./termDictionary.ts";
import { type AssetPlace, AssetReferences } from "@notorious/model";

/**
 * A block as the index takes it: what it is, where it is, and its words. `title` is a frame's
 * or a link's name, counted twice; `text` is everything else a person reads on it.
 */
export interface IndexedBlock {
  readonly id: string;
  readonly board: string;
  readonly kind: string;
  readonly title: string;
  readonly text: string;
  /**
   * The assets the block points at, kept in the derived pointer table, never as words.
   */
  readonly assets?: readonly string[];
}

/**
 * What a query may narrow to and how many results it answers.
 */
export interface SearchOptions {
  /**
   * The most results answered, best first; 20 when not given, at most `MAX_RESULTS`.
   */
  readonly limit?: number;
  /**
   * Only blocks on these boards.
   */
  readonly boards?: readonly string[];
  /**
   * Only blocks of these kinds.
   */
  readonly kinds?: readonly string[];
  /**
   * True to match each word of the query as written: no longer forms of the word being typed and
   * no near spellings, so a query for one long exact word reads its own list and nothing else.
   */
  readonly exact?: boolean;
}

/**
 * One block a query found.
 */
export interface SearchHit {
  readonly id: string;
  readonly board: string;
  readonly kind: string;
  readonly score: number;
}

/**
 * What a query answers: how many blocks match, the best `limit` of them, and every word of the
 * index it read, so the blocks shown can mark them.
 */
export interface SearchAnswer {
  readonly total: number;
  readonly hits: SearchHit[];
  readonly words: string[];
}

/**
 * The most results one query answers.
 */
export const MAX_RESULTS = 1_000;

/**
 * The most words of the index one query word reads: its own, its longer forms and its near
 * spellings, the closest and then the commonest first. A first letter typed on a large vault
 * starts thousands of words; reading the commonest keeps it within the budget.
 */
export const MAX_EXPANSIONS = 64;

/**
 * How much a title word counts against a word of the text.
 */
const TITLE_WEIGHT = 2;

/**
 * BM25's two settings, at their usual values (k1 and b): how fast a repeated word stops adding,
 * and how much a block's length counts against it.
 */
const SATURATION = 1.2;
const LENGTH_NORMALIZATION = 0.75;

/**
 * How much a longer form of the word being typed counts against the word itself.
 */
const START_WEIGHT = 0.8;

/**
 * How much each edit takes off a near spelling: one edit counts half, two a quarter.
 */
const TYPO_WEIGHT = 0.5;

/**
 * The fewest skipped entries before the lists are rewritten.
 */
const MIN_COMPACT = 10_000;

/**
 * How many typos a query word of `length` code units may have: none up to four, one from five,
 * two from nine.
 */
export function allowedTypos(length: number): number {
  if (length >= 9) return 2;
  return length >= 5 ? 1 : 0;
}

/**
 * What a block's count of a word is multiplied against in a list's entry: an entry is one number,
 * `block number * COUNT_RANGE + count`, so a block and its count take 8 bytes together, half what
 * two numbers in an array take, and a list ordered by block number is ordered by its entries
 * (ADR-0145 addendum). A power of two, so dividing by it is exact.
 */
const COUNT_RANGE = 1_048_576;

/**
 * The most a word counts on one block: a block's text is cut at 1,000,000 code units, which holds
 * at most 500,000 words, a title word counting twice, so no real count reaches it. A count read
 * from a saved file is held to it.
 */
const MAX_COUNT = COUNT_RANGE - 1;

/**
 * The block number in a list's `entry`.
 */
function entryBlock(entry: number): number {
  return Math.floor(entry / COUNT_RANGE);
}

/**
 * One word's list: the blocks holding it as entries of block number and count, in block order,
 * and how many of those blocks are still in the index. `entries` may be longer than `length`: a
 * list grows by half again when full, never by the sixteen places the runtime adds, which on the
 * many words that few blocks hold would be most of the index's memory.
 */
interface WordList {
  entries: number[];
  length: number;
  live: number;
}

/**
 * Adds `entry` to the end of `list`, making room for half again as many entries when it is full.
 */
function appendEntry(list: WordList, entry: number): void {
  if (list.length === list.entries.length) {
    const grown = new Array<number>(Math.max(1, Math.ceil(list.length * 1.5)));
    for (let at = 0; at < list.length; at++) grown[at] = list.entries[at] ?? 0;
    list.entries = grown;
  }
  list.entries[list.length++] = entry;
}

/**
 * A block as the index keeps it, by its number.
 */
interface Held {
  readonly id: string;
  readonly board: string;
  readonly kind: string;
  readonly length: number;
  readonly words: readonly string[];
}

/**
 * A block's entries as the index holds them, split into words already: what is saved to disk
 * and read back without splitting its text again (ADR-0154). `counts` says how often each of
 * `words` counts, a title word twice.
 */
export interface BlockEntries {
  readonly id: string;
  readonly kind: string;
  readonly words: readonly string[];
  readonly counts: readonly number[];
  /**
   * The assets the block points at (ADR-0435), saved with its words.
   */
  readonly assets?: readonly string[];
}

/**
 * The search index of one vault, in memory.
 */
export class SearchIndex {
  /**
   * Which blocks point at which assets, kept with the entries (ADR-0404 §3, ADR-0435): every
   * block set here passes through it, so the table is as current as the index.
   */
  readonly #references = new AssetReferences();
  readonly #lists = new Map<string, WordList>();
  readonly #dictionary = new TermDictionary();
  /**
   * The blocks by number; a removed block's number holds undefined until the lists are rewritten.
   */
  #held: (Held | undefined)[] = [];
  /**
   * Each block's length by number, -1 once removed: the one thing ranking reads per entry, kept
   * in one flat array so a query reading 500,000 entries stays within its budget.
   */
  #lengths = new Float64Array(1_024);
  /**
   * Each board's blocks by id, and their numbers. Ids are only unique on their board: a copied
   * board keeps its blocks' ids.
   */
  readonly #numbers = new Map<string, Map<string, number>>();
  #size = 0;
  #totalLength = 0;
  #skipped = 0;
  #entries = 0;
  /**
   * Scratch space for a query, one slot per block number, reused between queries.
   */
  #scores = new Float64Array(0);
  #best = new Float64Array(0);

  /**
   * How many blocks it holds.
   */
  get size(): number {
    return this.#size;
  }

  /**
   * How many different words it holds, and how many block entries their lists hold, skipped
   * ones included.
   */
  get counts(): { readonly words: number; readonly entries: number } {
    return { words: this.#lists.size, entries: this.#entries };
  }

  /**
   * Whether it holds the block `id` on `board`.
   */
  has(board: string, id: string): boolean {
    return this.#numbers.get(board)?.has(id) === true;
  }

  /**
   * The ids of every block it holds on `board`.
   */
  idsOf(board: string): string[] {
    return [...(this.#numbers.get(board)?.keys() ?? [])];
  }

  /**
   * How many blocks it holds on `board`.
   */
  sizeOf(board: string): number {
    return this.#numbers.get(board)?.size ?? 0;
  }

  /**
   * Adds `block`, or replaces it when its board already holds its id.
   */
  set(block: IndexedBlock): void {
    // Count each word once per use, a title word twice.
    const counts = new Map<string, number>();
    for (const word of splitWords(block.title)) {
      counts.set(word, (counts.get(word) ?? 0) + TITLE_WEIGHT);
    }
    for (const word of splitWords(block.text)) counts.set(word, (counts.get(word) ?? 0) + 1);
    this.#insert(block.board, block.id, block.kind, [...counts.keys()], [...counts.values()]);
    this.#references.setBlock(block.board, { block: block.id, assets: block.assets ?? [] });
  }

  /**
   * The blocks that point at `asset`, by board, from the derived table: candidates a reader
   * checks against the board's index before it acts.
   */
  placesOf(asset: string): AssetPlace[] {
    return this.#references.blocksOf(asset);
  }

  /**
   * Every asset a block on `boards` points at, or on any board the index holds when null.
   */
  assetsOn(boards: Iterable<string> | null): Set<string> {
    const assets = new Set<string>();
    for (const board of boards ?? this.#numbers.keys()) {
      for (const asset of this.#references.assetsOfBoard(board)) assets.add(asset);
    }
    return assets;
  }

  /**
   * The kind of block `id` on `board`, or undefined when the index does not hold it.
   */
  kindOf(board: string, id: string): string | undefined {
    const number = this.#numbers.get(board)?.get(id);
    return number === undefined ? undefined : this.#held[number]?.kind;
  }

  /**
   * Adds a block whose words are counted already, as `entriesOf` gave them, or replaces it when
   * its board already holds its id. Answers false, adding nothing, for entries that do not
   * agree: words and counts of different lengths, a word twice, or a count that is not a whole
   * number above zero.
   */
  setEntries(board: string, block: BlockEntries): boolean {
    const { words, counts } = block;
    if (words.length !== counts.length || new Set(words).size !== words.length) return false;
    if (!counts.every((count) => Number.isSafeInteger(count) && count > 0)) return false;
    this.#insert(board, block.id, block.kind, [...words], counts);
    this.#references.setBlock(board, { block: block.id, assets: block.assets ?? [] });
    return true;
  }

  /**
   * Every block the index holds on `board`, with its words and their counts, in the order they
   * were added. The counts are read from the lists, which keep their entries in block order, so
   * the index keeps no second copy of them in memory.
   */
  entriesOf(board: string): BlockEntries[] {
    const numbers = [...(this.#numbers.get(board)?.values() ?? [])].sort((left, right) =>
      left - right
    );
    const entries: BlockEntries[] = [];
    for (const number of numbers) {
      const held = this.#held[number];
      if (held === undefined) continue;
      const counts = held.words.map((word) => this.#countIn(word, number));
      const assets = this.#references.assetsOfBlock(board, held.id);
      entries.push({
        id: held.id,
        kind: held.kind,
        words: held.words,
        counts,
        ...(assets.length === 0 ? {} : { assets }),
      });
    }
    return entries;
  }

  /**
   * How often `word` counts on block `number`: a binary search of the word's list, whose pairs
   * are in block number order, since a block takes the next number and a rewrite keeps the order.
   */
  #countIn(word: string, number: number): number {
    const list = this.#lists.get(word);
    if (list === undefined) return 0;
    let low = 0;
    let high = list.length - 1;
    while (low <= high) {
      const middle = (low + high) >>> 1;
      const entry = list.entries[middle] ?? 0;
      const found = entryBlock(entry);
      if (found === number) return entry - found * COUNT_RANGE;
      if (found < number) low = middle + 1;
      else high = middle - 1;
    }
    return 0;
  }

  /**
   * Adds block `id` with each of `words` counted as often as `counts` says at the same place,
   * replacing what `board` held for it. The index keeps `words` as it is given.
   */
  #insert(
    board: string,
    id: string,
    kind: string,
    words: readonly string[],
    counts: readonly number[],
  ): void {
    this.remove(board, id);
    // The block takes the next number, and each word's list gains its entry.
    let length = 0;
    const number = this.#held.length;
    for (let at = 0; at < words.length; at++) {
      const word = words[at] ?? "";
      const count = Math.min(counts[at] ?? 0, MAX_COUNT);
      length += count;
      let list = this.#lists.get(word);
      if (list === undefined) {
        this.#lists.set(word, list = { entries: [], length: 0, live: 0 });
        this.#dictionary.add(word);
      }
      appendEntry(list, number * COUNT_RANGE + count);
      list.live++;
    }
    this.#entries += words.length;
    this.#held.push({ id, board, kind, length, words });
    this.#setLength(number, length);
    let numbers = this.#numbers.get(board);
    if (numbers === undefined) this.#numbers.set(board, numbers = new Map());
    numbers.set(id, number);
    this.#size++;
    this.#totalLength += length;
  }

  /**
   * Removes the block `id` on `board`, answering whether it was held.
   */
  remove(board: string, id: string): boolean {
    const numbers = this.#numbers.get(board);
    const number = numbers?.get(id);
    if (numbers === undefined || number === undefined) return false;
    this.#references.forgetBlock(board, id);
    const held = this.#held[number];
    numbers.delete(id);
    if (numbers.size === 0) this.#numbers.delete(board);
    this.#size--;
    this.#held[number] = undefined;
    this.#lengths[number] = -1;
    if (held !== undefined) {
      this.#totalLength -= held.length;
      for (const word of held.words) {
        const list = this.#lists.get(word);
        if (list !== undefined) list.live--;
      }
      this.#skipped += held.words.length;
    }
    if (this.#skipped >= Math.max(MIN_COMPACT, this.#entries - this.#skipped)) this.compact();
    return true;
  }

  /**
   * Removes every block on `board`, answering how many there were.
   */
  removeBoard(board: string): number {
    const ids = [...(this.#numbers.get(board)?.keys() ?? [])];
    for (const id of ids) this.remove(board, id);
    return ids.length;
  }

  /**
   * Rewrites every list without the removed blocks' entries, numbering the blocks afresh, and
   * drops words no block holds any more.
   */
  compact(): void {
    // The live blocks get numbers 0, 1, 2 and so on, in the order they were added.
    const renumbered = new Int32Array(this.#held.length).fill(-1);
    const held: Held[] = [];
    this.#held.forEach((block, number) => {
      if (block === undefined) return;
      renumbered[number] = held.length;
      this.#numbers.get(block.board)?.set(block.id, held.length);
      held.push(block);
    });
    let entries = 0;
    for (const [word, list] of this.#lists) {
      if (list.live === 0) {
        this.#lists.delete(word);
        continue;
      }
      // The live entries are counted already, so the rewritten list is exactly as long.
      const kept = new Array<number>(list.live);
      let length = 0;
      for (let at = 0; at < list.length; at++) {
        const entry = list.entries[at] ?? 0;
        const before = entryBlock(entry);
        const number = renumbered[before] ?? -1;
        if (number >= 0) kept[length++] = entry + (number - before) * COUNT_RANGE;
      }
      list.entries = kept;
      list.length = length;
      entries += list.live;
    }
    this.#dictionary.retain((word) => this.#lists.has(word));
    this.#held = held;
    this.#lengths = new Float64Array(Math.max(1_024, held.length * 2));
    held.forEach((block, number) => this.#setLength(number, block.length));
    this.#entries = entries;
    this.#skipped = 0;
  }

  /**
   * Records block `number`'s length, growing the array when it is full.
   */
  #setLength(number: number, length: number): void {
    if (number >= this.#lengths.length) {
      const grown = new Float64Array(this.#lengths.length * 2);
      grown.set(this.#lengths);
      this.#lengths = grown;
    }
    this.#lengths[number] = length;
  }

  /**
   * The blocks matching every word of `query`, best first. The query's last word, when no space
   * follows it, is the word being typed and matches longer words it begins too.
   */
  search(query: string, options: SearchOptions = {}): SearchAnswer {
    const { words, typing } = splitQuery(query);
    const limit = Math.max(1, Math.min(MAX_RESULTS, Math.floor(options.limit ?? 20)));
    if (words.length === 0 || this.size === 0) return { total: 0, hits: [], words: [] };
    const read = new Set<string>();
    const expanded = words.map((word, at) => {
      const forms = options.exact === true
        ? this.#exactForm(word)
        : this.#expand(word, typing && at === words.length - 1);
      for (const form of forms.keys()) read.add(form);
      return forms;
    });
    // The word with the fewest entries goes first, so the blocks kept stay few from the start.
    expanded.sort((left, right) => this.#weightOf(left) - this.#weightOf(right));
    const candidates = this.#matchAll(expanded);
    const hits = this.#rank(candidates, limit, options);
    return { total: hits.total, hits: hits.best, words: [...read] };
  }

  /**
   * The index's words a query word reads, each with how much it counts: the word itself 1, a
   * longer form of the word being typed `START_WEIGHT`, a near spelling less per edit. At most
   * `MAX_EXPANSIONS`, the closest and then the commonest.
   */
  #expand(word: string, typing: boolean): Map<string, number> {
    const weights = new Map<string, number>();
    const offer = (form: string, weight: number) => {
      if ((weights.get(form) ?? 0) < weight) weights.set(form, weight);
    };
    if (this.#lists.has(word)) offer(word, 1);
    if (typing) this.#dictionary.withStart(word, (form) => offer(form, START_WEIGHT));
    const typos = allowedTypos(word.length);
    if (typos > 0) {
      for (const found of this.#dictionary.near(word, typos, typing)) {
        // An edit-free find while typing is a longer form; anything else is a near spelling.
        const exact = found.word === word ? 1 : START_WEIGHT;
        offer(found.word, found.edits === 0 ? exact : TYPO_WEIGHT ** found.edits);
      }
    }
    if (weights.size <= MAX_EXPANSIONS) return weights;
    // Each form's count is read once, not on every comparison of the sort.
    const ranked = [...weights].map(([form, weight]) => ({
      form,
      weight,
      live: this.#lists.get(form)?.live ?? 0,
    }));
    ranked.sort((left, right) => right.weight - left.weight || right.live - left.live);
    return new Map(ranked.slice(0, MAX_EXPANSIONS).map(({ form, weight }) => [form, weight]));
  }

  /**
   * The word alone when the index holds it, else nothing: what an exact query reads.
   */
  #exactForm(word: string): Map<string, number> {
    return this.#lists.has(word) ? new Map([[word, 1]]) : new Map();
  }

  #weightOf(forms: Map<string, number>): number {
    let total = 0;
    for (const form of forms.keys()) total += this.#lists.get(form)?.length ?? 0;
    return total;
  }

  /**
   * The numbers of the blocks holding a form of every query word, with each block's score left
   * in `#scores`: the sum, over the query words, of its best form's BM25 score.
   */
  #matchAll(expanded: readonly Map<string, number>[]): number[] {
    this.#ensureScratch();
    const scores = this.#scores;
    const best = this.#best;
    let candidates: number[] = [];
    expanded.forEach((forms, at) => {
      const touched: number[] = [];
      for (const [form, weight] of forms) {
        this.#scoreList(form, weight, at === 0, touched);
      }
      if (at === 0) {
        candidates = touched;
        for (const number of touched) {
          scores[number] = best[number] ?? 0;
          best[number] = 0;
        }
        return;
      }
      // Keep only the blocks this word also found, adding its score to theirs.
      const kept: number[] = [];
      for (const number of candidates) {
        const score = best[number] ?? 0;
        if (score > 0) {
          scores[number] = (scores[number] ?? 0) + score;
          kept.push(number);
        } else scores[number] = 0;
      }
      for (const number of touched) best[number] = 0;
      candidates = kept;
    });
    return candidates;
  }

  /**
   * Scores every live block in `form`'s list into `#best`, keeping each block's highest. On the
   * first query word every block counts; after it only blocks already kept.
   */
  #scoreList(form: string, weight: number, first: boolean, touched: number[]): void {
    const list = this.#lists.get(form);
    if (list === undefined || list.live === 0) return;
    const blocks = this.size;
    const rarity = Math.log(1 + (blocks - list.live + 0.5) / (list.live + 0.5));
    // BM25 with its constant parts worked out once for the whole list.
    const scale = weight * rarity * (SATURATION + 1);
    const fixed = SATURATION * (1 - LENGTH_NORMALIZATION);
    const perUnit = SATURATION * LENGTH_NORMALIZATION /
      Math.max(1, this.#totalLength / Math.max(1, blocks));
    const { entries, length: entryCount } = list;
    const lengths = this.#lengths;
    const scores = this.#scores;
    const best = this.#best;
    for (let at = 0; at < entryCount; at++) {
      const entry = entries[at] ?? 0;
      const number = Math.floor(entry / COUNT_RANGE);
      const length = lengths[number] ?? -1;
      if (length < 0 || (!first && scores[number] === 0)) continue;
      const count = entry - number * COUNT_RANGE;
      const score = scale * count / (count + fixed + perUnit * length);
      const before = best[number] ?? 0;
      if (before === 0) touched.push(number);
      if (score > before) best[number] = score;
    }
  }

  /**
   * Grows the query scratch space to one slot per block number.
   */
  #ensureScratch(): void {
    if (this.#scores.length >= this.#held.length) return;
    const size = Math.max(1_024, this.#held.length * 2);
    this.#scores = new Float64Array(size);
    this.#best = new Float64Array(size);
  }

  /**
   * The candidates that pass the filters, counted, and the best `limit` of them, best first;
   * clears their scores as it goes.
   */
  #rank(
    candidates: readonly number[],
    limit: number,
    options: SearchOptions,
  ): { total: number; best: SearchHit[] } {
    const boards = options.boards === undefined ? null : new Set(options.boards);
    const kinds = options.kinds === undefined ? null : new Set(options.kinds);
    const top = new TopScores(limit);
    let total = 0;
    for (const number of candidates) {
      const score = this.#scores[number] ?? 0;
      this.#scores[number] = 0;
      const held = this.#held[number];
      if (held === undefined || score <= 0) continue;
      if (boards !== null && !boards.has(held.board)) continue;
      if (kinds !== null && !kinds.has(held.kind)) continue;
      total++;
      top.offer(number, score);
    }
    const best: SearchHit[] = [];
    for (const [number, score] of top.sorted()) {
      const held = this.#held[number];
      if (held !== undefined) best.push({ id: held.id, board: held.board, kind: held.kind, score });
    }
    return { total, best };
  }
}

/**
 * The `size` highest scores offered, kept in a heap with the lowest on top, so choosing the best
 * 20 of 100,000 matches never sorts all of them. Of two equal scores the block added first wins,
 * so the same query always answers the same order.
 */
export class TopScores {
  readonly #numbers: number[] = [];
  readonly #scores: number[] = [];
  readonly #size: number;

  /**
   * Keeps at most `size` scores, at least one.
   */
  constructor(size: number) {
    this.#size = Math.max(1, Math.floor(size));
  }

  /**
   * Offers block `number` with `score`.
   */
  offer(number: number, score: number): void {
    if (this.#numbers.length < this.#size) {
      this.#numbers.push(number);
      this.#scores.push(score);
      this.#up(this.#numbers.length - 1);
      return;
    }
    if (!this.#beats(number, score, 0)) return;
    this.#numbers[0] = number;
    this.#scores[0] = score;
    this.#down(0);
  }

  /**
   * The kept numbers and scores, best first.
   */
  sorted(): [number, number][] {
    const pairs = this.#numbers.map((
      number,
      at,
    ): [number, number] => [number, this.#scores[at] ?? 0]);
    return pairs.sort((left, right) => right[1] - left[1] || left[0] - right[0]);
  }

  /**
   * Whether `number` with `score` ranks above the entry at `at`.
   */
  #beats(number: number, score: number, at: number): boolean {
    const other = this.#scores[at] ?? 0;
    return score > other || (score === other && number < (this.#numbers[at] ?? 0));
  }

  #swap(left: number, right: number): void {
    const numbers = this.#numbers;
    const scores = this.#scores;
    [numbers[left], numbers[right]] = [numbers[right] ?? 0, numbers[left] ?? 0];
    [scores[left], scores[right]] = [scores[right] ?? 0, scores[left] ?? 0];
  }

  #up(at: number): void {
    let child = at;
    while (child > 0) {
      const parent = (child - 1) >>> 1;
      // The lowest stays on top: a parent that ranks above its child swaps down.
      if (!this.#beats(this.#numbers[parent] ?? 0, this.#scores[parent] ?? 0, child)) return;
      this.#swap(parent, child);
      child = parent;
    }
  }

  #down(at: number): void {
    let parent = at;
    const length = this.#numbers.length;
    for (;;) {
      let lowest = parent;
      for (const child of [parent * 2 + 1, parent * 2 + 2]) {
        const ranksBelow = child < length &&
          this.#beats(this.#numbers[lowest] ?? 0, this.#scores[lowest] ?? 0, child);
        if (ranksBelow) lowest = child;
      }
      if (lowest === parent) return;
      this.#swap(parent, lowest);
      parent = lowest;
    }
  }
}
