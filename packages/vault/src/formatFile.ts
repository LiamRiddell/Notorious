/**
 * @module
 * Reading a small JSON file that carries a format number, such as a vault's `notorious.json` or
 * a document's `doc.json`. The file may come from any device or be damaged, so it is read
 * through a schema; and the format is read first, on its own, so a file a newer Notorious wrote
 * is refused as newer even when its other fields have changed shape.
 */
import {
  check,
  checkJson,
  fieldsOf,
  type Infer,
  number,
  type Schema,
  unknownValue,
} from "@notorious/validation";

/**
 * A format number: a whole number from 1.
 */
export const FORMAT = number({
  min: 1,
  max: Number.MAX_SAFE_INTEGER,
  whole: true,
  refusal: "must be a positive whole number",
});

/**
 * The format field on its own, read before the rest of the file.
 */
const FORMAT_FIELD = fieldsOf({ format: FORMAT });

/**
 * What reading a format file found: its fields, or why it was refused.
 */
export type FormatFileReading<Output> =
  | { readonly ok: true; readonly value: Output }
  | { readonly ok: false; readonly problem: "bad_manifest"; readonly message: string }
  | {
    readonly ok: false;
    readonly problem: "newer_format";
    readonly message: string;
    readonly format: number;
  };

/**
 * Reads `text`, the content of `file`, through `schema`: refused as `bad_manifest` when it is
 * not JSON, not an object or breaks the schema, and as `newer_format` when its format is newer
 * than `newest`. A refusal's message names the field at fault, such as
 * `notorious.json.createdAt: must be a date`.
 */
export function readFormatFile<const Described extends Schema<{ readonly format: number }>>(
  text: string,
  file: string,
  schema: Described,
  newest: number,
): FormatFileReading<Infer<Described>> {
  const parsed = checkJson(unknownValue(), text, file);
  if (!parsed.ok) {
    return { ok: false, problem: "bad_manifest", message: `${file} is not valid JSON` };
  }
  const format = check(FORMAT_FIELD, parsed.value, file);
  if (!format.ok) {
    return { ok: false, problem: "bad_manifest", message: describeProblem(format.problem) };
  }
  if (format.value.format > newest) {
    const message = `made by a newer Notorious (format ${format.value.format})`;
    return { ok: false, problem: "newer_format", message, format: format.value.format };
  }
  const read = check(schema, parsed.value, file);
  if (!read.ok) {
    return { ok: false, problem: "bad_manifest", message: describeProblem(read.problem) };
  }
  return { ok: true, value: read.value };
}

/**
 * A problem as one line: where, then what.
 */
function describeProblem(problem: { readonly path: string; readonly message: string }): string {
  return `${problem.path}: ${problem.message}`;
}
