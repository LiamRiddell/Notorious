/**
 * @module
 * The content window query (ADR-0437, ADR-0406 §10, ADR-0414 §4, #1754): sorts, filters and
 * pages the rows of a content document inside its actor, so the page gets only the window it
 * draws. The plugin's `ContentQueryPart` says which list root holds the rows and how one field of
 * one row reads; the engine keeps, per sorted or filtered field, an index of every row's value,
 * built in slices of about 8 ms and kept current from the document's change events, and per view
 * the rows in its order. A warm window is a slice of that order plus the window's reads.
 *
 * ```mermaid
 * flowchart TB
 *   REQUEST["window request, read strictly"] --> FIELDS{"every field declared?"}
 *   FIELDS -->|"no"| REFUSED["refused: unknown_field"]
 *   FIELDS -->|"yes"| INDEX["field indexes: cache, or built in 8 ms slices"]
 *   INDEX --> ORDER["the view's order: filtered, sorted, kept"]
 *   ORDER --> WINDOW["rows start to start + count, their fields read"]
 *   EVENTS["the document's change events"] --> TOUCH["touched rows and fields"]
 *   TOUCH -->|"a field"| PATCH["each index and order updated in place"]
 *   TOUCH -->|"a whole row, or the row order"| DROP["the orders built again on the next window"]
 * ```
 */
import type { LoroEventBatch } from "loro-crdt";
import {
  CONTENT_WINDOW_CAPS,
  CONTENT_WINDOW_REQUEST,
  type ContentQueryColumn,
  type ContentQueryPart,
  type ContentQueryRefusal,
  type ContentQueryTouch,
  type ContentTypePart,
  type ContentWindowRequest,
  type ContentWindowRow,
  type PlanDocument,
} from "@notorious/plugins";
import { check } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { type CrdtDocument, loroOf } from "../crdt.ts";
import { planDocumentOf } from "./contentDocument.ts";
import { orderedIds } from "./contentRoots.ts";
import {
  indexedFields,
  type IndexedValue,
  indexedValue,
  insertionPoint,
  orderSignature,
  passesFilter,
  positionComparator,
  queryValue,
  rowComparator,
} from "./contentQueryOrder.ts";
import {
  type ContentIndexCache,
  decodeIndex,
  encodeIndex,
  indexCacheKey,
} from "./contentQueryCache.ts";

/**
 * What the engine is built with: the host's index cache and the document's name in it, how long
 * one slice of an index build may run, and how a build yields between slices.
 */
export interface ContentQueryOptions {
  readonly cache?: ContentIndexCache;
  readonly name?: string;
  readonly sliceMs?: number;
  readonly pause?: () => Promise<void>;
}

/**
 * A window's rows, or the refusal that says why there are none. `fields` names the values of each
 * row in order: the request's own, or every field of the document for a request that asked for
 * every field. `columns` is present for such a request when the document's type says what its
 * columns are; the same list is answered until a column changes, so a change is one comparison.
 */
export type ContentQueryAnswer =
  | {
    readonly ok: true;
    readonly total: number;
    readonly rows: readonly ContentWindowRow[];
    readonly fields: readonly string[];
    readonly columns?: readonly ContentQueryColumn[];
  }
  | { readonly ok: false; readonly reason: ContentQueryRefusal };

/**
 * The document's fields and, for a type that says what its columns are, its columns, read once
 * until the columns root changes.
 */
interface DocumentShape {
  readonly fields: readonly string[];
  readonly columns: readonly ContentQueryColumn[] | undefined;
}

/**
 * A request as the engine read it, or the refusal.
 */
export type ReadRequest =
  | { readonly ok: true; readonly request: ContentWindowRequest }
  | { readonly ok: false; readonly reason: ContentQueryRefusal };

/**
 * How long one slice of an index build runs before it yields (ADR-0414 §4).
 */
export const INDEX_SLICE_MS = 8;

/**
 * The most views' orders one document keeps; the least recently used goes first.
 */
export const MAX_KEPT_ORDERS = 8;

/**
 * One view's order: the request it was made for and the row ids in it.
 */
interface KeptOrder {
  readonly request: ContentWindowRequest;
  readonly fields: ReadonlySet<string>;
  readonly rows: string[];
}

/**
 * Yields to the host's other work with a macrotask, by default a message on a channel of its own
 * rather than a timer: a timer of no delay waits a millisecond or more on Windows, and a cold
 * build of 50,000 rows yields a dozen times, which was about 50 ms of the first window (#2009).
 * Messages the host already has waiting are handled before this one, so its pings are not starved.
 */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      port2.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/**
 * The declared root a Loro root's name belongs to: a list's order, a tree's parents and a
 * bucket (`<root>:<n>`) all belong to `<root>`.
 */
export function declaredRootOf(name: string): string {
  return name.replace(/\.(order|parent)$/, "").replace(/:[0-9]{1,6}$/, "");
}

/**
 * The engine over one content document.
 */
export class ContentQueryEngine {
  readonly #document: CrdtDocument;
  readonly #part: ContentTypePart;
  readonly #query: ContentQueryPart | undefined;
  readonly #options: ContentQueryOptions;
  readonly #indexes = new Map<string, Map<string, IndexedValue>>();
  readonly #building = new Map<string, Promise<void>>();
  readonly #orders = new Map<string, KeptOrder>();
  readonly #listeners = new Set<(touches: readonly ContentQueryTouch[]) => void>();
  readonly #unsubscribe: () => void;
  #shape: DocumentShape | null = null;
  #rows: string[] | null = null;
  #place: Map<string, number> | null = null;
  #view: PlanDocument | null = null;

  constructor(document: CrdtDocument, part: ContentTypePart, options: ContentQueryOptions = {}) {
    this.#document = document;
    this.#part = part;
    this.#options = options;
    const rows = part.query?.rows;
    const declared = rows !== undefined && Object.hasOwn(part.roots, rows)
      ? part.roots[rows]
      : undefined;
    this.#query = declared?.kind === "list" ? part.query : undefined;
    this.#unsubscribe = loroOf(document).subscribe((batch) => this.#changed(batch));
  }

  /**
   * Whether the document's type has views the engine can page.
   */
  get queryable(): boolean {
    return this.#query !== undefined;
  }

  /**
   * Hears the rows and fields every change touched, after the engine has caught up with it.
   */
  onTouched(listener: (touches: readonly ContentQueryTouch[]) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Stops hearing the document; the engine answers nothing more.
   */
  dispose(): void {
    this.#unsubscribe();
    this.#listeners.clear();
    this.#indexes.clear();
    this.#orders.clear();
  }

  /**
   * Reads an untrusted request: its form, then every field it names against the plugin's
   * fields, so a column the plugin does not declare is refused by name.
   */
  read(request: unknown): ReadRequest {
    const query = this.#query;
    if (query === undefined) return { ok: false, reason: "no_query" };
    const read = check(CONTENT_WINDOW_REQUEST, request);
    if (!read.ok) return { ok: false, reason: "bad_request" };
    const declared = new Set(this.#fields(query));
    const named = [...read.value.fields, ...indexedFields(read.value)];
    if (!named.every((field) => declared.has(field))) return { ok: false, reason: "unknown_field" };
    return { ok: true, request: read.value };
  }

  /**
   * The plugin's fields, or none when its reader throws (logged).
   */
  #fields(query: ContentQueryPart): readonly string[] {
    try {
      const fields = query.fields(this.#plan());
      return Array.isArray(fields) ? fields.filter((field) => typeof field === "string") : [];
    } catch (error) {
      return loggedFallback(error, [], "process");
    }
  }

  /**
   * The window `request` asks for, once every index it needs is built.
   */
  async answer(request: ContentWindowRequest): Promise<ContentQueryAnswer> {
    for (const field of indexedFields(request)) await this.#build(field);
    return this.answerNow(request) ?? { ok: false, reason: "unreadable" };
  }

  /**
   * The window `request` asks for when every index it needs is built, or null when one is not.
   */
  answerNow(request: ContentWindowRequest): ContentQueryAnswer | null {
    const query = this.#query;
    if (query === undefined) return { ok: false, reason: "no_query" };
    if (!indexedFields(request).every((field) => this.#indexes.has(field))) return null;
    const order = this.#order(request);
    // A request for every field reads the document's own, which a column's change alters.
    const shape = request.everyField === true ? this.#shapeOf(query) : null;
    const fields = shape === null ? request.fields : shape.fields;
    const rows = order.slice(request.start, request.start + request.count).map((id) => ({
      id,
      values: fields.map((field) => this.#value(query, id, field)),
    }));
    const answer = { ok: true, total: order.length, rows, fields } as const;
    return shape?.columns === undefined ? answer : { ...answer, columns: shape.columns };
  }

  /**
   * The document's fields (at most a window's cap) and columns: kept while the columns root is
   * untouched when the type says what its columns are, read again each time when it does not.
   */
  #shapeOf(query: ContentQueryPart): DocumentShape {
    if (query.columns === undefined) return this.#readShape(query);
    this.#shape ??= this.#readShape(query);
    return this.#shape;
  }

  /**
   * Reads the document's fields and columns; a plugin's reader that throws reads none (logged).
   */
  #readShape(query: ContentQueryPart): DocumentShape {
    const fields = this.#fields(query).slice(0, CONTENT_WINDOW_CAPS.fields);
    const read = query.columns?.read;
    if (read === undefined) return { fields, columns: undefined };
    try {
      const columns = read(this.#plan());
      return {
        fields,
        columns: Array.isArray(columns) ? columns.slice(0, CONTENT_WINDOW_CAPS.fields) : [],
      };
    } catch (error) {
      return loggedFallback(error, { fields, columns: [] }, "process");
    }
  }

  /**
   * The plan view of the document, made again after each change.
   */
  #plan(): PlanDocument {
    this.#view ??= planDocumentOf(this.#document, this.#part);
    return this.#view;
  }

  /**
   * One field of one row, as a query reads it; a plugin's reader that throws reads empty.
   */
  #value(query: ContentQueryPart, row: string, field: string) {
    try {
      return queryValue(query.value(this.#plan(), row, field));
    } catch (error) {
      return loggedFallback(error, null, "process");
    }
  }

  /**
   * The rows in the document's unsorted order, read once until the rows change.
   */
  #rowIds(): string[] {
    const query = this.#query;
    if (query === undefined) return [];
    if (this.#rows === null) {
      this.#rows = orderedIds(loroOf(this.#document), query.rows);
      this.#place = new Map(this.#rows.map((id, index) => [id, index]));
    }
    return this.#rows;
  }

  /**
   * Whether `row` is a row of the document now.
   */
  #exists(row: string): boolean {
    const query = this.#query;
    return query !== undefined && loroOf(this.#document).getMap(query.rows).get(row) !== undefined;
  }

  /**
   * Builds `field`'s index once: from the cache when it holds this version, otherwise from the
   * document in slices, then into the cache.
   */
  #build(field: string): Promise<void> {
    if (this.#indexes.has(field) && !this.#building.has(field)) return Promise.resolve();
    const running = this.#building.get(field);
    if (running !== undefined) return running;
    const built = this.#fill(field).finally(() => this.#building.delete(field));
    this.#building.set(field, built);
    return built;
  }

  /**
   * Fills `field`'s index, yielding every `sliceMs`. Changes heard meanwhile land in the index as
   * it fills, since it is registered before the first slice.
   */
  async #fill(field: string): Promise<void> {
    const query = this.#query;
    if (query === undefined) return;
    const index = new Map<string, IndexedValue>();
    this.#indexes.set(field, index);
    const version = this.#document.version();
    if (this.#fromCache(field, version, index)) return;
    const rows = [...this.#rowIds()];
    const slice = this.#options.sliceMs ?? INDEX_SLICE_MS;
    let started = performance.now();
    for (let at = 0; at < rows.length; at++) {
      const row = rows[at];
      if (row !== undefined && !index.has(row)) {
        index.set(row, indexedValue(this.#value(query, row, field)));
      }
      if ((at & 255) === 255 && performance.now() - started > slice) {
        await (this.#options.pause ?? nextTask)();
        started = performance.now();
      }
    }
    this.#toCache(field, index);
  }

  /**
   * Fills `index` from the cache's entry for `version`, answering whether it did.
   */
  #fromCache(field: string, version: Uint8Array, index: Map<string, IndexedValue>): boolean {
    const cache = this.#options.cache;
    const name = this.#options.name;
    if (cache === undefined || name === undefined) return false;
    let bytes: Uint8Array | null;
    try {
      bytes = cache.read(indexCacheKey(name, field, version));
    } catch (error) {
      bytes = loggedFallback(error, null, "process");
    }
    const values = bytes === null ? null : decodeIndex(bytes);
    if (values === null) return false;
    for (const [row, value] of values) index.set(row, indexedValue(value));
    return true;
  }

  /**
   * Writes `index` to the cache under the document's version now; a failed write is logged and
   * passed over, since the index is rebuilt whenever it is missing.
   */
  #toCache(field: string, index: ReadonlyMap<string, IndexedValue>): void {
    const cache = this.#options.cache;
    const name = this.#options.name;
    if (cache === undefined || name === undefined) return;
    const values = new Map([...index].map(([row, each]) => [row, each.value]));
    try {
      cache.write(indexCacheKey(name, field, this.#document.version()), encodeIndex(values));
    } catch (error) {
      loggedFallback(error, undefined, "process");
    }
  }

  /**
   * The key `field` of `row` sorts and matches by.
   */
  #key = (field: string, row: string): IndexedValue["key"] =>
    this.#indexes.get(field)?.get(row)?.key ?? null;

  /**
   * The rows that pass `request`'s filters, in the order its sorts give and then the rows' own.
   * Each field's keys are read once into a list by position, and the positions are sorted, so a
   * sort of 50,000 rows compares lists and not the maps a key is looked up in (#2009).
   */
  #sorted(rows: readonly string[], request: ContentWindowRequest): string[] {
    const filters = request.filter ?? [];
    const sorts = request.sort ?? [];
    const read = (field: string) => rows.map((row) => this.#key(field, row));
    const filterColumns = filters.map((each) => read(each.field));
    const positions: number[] = [];
    for (let at = 0; at < rows.length; at++) {
      const passes = filters.every((each, nth) =>
        passesFilter(filterColumns[nth]?.[at] ?? null, each)
      );
      if (passes) positions.push(at);
    }
    // Positions come in the rows' own order, which is where a tie falls back to.
    if (sorts.length > 0) {
      positions.sort(positionComparator(sorts, sorts.map((each) => read(each.field))));
    }
    return positions.map((at) => rows[at] ?? "");
  }

  /**
   * The view's order for `request`: kept, or filtered and sorted from the rows now.
   */
  #order(request: ContentWindowRequest): readonly string[] {
    const rows = this.#rowIds();
    const sorts = request.sort ?? [];
    const filters = request.filter ?? [];
    if (sorts.length === 0 && filters.length === 0) return rows;
    const signature = orderSignature(request);
    const kept = this.#orders.get(signature);
    if (kept !== undefined) {
      // Touched last, so the least recently used order is the one let go.
      this.#orders.delete(signature);
      this.#orders.set(signature, kept);
      return kept.rows;
    }
    const passing = this.#sorted(rows, request);
    this.#orders.set(signature, {
      request,
      fields: new Set(indexedFields(request)),
      rows: passing,
    });
    if (this.#orders.size > MAX_KEPT_ORDERS) {
      const oldest = this.#orders.keys().next().value;
      if (oldest !== undefined) this.#orders.delete(oldest);
    }
    return passing;
  }

  /**
   * The rows and fields a batch of changes touched, read through the plugin's `changed`, whether
   * it moved the rows' order, and whether it changed the columns.
   */
  #touchesOf(batch: LoroEventBatch, query: ContentQueryPart) {
    const touches: ContentQueryTouch[] = [];
    let reordered = false;
    let columnsChanged = false;
    for (const event of batch.events) {
      const name = event.path[0];
      if (typeof name !== "string") continue;
      const root = declaredRootOf(name);
      if (query.columns !== undefined && root === query.columns.root) columnsChanged = true;
      if (name === `${query.rows}.order`) {
        reordered = true;
        continue;
      }
      const keys = event.diff.type === "map"
        ? Object.keys(event.diff.updated)
        : event.diff.type === "text"
        ? [""]
        : [];
      for (const key of keys) {
        const touch = this.#touchOf(query, root, key);
        if (touch !== null) touches.push(touch);
      }
    }
    return { touches, reordered, columnsChanged };
  }

  /**
   * What one changed key touches, by the plugin's reader; one that throws touches nothing.
   */
  #touchOf(query: ContentQueryPart, root: string, key: string): ContentQueryTouch | null {
    try {
      const touch = query.changed(root, key);
      if (touch === null || typeof touch !== "object" || typeof touch.row !== "string") return null;
      return { row: touch.row, field: typeof touch.field === "string" ? touch.field : null };
    } catch (error) {
      return loggedFallback(error, null, "process");
    }
  }

  /**
   * Catches the indexes and orders up with a batch of changes, then tells the listeners.
   */
  #changed(batch: LoroEventBatch): void {
    const query = this.#query;
    this.#view = null;
    if (query === undefined) return;
    const { touches, reordered, columnsChanged } = this.#touchesOf(batch, query);
    if (columnsChanged) this.#shape = null;
    const whole = reordered || touches.some((touch) => touch.field === null);
    for (const touch of touches) this.#reindex(query, touch);
    if (whole) {
      // A row added, removed or moved changes every order's places: each is built again when a
      // window next asks for it.
      this.#rows = null;
      this.#place = null;
      this.#orders.clear();
    } else this.#reorder(touches);
    if (touches.length === 0 && !reordered && !columnsChanged) return;
    for (const listener of this.#listeners) listener(touches);
  }

  /**
   * Updates every built index a touch reaches.
   */
  #reindex(query: ContentQueryPart, touch: ContentQueryTouch): void {
    const fields = touch.field === null ? [...this.#indexes.keys()] : [touch.field];
    for (const field of fields) {
      const index = this.#indexes.get(field);
      if (index === undefined) continue;
      if (this.#exists(touch.row)) {
        index.set(touch.row, indexedValue(this.#value(query, touch.row, field)));
      } else index.delete(touch.row);
    }
  }

  /**
   * Moves each touched row within every kept order that sorts or filters by its field: out,
   * then back in at its place when it still passes, a binary search each.
   */
  #reorder(touches: readonly ContentQueryTouch[]): void {
    for (const kept of this.#orders.values()) {
      const rows = new Set(
        touches.filter((touch) => touch.field !== null && kept.fields.has(touch.field)).map((
          touch,
        ) => touch.row),
      );
      if (rows.size === 0) continue;
      const filters = kept.request.filter ?? [];
      const compare = rowComparator(kept.request.sort ?? [], this.#key, this.#place ?? new Map());
      for (const row of rows) {
        const at = kept.rows.indexOf(row);
        if (at >= 0) kept.rows.splice(at, 1);
        if (!filters.every((each) => passesFilter(this.#key(each.field, row), each))) continue;
        kept.rows.splice(insertionPoint(kept.rows, row, compare), 0, row);
      }
    }
  }
}
