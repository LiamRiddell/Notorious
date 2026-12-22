/**
 * @module
 * The row file commands of a table that shows a dataset, as plans the dataset's actor runs
 * (#1668, ADR-0477 §3, ADR-0486): `row.files`, `row.attach`, `row.file.move`, `row.file.remove` and
 * `row.cover`. A dataset keeps a row's files as registry assets: the `files` root holds
 * `<row>.<asset id>` pointing at the asset, and the `fileOrder` root the place of each among the
 * row's files. A file's name, size and picture size are the registry's, so a command's own
 * (`name`, `bytes`, `width`, `height`) are not kept here.
 *
 * A row's cover is its first picture, since the dataset has no key for a cover of its own: making
 * a picture the cover moves it to the first place, and a row cannot be left with no cover while
 * it holds a picture. Every plan reads the row as it is when it runs, so two writers attaching to
 * one row both keep their files, and each refuses by name, changing nothing, a row that is not
 * there, an asset that is no registry asset (a file of an older vault is stored again first), more
 * than 20 files, or a file the row does not hold.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["board.table.row.attach"] --> RUN["content.run row.attach"]
 *   RUN --> READ["the row's files, in their order"]
 *   READ --> EDITS["set files, set fileOrder"]
 * ```
 */
import {
  type ContentEdit,
  type ContentPlan,
  ContentPlanRefusal,
  type PlanDocument,
} from "@notorious/plugins";
import {
  isPictureAsset,
  MAX_ROW_FILES,
  ROW_FILE_ASSET_PATTERN,
  TABLE_PART_ID,
} from "@notorious/protocol";
import {
  check,
  fieldsOf,
  list,
  literal,
  nullable,
  number,
  object,
  optional,
  type Schema,
  text,
} from "@notorious/validation";
import { DATASET_LIMITS, datasetRows } from "./datasetDocument.ts";

/**
 * An asset as a command names it: the registry asset's id and its extension.
 */
const ASSET = text({ min: 1, max: 69, pattern: ROW_FILE_ASSET_PATTERN });

/**
 * A file as a command names it: its asset, and whether it is the cover. A command's name, size
 * and pixels are the registry's to know, so they are left unread, and what a command adds is
 * ignored.
 */
const FILE = fieldsOf({ asset: ASSET, cover: optional(literal(true)) });

/**
 * The form of a registry asset's id.
 */
const REGISTRY_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Reads `input` as `schema` or refuses by name.
 */
function read<Value>(schema: Schema<Value>, input: unknown): Value {
  const checked = check(schema, input, "input");
  if (!checked.ok) {
    throw new ContentPlanRefusal(`${checked.problem.path}: ${checked.problem.message}`);
  }
  return checked.value;
}

/**
 * The registry id an asset name carries, refused by name for a name of the older blob form, which
 * a dataset does not point at.
 */
function registryId(asset: string): string {
  const id = asset.slice(0, asset.indexOf("."));
  if (!REGISTRY_ID.test(id)) {
    throw new ContentPlanRefusal(
      "a file of a table that shows a dataset is a registry asset; store it again first",
    );
  }
  return id;
}

/**
 * The row's id, checked against the dataset's rows.
 */
function rowOf(document: PlanDocument, input: { readonly row: string }): string {
  if (!datasetRows(document).includes(input.row)) {
    throw new ContentPlanRefusal(`no row ${input.row.slice(0, 40)}`);
  }
  return input.row;
}

/**
 * The asset ids the row holds, in their order: by the place each has in `fileOrder`, then by id.
 */
function heldFiles(document: PlanDocument, row: string): string[] {
  const prefix = `${row}.`;
  const found: { id: string; place: number }[] = [];
  for (const entry of document.page("files", 0, DATASET_LIMITS.cells)) {
    if (!entry.key.startsWith(prefix)) continue;
    const id = entry.key.slice(prefix.length);
    const place = document.get("fileOrder", entry.key);
    found.push({ id, place: typeof place === "number" ? place : Number.MAX_SAFE_INTEGER });
  }
  return found
    .toSorted((left, right) => left.place - right.place || (left.id < right.id ? -1 : 1))
    .map((file) => file.id);
}

/**
 * The edits that take away every file of the rows in `rows`, in one pass over the files root: each
 * file's pointer and its place.
 */
export function takeAwayFilesOf(document: PlanDocument, rows: ReadonlySet<string>): ContentEdit[] {
  const edits: ContentEdit[] = [];
  for (const entry of document.page("files", 0, DATASET_LIMITS.cells)) {
    const dot = entry.key.indexOf(".");
    if (dot < 1 || !rows.has(entry.key.slice(0, dot))) continue;
    edits.push({ operation: "set", root: "files", key: entry.key, value: null });
    edits.push({ operation: "set", root: "fileOrder", key: entry.key, value: null });
  }
  return edits;
}

/**
 * The edit that points the row at asset `id`.
 */
function pointAt(row: string, id: string): ContentEdit {
  return { operation: "set", root: "files", key: `${row}.${id}`, value: { asset: id } };
}

/**
 * The edit that sets asset `id`'s place among the row's files.
 */
function place(row: string, id: string, at: number): ContentEdit {
  return { operation: "set", root: "fileOrder", key: `${row}.${id}`, value: at };
}

/**
 * The edits that take asset `id` away from the row: its pointer and its place.
 */
function takeAway(row: string, id: string): ContentEdit[] {
  return [
    { operation: "set", root: "files", key: `${row}.${id}`, value: null },
    { operation: "set", root: "fileOrder", key: `${row}.${id}`, value: null },
  ];
}

/**
 * The edits that put the row's files in the order `order` names, writing only the places that
 * changed and pointing at each file the row did not hold.
 */
function arrange(
  document: PlanDocument,
  row: string,
  order: readonly string[],
  held: ReadonlySet<string>,
): ContentEdit[] {
  const edits: ContentEdit[] = [];
  order.forEach((id, at) => {
    if (!held.has(id)) edits.push(pointAt(row, id));
    if (!held.has(id) || document.get("fileOrder", `${row}.${id}`) !== at) {
      edits.push(place(row, id, at));
    }
  });
  return edits;
}

/**
 * The ids a command's files name, once each, refused by name for an asset named twice or more
 * files than a row holds.
 */
function namedFiles(files: readonly { readonly asset: string }[]): string[] {
  const ids = files.map((file) => registryId(file.asset));
  if (new Set(ids).size !== ids.length) throw new ContentPlanRefusal("a file is named twice");
  if (ids.length > MAX_ROW_FILES) {
    throw new ContentPlanRefusal(`a row holds at most ${MAX_ROW_FILES} files`);
  }
  return ids;
}

/**
 * Sets a row's files whole and in order; a file the row held and the command leaves out is taken
 * away. A file marked as the cover goes first.
 */
const ROW_FILES: ContentPlan = (document, input) => {
  const given = read(
    object({
      row: TABLE_PART_ID,
      files: list(FILE, { max: MAX_ROW_FILES }),
    }),
    input,
  );
  const row = rowOf(document, given);
  const ids = namedFiles(given.files);
  // A file marked as the cover goes first, the others keeping their order.
  const cover = given.files.findIndex((file) => file.cover === true);
  const order = cover < 0 ? ids : moved(ids, ids[cover] ?? "", 0);
  const held = new Set(heldFiles(document, row));
  const gone = [...held].filter((id) => !order.includes(id));
  return [...gone.flatMap((id) => takeAway(row, id)), ...arrange(document, row, order, held)];
};

/**
 * Attaches files to the end of the row's files, leaving out any it holds already.
 */
const ROW_ATTACH: ContentPlan = (document, input) => {
  const given = read(
    object({ row: TABLE_PART_ID, files: list(FILE, { min: 1, max: MAX_ROW_FILES }) }),
    input,
  );
  const row = rowOf(document, given);
  const ids = namedFiles(given.files);
  const held = heldFiles(document, row);
  const added = ids.filter((id) => !held.includes(id));
  if (held.length + added.length > MAX_ROW_FILES) {
    throw new ContentPlanRefusal(
      `a row holds at most ${MAX_ROW_FILES} files, and this row holds ${held.length}`,
    );
  }
  return arrange(document, row, [...held, ...added], new Set(held));
};

/**
 * The row's files with `id` moved to place `to` (the end for a place past the last).
 */
function moved(held: readonly string[], id: string, to: number): string[] {
  const rest = held.filter((each) => each !== id);
  const at = Math.min(to, rest.length);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/**
 * Moves one of a row's files to another place among them.
 */
const ROW_FILE_MOVE: ContentPlan = (document, input) => {
  const given = read(
    object({
      row: TABLE_PART_ID,
      asset: ASSET,
      to: number({ min: 0, max: MAX_ROW_FILES - 1, whole: true }),
    }),
    input,
  );
  const row = rowOf(document, given);
  const id = registryId(given.asset);
  const held = heldFiles(document, row);
  if (!held.includes(id)) throw new ContentPlanRefusal(`row ${row} holds no file ${id}`);
  return arrange(document, row, moved(held, id, given.to), new Set(held));
};

/**
 * Takes one of a row's files away.
 */
const ROW_FILE_REMOVE: ContentPlan = (document, input) => {
  const given = read(object({ row: TABLE_PART_ID, asset: ASSET }), input);
  const row = rowOf(document, given);
  const id = registryId(given.asset);
  if (!heldFiles(document, row).includes(id)) {
    throw new ContentPlanRefusal(`row ${row} holds no file ${id}`);
  }
  return takeAway(row, id);
};

/**
 * Makes one of a row's pictures its cover, which is the first of its files.
 */
const ROW_COVER: ContentPlan = (document, input) => {
  const given = read(
    object({ row: TABLE_PART_ID, asset: nullable(text({ max: 69 })) }),
    input,
  );
  const row = rowOf(document, given);
  if (given.asset === null) {
    throw new ContentPlanRefusal(
      "a row's cover is its first picture; move another picture first to change it",
    );
  }
  if (!isPictureAsset(given.asset)) {
    throw new ContentPlanRefusal("only a picture can be a row's cover");
  }
  const id = registryId(given.asset);
  const held = heldFiles(document, row);
  if (!held.includes(id)) throw new ContentPlanRefusal(`row ${row} holds no file ${id}`);
  return arrange(document, row, moved(held, id, 0), new Set(held));
};

/**
 * The plans of a row's files by name, which the dataset's plans hold.
 */
export const DATASET_FILE_PLANS: Readonly<Record<string, ContentPlan>> = Object.freeze({
  "row.files": ROW_FILES,
  "row.attach": ROW_ATTACH,
  "row.file.move": ROW_FILE_MOVE,
  "row.file.remove": ROW_FILE_REMOVE,
  "row.cover": ROW_COVER,
});
