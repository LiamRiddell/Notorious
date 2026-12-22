/**
 * @module
 * The target tables the measurement harness checks the chrome against (fiveStars 05): one JSON
 * file per surface in `targets/`, each row naming a part, a property, the value the reference
 * whiteboard's research gives it, the token that should draw it and the source of the number. A
 * table is read through its schema, so a file with a prototype name, an oversized file, a part name
 * or selector with script-shaped text, or an unknown property is refused with a `ValidationError`
 * naming the place, before anything opens a browser.
 */
import {
  check,
  checkJson,
  dictionary,
  type Infer,
  list,
  literal,
  number,
  object,
  oneOf,
  optional,
  text,
  union,
  ValidationError,
} from "../../packages/validation/module.ts";
import { STORY_THEMES } from "../configuration/theme.ts";
import { isStoryId } from "../scripts/storyPages.ts";

/**
 * The largest target file read, in bytes: a table of a few hundred rows is a few tens of KB.
 */
export const MAX_TARGET_BYTES = 256 * 1024;

/**
 * The properties a row can check, and how each is compared: lengths and durations by a
 * tolerance, colors by their distance, words exactly. `center-x` and `center-y` read how far the
 * part's center sits from the center of its `from` part, held to half a pixel (an icon's optical
 * center in its button, ADR-0420).
 */
export const PROPERTY_KINDS = {
  "width": "length",
  "height": "length",
  "left": "length",
  "top": "length",
  "right": "length",
  "bottom": "length",
  "radius": "length",
  "padding-top": "length",
  "padding-right": "length",
  "padding-bottom": "length",
  "padding-left": "length",
  "gap": "length",
  "font-size": "length",
  "line-height": "length",
  "border-width": "length",
  "font-weight": "number",
  "opacity": "number",
  "color": "color",
  "background-color": "color",
  "border-color": "color",
  "box-shadow": "words",
  "backdrop-filter": "words",
  "transition-duration": "duration",
  "count": "number",
  "center-x": "offset",
  "center-y": "offset",
} as const;

/**
 * A property a row can check.
 */
export type MeasuredProperty = keyof typeof PROPERTY_KINDS;

/**
 * How a property is compared.
 */
export type PropertyKind = (typeof PROPERTY_KINDS)[MeasuredProperty];

/**
 * Whether `name` is a property a row can check.
 */
export function isMeasuredProperty(name: string): name is MeasuredProperty {
  return Object.hasOwn(PROPERTY_KINDS, name);
}

/**
 * The names the table's words may use.
 */
const PROPERTY_NAMES = Object.keys(PROPERTY_KINDS).filter(isMeasuredProperty);

/**
 * A `data-measure` name: lowercase words joined by dashes.
 */
const PART_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/**
 * A CSS selector the harness takes: classes, ids, attributes, combinators and pseudo-classes in
 * plain characters. No angle brackets, braces, semicolons, slashes, backslashes or backticks,
 * so nothing in a selector can read as markup or script.
 */
const SELECTOR = /^[A-Za-z0-9_\-.#\[\]="':>~+*(), ]+$/;

/**
 * A surface name, which is also the target file's name and the sheet's folder.
 */
export const SURFACE_NAME = /^[a-z][A-Za-z0-9]{0,39}$/;

/**
 * Where a row's part is found: by its `data-measure` name, or by a selector for a part the kit
 * draws and the app cannot mark.
 */
const PLACE_FIELDS = {
  part: optional(text({ max: 64, pattern: PART_NAME })),
  selector: optional(text({ max: 200, pattern: SELECTOR })),
};

/**
 * One row: a part, a property, the value expected and where the number comes from.
 */
const ROW = object({
  ...PLACE_FIELDS,
  /**
   * What the row is called in the report, such as "Rail island radius".
   */
  name: text({ max: 120, pattern: /^[^<>`{}]+$/ }),
  property: oneOf(PROPERTY_NAMES),
  /**
   * A length in px, a duration in ms, a number, a CSS color or the exact words of a style.
   */
  expect: union([
    number({ min: -100_000, max: 100_000 }),
    text({ max: 200, pattern: /^[^<>`{};]*$/ }),
  ]),
  /**
   * The part a position is measured from (left, top, right, bottom); the window when absent.
   */
  from: optional(object(PLACE_FIELDS)),
  /**
   * The one theme the row holds in; both when absent.
   */
  theme: optional(oneOf(STORY_THEMES)),
  /**
   * The one story the row is read in; every story of the table when absent.
   */
  story: optional(text({ max: 200, pattern: /^[a-z0-9-]+$/ })),
  token: optional(text({ max: 64, pattern: /^[a-z][a-z0-9-]*$/ })),
  source: text({ max: 300, pattern: /^[^<>`{}]+$/ }),
});

/**
 * One story the table opens, with any arguments and the board zooms it is read at.
 */
const STORY = object({
  id: text({ max: 200, pattern: /^[a-z0-9-]+$/ }),
  args: optional(
    dictionary(
      union([
        text({ max: 100, pattern: /^[A-Za-z0-9 ._-]*$/ }),
        number({ min: -100_000, max: 100_000 }),
      ]),
      { max: 16, names: /^[a-z][A-Za-z0-9]{0,31}$/ },
    ),
  ),
  zooms: optional(list(number({ min: 1, max: 1000 }), { max: 8 })),
});

/**
 * A target file: its version, surface, stories and rows.
 */
const TARGET_FILE = object({
  version: literal(1),
  surface: text({ max: 40, pattern: SURFACE_NAME }),
  description: text({ max: 500, pattern: /^[^<>`{}]+$/ }),
  stories: list(STORY, { max: 32, min: 1 }),
  /**
   * The reference whiteboard shot the side by side sheet sets beside the first story: a file name
   * in the research's shots folder, which stays outside the repository.
   */
  referenceShot: optional(text({ max: 120, pattern: /^[A-Za-z0-9][A-Za-z0-9._-]*\.png$/ })),
  rows: list(ROW, { max: 1000, min: 1 }),
});

/**
 * A target file as read.
 */
export type TargetFile = Infer<typeof TARGET_FILE>;

/**
 * One row of a target file.
 */
export type TargetRow = TargetFile["rows"][number];

/**
 * Where a part is found.
 */
export type PartPlace = Infer<typeof ROW>["from"];

/**
 * Reads a target file's text: refused with a `ValidationError` when it is too large, is not
 * JSON, breaks the schema, names a story that is not a story id, or has a row with no place or
 * an expected value of the wrong kind for its property.
 */
export function readTargets(source: string, name = "targets"): TargetFile {
  if (source.length > MAX_TARGET_BYTES) {
    throw new ValidationError({
      path: name,
      message: `is larger than ${MAX_TARGET_BYTES} bytes`,
      tooLarge: true,
    });
  }
  const result = checkJson(TARGET_FILE, source, name);
  if (!result.ok) throw new ValidationError(result.problem);
  const file = result.value;
  for (const story of file.stories) {
    if (!isStoryId(story.id)) {
      throw new ValidationError({
        path: `${name}.stories`,
        message: "names a story id Storybook cannot make",
      });
    }
  }
  file.rows.forEach((row, index) => checkRow(row, `${name}.rows[${index}]`));
  return file;
}

/**
 * Refuses a row with no place, both places, or an expected value of the wrong kind.
 */
function checkRow(row: TargetRow, path: string): void {
  if ((row.part === undefined) === (row.selector === undefined)) {
    throw new ValidationError({ path, message: "must name a part or a selector, not both" });
  }
  const kind = PROPERTY_KINDS[row.property];
  const numeric = kind === "length" || kind === "duration" || kind === "number" ||
    kind === "offset";
  if (numeric !== (typeof row.expect === "number")) {
    throw new ValidationError({
      path: `${path}.expect`,
      message: numeric ? "must be a number for this property" : "must be words for this property",
    });
  }
  if (kind === "color" && typeof row.expect === "string" && parseableColor(row.expect) === false) {
    throw new ValidationError({ path: `${path}.expect`, message: "must be a CSS color" });
  }
}

/**
 * The colors a row may expect: hex, or rgb and rgba in numbers.
 */
const COLOR = text({
  max: 64,
  pattern:
    /^(?:#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(?:,\s*[\d.]+\s*)?\))$/,
});

/**
 * Whether `value` is a color the harness can read.
 */
function parseableColor(value: string): boolean {
  return check(COLOR, value).ok;
}
