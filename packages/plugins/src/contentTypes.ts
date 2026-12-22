/**
 * @module
 * The content type contract (ADR-0406, #1662): what a plugin package's model entry declares for
 * each type of content document it owns, and the generic, Loro-hiding edit set its plans and
 * migration steps speak. Data and types only, so the model, the commands and every plugin package
 * read it without loading the CRDT.
 *
 * A content type names its roots (`ContentRoots`): maps of flat keys to plain values with a
 * schema, a text with a limit, a list or a tree of items with a schema, and maps of pointers typed
 * with the core's `ASSET_REF`. A plan reads the document through a `PlanDocument` (`get`, `page`,
 * `text`) and answers `ContentEdit`s (`set`, `text`, `move`); the content actor checks every edit
 * against the declared roots, computes its inverse and refuses the rest by name. No Loro type
 * crosses this line.
 *
 * ```mermaid
 * flowchart LR
 *   PART["ContentTypePart: roots, limits, create, readers, steps"] --> JOIN["joinModelParts"]
 *   PLAN["A plan: reads PlanDocument"] --> EDITS["ContentEdit: set, text, move"]
 *   EDITS --> ACTOR["The content actor checks, applies, inverts"]
 *   JOIN --> ACTOR
 * ```
 */
import { fieldsOf, type Infer, type Schema, text } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import type { ContentQueryPart } from "./contentQuery.ts";

/**
 * The core's pointer to an asset (ADR-0404 §2): `{ asset }`, the asset's 26-character vault id.
 * A plugin types every pointer field with this schema, so the derived pointer table finds its
 * pointers without the core knowing its roots.
 */
export const ASSET_REF = fieldsOf({
  asset: text({ min: 26, max: 26, pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/, description: "An asset" }),
});

/**
 * A pointer to an asset, as `ASSET_REF` reads it.
 */
export type AssetRef = Infer<typeof ASSET_REF>;

/**
 * A map root: flat keys, each holding one plain value its schema reads, or no value. One key per
 * field (`<row>.<column>`), never a whole record, so two writers of two fields both keep theirs.
 */
export interface MapRoot {
  readonly kind: "map";
  readonly value: Schema<unknown>;
  readonly maxKeys: number;
}

/**
 * A bucketed map root (ADR-0414 §2, ADR-0438): flat keys as a map root holds them, spread over
 * up to `buckets` maps by each key's part before its first `.` (a row's id for `<row>.<column>`):
 * a part that starts with a number and a `-` (`<n>-<id>`) names its bucket, any other is hashed.
 * A plugin that numbers its rows as it makes them gives each row a small bucket of its own, so the
 * first edit into a document of a million cells reads one row's keys and a window reads only its
 * rows' buckets. The count is recorded in the envelope when the document is made, so a key's
 * bucket never changes. One bucket holds at most `bucketKeys` keys. A plan reads and writes it as
 * one root.
 */
export interface BucketsRoot {
  readonly kind: "buckets";
  readonly value: Schema<unknown>;
  readonly maxKeys: number;
  readonly buckets: number;
  readonly bucketKeys: number;
}

/**
 * A pointer root: flat keys, each holding an `ASSET_REF`.
 */
export interface PointerRoot {
  readonly kind: "pointers";
  readonly maxKeys: number;
}

/**
 * A text root: one text, at most `maxLength` characters.
 */
export interface TextRoot {
  readonly kind: "text";
  readonly maxLength: number;
}

/**
 * A list root: items in an order, each a plain value its schema reads, addressed by an id of its
 * own, so two devices that make the same item make it once.
 */
export interface ListRoot {
  readonly kind: "list";
  readonly item: Schema<unknown>;
  readonly maxItems: number;
}

/**
 * A tree root: items under a parent item or at the top, each a plain value its schema reads, and
 * addressed by an id of its own.
 */
export interface TreeRoot {
  readonly kind: "tree";
  readonly item: Schema<unknown>;
  readonly maxItems: number;
}

/**
 * One root of a content document.
 */
export type ContentRoot = MapRoot | BucketsRoot | PointerRoot | TextRoot | ListRoot | TreeRoot;

/**
 * Every root of a content type, by name.
 */
export type ContentRoots = Readonly<Record<string, ContentRoot>>;

/**
 * The kinds of root, for checks of what a part declares.
 */
export const CONTENT_ROOT_KINDS = ["map", "buckets", "pointers", "text", "list", "tree"] as const;

/**
 * Names no content root may take: the core's envelope (`meta`) and the board index's header
 * fields, which only the core writes (ADR-0404 §2).
 */
export const RESERVED_ROOT_NAMES: ReadonlySet<string> = new Set([
  "meta",
  "kind",
  "box",
  "z",
  "parent",
  "layer",
  "lock",
  "stamps",
  "tags",
  "reactions",
  "content",
  "header",
]);

/**
 * One change to a text root: keep `retain` characters, add `insert`, or remove `delete`.
 */
export type TextChange =
  | { readonly retain: number }
  | { readonly insert: string }
  | { readonly delete: number };

/**
 * One edit a plan answers. `set` gives a key of a map or pointer root a plain value or removes it
 * (`null`), and on a list or tree root adds, replaces or removes the item `key` names (a new item
 * goes last, or under `parent` in a tree). `text` changes a text root. `move` moves an item of a
 * list or tree root to `index` (under `parent` in a tree; `null` is the top).
 */
export type ContentEdit =
  | {
    readonly operation: "set";
    readonly root: string;
    readonly key: string;
    readonly value: unknown;
    readonly parent?: string | null;
  }
  | { readonly operation: "text"; readonly root: string; readonly changes: readonly TextChange[] }
  | {
    readonly operation: "move";
    readonly root: string;
    readonly key: string;
    readonly index: number;
    readonly parent?: string | null;
  };

/**
 * One entry a `PlanDocument` pages through: a key with its value, and in a tree its parent.
 */
export interface PlanEntry {
  readonly key: string;
  readonly value: unknown;
  readonly parent?: string | null;
}

/**
 * A content document as a plan reads it, with no CRDT type in reach: a key's value or an item by
 * id (`get`), a page of entries in order (`page`: a map's keys sorted, a list's items in order, a
 * tree's items depth first), a text (`text`) and how many entries a root holds (`size`).
 */
export interface PlanDocument {
  readonly type: string;
  readonly version: number;
  /**
   * True while the vault's floor window for the owning plugin is open (ADR-0408 §4): a plan writes
   * both shapes, the old key the source of truth, until every device has acknowledged the floor.
   */
  readonly bothShapes: boolean;
  get(root: string, key: string): unknown;
  page(root: string, start: number, count: number): readonly PlanEntry[];
  text(root: string): string;
  size(root: string): number;
}

/**
 * The limits of one content type, each within the core's caps.
 */
export interface ContentLimits {
  /**
   * The most edits one plan or step may answer.
   */
  readonly maxEdits: number;
  /**
   * The most characters one plain value may take as JSON.
   */
  readonly maxValueLength: number;
}

/**
 * The plugin's writers of its content's plain value, run whatever the switch says (ADR-0406 §2).
 */
export interface ContentWriters {
  readonly markdown: (document: PlanDocument) => string;
  readonly csv?: (document: PlanDocument) => string;
  readonly canvas?: (document: PlanDocument) => unknown;
}

/**
 * One entry search keeps for a content document (ADR-0414 §8): a dataset's row, say, under its
 * own key, so a hit names the row it was found in and a change to one row replaces one entry.
 * `key` is 1 to 64 letters, digits, `_` and `-`; an entry with a key of another form is dropped.
 */
export interface SearchEntry {
  readonly key: string;
  readonly text: string;
}

/**
 * One migration step of a content type: from data version `from` to `from + 1`. `migrate` answers
 * the edits that bring the document's shape there; while the vault's floor window is open
 * (ADR-0408 §4) it only adds the new shape. `contract`, when the step changes a shape, answers the
 * edits that finish it once every device has acknowledged the floor: a pure function of the merged
 * state, so two devices running it at once write the same values. Outside the window a step may
 * change shape freely. Deterministic and idempotent: a step building a list or tree gives each item
 * an id derived from the step and its source key (ADR-0404 §8, ADR-0408 §5).
 */
export interface ContentStep {
  readonly from: number;
  readonly describe: string;
  readonly migrate: (document: PlanDocument) => readonly ContentEdit[];
  readonly contract?: (document: PlanDocument) => readonly ContentEdit[];
}

/**
 * What a plan throws to refuse by name: the input it was given is not one it can make a change
 * from. The message says what is wrong in plain words and holds no text from the document; the
 * actor answers it as a `bad_edit` refusal and changes nothing.
 */
export class ContentPlanRefusal extends InvalidOperationError {
  constructor(message: string) {
    super({ code: "content.edit-refused", message, context: { reason: "bad_edit" } });
    this.name = "ContentPlanRefusal";
  }
}

/**
 * A plugin's command on one of its documents, run inside the document's actor (#1668, ADR-0406):
 * from the document as it is and the command's input, which the plan checks itself, it answers the
 * generic edits that make the change. A pure function of its two arguments; it may throw a
 * `ContentPlanRefusal` to refuse by name, which the actor answers as a refusal.
 */
export type ContentPlan = (document: PlanDocument, input: unknown) => readonly ContentEdit[];

/**
 * One content type a plugin owns. Its name is a name of its own, such as a table's dataset, never
 * prefixed by a plugin id.
 */
export interface ContentTypePart {
  readonly type: string;
  readonly roots: ContentRoots;
  readonly limits: ContentLimits;
  /**
   * The edits that make a new document of the type.
   */
  readonly create: () => readonly ContentEdit[];
  /**
   * A short summary for the block's header, capped by the core.
   */
  readonly summary: (document: PlanDocument) => string;
  /**
   * The words search finds the document by, capped by the core.
   */
  readonly searchText: (document: PlanDocument) => string;
  /**
   * The document's search text as entries of their own, one a row (ADR-0414 §8), capped by the
   * core like `searchText`. A type without it is one entry, `document`, of its `searchText`.
   */
  readonly searchEntries?: (document: PlanDocument) => readonly SearchEntry[];
  readonly writers: ContentWriters;
  /**
   * What the core's window query reads, when the type has views: the rows, their fields and how
   * one field reads (ADR-0437). The core sorts, filters and pages inside the document's actor.
   */
  readonly query?: ContentQueryPart;
  /**
   * The plugin's commands on its documents by name (`board.table.row.add` is the plan
   * `row.add`), each run by `content.run` inside the document's actor, so an agent's command
   * reads the document as it is and writes it in one step, whoever holds the document open.
   */
  readonly plans?: Readonly<Record<string, ContentPlan>>;
  readonly steps: readonly ContentStep[];
}

/**
 * The core's caps on what a content type declares and does.
 */
export const CONTENT_CAPS = Object.freeze({
  roots: 32,
  rootName: 32,
  typeName: 32,
  keys: 1_000_000,
  textLength: 10_000_000,
  edits: 10_000,
  valueLength: 65_536,
  key: 256,
  summary: 200,
  searchText: 1_000_000,
  searchEntries: 1_000_000,
  steps: 64,
  buckets: 100_000,
  bucketKeys: 100_000,
});

/**
 * The form of a content type's name and of a root's name: a letter, then letters and digits.
 */
export const CONTENT_NAME_PATTERN = /^[a-z][A-Za-z0-9]{0,31}$/;
