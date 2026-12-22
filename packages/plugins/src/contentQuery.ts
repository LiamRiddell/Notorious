/**
 * @module
 * The content window query (ADR-0437, ADR-0406 §10, ADR-0414 §4 and §9, #1754): how a block's
 * view reads its own content document a window at a time. The page asks its `ContentHost` for a
 * window: a range of the rows in the view's order, the fields it draws, a sort and a filter. The
 * document's actor answers with exactly that window, then patches it as the document changes, so
 * nothing pulls a whole dataset to the page.
 *
 * The plugin says what its rows and fields are (`ContentQueryPart`): which list root holds the
 * rows, which fields a document has, how one field of one row reads, and which row and field a
 * changed key touches. The core keeps a sorted index per sorted or filtered field and does the
 * paging, so a warm sort of 50,000 rows is a binary search plus the window's reads.
 *
 * Data and types only, so the page, the plugins and the core all read it.
 *
 * ```mermaid
 * flowchart LR
 *   VIEW["A block's view"] -->|"subscribe(request)"| HOST["ContentHost on the page"]
 *   HOST -->|"content.window.subscribe"| QUERIES["ContentQueries beside the actor"]
 *   QUERIES -->|"window, then patches"| HOST
 *   QUERIES --> INDEX["A sorted index per field"]
 *   INDEX --> PART["ContentQueryPart: rows, fields, value, changed"]
 * ```
 */
import {
  boolean,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  text,
  union,
  variant,
} from "@notorious/validation";
import type { PlanDocument } from "./contentTypes.ts";

/**
 * One field's value of one row as a query reads it: plain and comparable.
 */
export type ContentQueryValue = string | number | boolean | null;

/**
 * The bounds of one window request, so no page can ask for more than a view draws.
 */
export const CONTENT_WINDOW_CAPS = Object.freeze({
  /**
   * The most rows one window holds: a view's visible rows, overscan and one prefetched window.
   */
  count: 500,
  /**
   * The furthest row a window may start at.
   */
  start: 1_000_000,
  fields: 100,
  field: 64,
  sort: 3,
  filter: 8,
  filterText: 1_000,
});

/**
 * The ways a filter compares a field's value.
 */
export const CONTENT_FILTER_OPERATORS = [
  "equals",
  "notEquals",
  "contains",
  "empty",
  "notEmpty",
  "greater",
  "less",
] as const;

/**
 * The form of a field's name in a request: a letter or digit first, then letters, digits, `_`
 * and `-`, so a prototype name reads as any other unknown field and refuses.
 */
const FIELD_NAME = text({
  min: 1,
  max: CONTENT_WINDOW_CAPS.field,
  pattern: /^[A-Za-z0-9][A-Za-z0-9_-]*$/,
  description: "A field of the content's rows",
});

/**
 * A value a filter compares against.
 */
const FILTER_VALUE = union([
  nullable(text({ max: CONTENT_WINDOW_CAPS.filterText })),
  number({ min: -Number.MAX_VALUE, max: Number.MAX_VALUE }),
  boolean(),
]);

/**
 * The page's window request, read strictly as untrusted input in the document's actor: `start`
 * and `count` rows of the view's order, the `fields` to draw, then at most three sorts and eight
 * filters. A field not in the document's fields refuses the request by name. `everyField` asks
 * for every field the document has, in the document's order, which the window's `fields` names:
 * a view that does not hold its columns (a pointed table, ADR-0477) asks for them this way.
 */
export const CONTENT_WINDOW_REQUEST = object({
  start: number({ min: 0, max: CONTENT_WINDOW_CAPS.start, whole: true }),
  count: number({ min: 0, max: CONTENT_WINDOW_CAPS.count, whole: true }),
  fields: list(FIELD_NAME, { max: CONTENT_WINDOW_CAPS.fields, unique: true }),
  everyField: optional(boolean()),
  sort: optional(
    list(object({ field: FIELD_NAME, descending: boolean() }), { max: CONTENT_WINDOW_CAPS.sort }),
  ),
  filter: optional(
    list(
      object({
        field: FIELD_NAME,
        operator: oneOf(CONTENT_FILTER_OPERATORS),
        value: optional(FILTER_VALUE),
      }),
      { max: CONTENT_WINDOW_CAPS.filter },
    ),
  ),
});

/**
 * A window request as the actor read it.
 */
export type ContentWindowRequest = Infer<typeof CONTENT_WINDOW_REQUEST>;

/**
 * One sort of a request.
 */
export type ContentSort = NonNullable<ContentWindowRequest["sort"]>[number];

/**
 * One filter of a request.
 */
export type ContentFilter = NonNullable<ContentWindowRequest["filter"]>[number];

/**
 * One row of a window: its id and its values, one per requested field in the request's order.
 */
export interface ContentWindowRow {
  readonly id: string;
  readonly values: readonly ContentQueryValue[];
}

/**
 * A window the actor answers: from `start`, the rows of the view's order, `total` the rows the
 * filter keeps, and `sequence` counting the answers to this subscription, so a stale patch is
 * dropped.
 */
export interface ContentWindow {
  readonly sequence: number;
  readonly start: number;
  readonly total: number;
  readonly fields: readonly string[];
  readonly rows: readonly ContentWindowRow[];
  /**
   * The document's columns, in their order, when its type says what they are (ADR-0477 §5): sent
   * whole with the window, and again in a new window when one changes.
   */
  readonly columns?: readonly ContentQueryColumn[];
}

/**
 * One choice of a choice column: its id, its name and its color.
 */
export interface ContentQueryChoice {
  readonly id: string;
  readonly name: string;
  readonly color?: string;
}

/**
 * One column of a document as a window carries it: the id its rows' fields are named by, its
 * name, the type its cells hold, its width when it has one and its choices when it offers some.
 */
export interface ContentQueryColumn {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly width: number | null;
  readonly choices?: readonly ContentQueryChoice[];
}

/**
 * Why a window is refused, by name: a request of no form, a field the plugin does not declare, a
 * document of a type with no query, an embed past one level, or a document no longer readable.
 */
export type ContentQueryRefusal =
  | "bad_request"
  | "unknown_field"
  | "no_query"
  | "too_deep"
  | "unreadable"
  | "update_required"
  | "arriving"
  | "trashed"
  | "plugin_off"
  | "unreleased"
  | "newer";

/**
 * What the actor sends a subscription: the whole window, a patch of the rows that changed
 * (`index` within the window), a refusal, or the end of the subscription (its block removed, its
 * board closed, its document unloaded).
 */
export type ContentWindowMessage =
  | { readonly kind: "window"; readonly window: ContentWindow }
  | {
    readonly kind: "patch";
    readonly sequence: number;
    readonly total: number;
    readonly rows: readonly { readonly index: number; readonly row: ContentWindowRow }[];
  }
  | { readonly kind: "refused"; readonly reason: ContentQueryRefusal }
  | { readonly kind: "closed" };

/**
 * The reasons a window is refused, for reading a refusal back.
 */
export const CONTENT_QUERY_REFUSALS = [
  "bad_request",
  "unknown_field",
  "no_query",
  "too_deep",
  "unreadable",
  "update_required",
  "arriving",
  "trashed",
  "plugin_off",
  "unreleased",
  "newer",
] as const satisfies readonly ContentQueryRefusal[];

const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * One row of a window as it crosses a thread.
 */
const WINDOW_ROW = object({
  id: text({ min: 1, max: 256 }),
  values: list(
    union([
      nullable(text({ max: 10_000 })),
      number({ min: -Number.MAX_VALUE, max: Number.MAX_VALUE }),
      boolean(),
    ]),
    {
      max: CONTENT_WINDOW_CAPS.fields,
    },
  ),
});

/**
 * One column as it crosses a thread: every field bounded as the dataset bounds it.
 */
const WINDOW_COLUMN = object({
  id: FIELD_NAME,
  name: text({ max: 200 }),
  type: text({ max: 32 }),
  width: nullable(number({ min: 0, max: 100_000 })),
  choices: optional(
    list(
      object({
        id: FIELD_NAME,
        name: text({ max: 200 }),
        color: optional(text({ max: 32 })),
      }),
      { max: 50 },
    ),
  ),
});

/**
 * A `ContentWindowMessage` as the core reads it from a content worker before it is handed on:
 * every field bounded as a window request bounds it.
 */
export const CONTENT_WINDOW_MESSAGE = variant("kind", [
  object({
    kind: literal("window"),
    window: object({
      sequence: COUNT,
      start: number({ min: 0, max: CONTENT_WINDOW_CAPS.start, whole: true }),
      total: COUNT,
      fields: list(FIELD_NAME, { max: CONTENT_WINDOW_CAPS.fields }),
      rows: list(WINDOW_ROW, { max: CONTENT_WINDOW_CAPS.count }),
      columns: optional(list(WINDOW_COLUMN, { max: CONTENT_WINDOW_CAPS.fields })),
    }),
  }),
  object({
    kind: literal("patch"),
    sequence: COUNT,
    total: COUNT,
    rows: list(
      object({
        index: number({ min: 0, max: CONTENT_WINDOW_CAPS.count, whole: true }),
        row: WINDOW_ROW,
      }),
      { max: CONTENT_WINDOW_CAPS.count },
    ),
  }),
  object({ kind: literal("refused"), reason: oneOf(CONTENT_QUERY_REFUSALS) }),
  object({ kind: literal("closed") }),
]);

/**
 * What a row's changed key touches: the row, and the field, or `null` for the row as a whole (a
 * row added, removed or moved).
 */
export interface ContentQueryTouch {
  readonly row: string;
  readonly field: string | null;
}

/**
 * What a content type with views declares for the core's window query.
 */
export interface ContentQueryPart {
  /**
   * The list root whose items are the rows, in the view's unsorted order.
   */
  readonly rows: string;
  /**
   * The fields the document's rows have; a request naming another is refused.
   */
  readonly fields: (document: PlanDocument) => readonly string[];
  /**
   * One field of one row, read with `document.get`, never a whole root.
   */
  readonly value: (document: PlanDocument, row: string, field: string) => ContentQueryValue;
  /**
   * The row and field a changed key of a root touches, or null when it touches no row.
   */
  readonly changed: (root: string, key: string) => ContentQueryTouch | null;
  /**
   * What the document's columns are, for a type whose rows have them: the root that holds them,
   * and how they read, in their order. A change to a key of that root sends the views their
   * window again with the columns as they are now. The ids are the fields `fields` answers.
   */
  readonly columns?: {
    readonly root: string;
    readonly read: (document: PlanDocument) => readonly ContentQueryColumn[];
  };
}

/**
 * What a `ContentHost` holds for its view: waiting for the first window, a window, a refusal,
 * a skeleton with an Open link for an embed past one level, or closed.
 */
export type ContentHostState =
  | { readonly status: "waiting" }
  | { readonly status: "ready"; readonly window: ContentWindow }
  | { readonly status: "refused"; readonly reason: ContentQueryRefusal }
  | { readonly status: "tooDeep" }
  | { readonly status: "closed" };

/**
 * How a block's view reads its document on the page (ADR-0406 §10): it subscribes with a window
 * request and hears every state; a new subscription replaces the one before it, canceling what
 * was in flight.
 */
export interface ContentHost {
  readonly state: ContentHostState;
  subscribe(
    request: ContentWindowRequest,
    listener: (state: ContentHostState) => void,
  ): () => void;
}
