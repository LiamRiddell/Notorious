/**
 * @module
 * Which style each kind of block takes (ADR-0056): every kind's definition declares the style
 * fields it accepts, each field's default and the values it allows, and a group (the block's
 * shape, its text, the block as a whole) that orders the toolbar's items. A field a kind does not
 * declare, or a value outside a declaration, is refused with `bad_style` naming the field and the
 * values it allows, so an agent and a person get the same answer. A stored style is read
 * tolerantly: each field on its own, through its shape and its kind's declaration, so a value an
 * older build, a newer one or a hostile writer left reads as the default and is never rewritten.
 *
 * ```mermaid
 * flowchart LR
 *   DECLARED["A kind's declaration:<br/>fields, defaults, palettes"] --> CHECK["checkStyle: refused by name"]
 *   DECLARED --> READ["readStyle: tolerant, field by field"]
 *   DECLARED --> RESOLVED["resolveStyle: every field,<br/>defaults filled in"]
 *   RESOLVED --> DRAWN["Canvas, cards, toolbar state"]
 * ```
 */
import {
  type BlockBorderStyle,
  type BlockStyle,
  type FontFamily,
  isStyleField,
  joinChoices,
  type LinkView,
  type MAP_LAYOUTS,
  NO_STYLE,
  type PenTool,
  type ShapeType,
  type Stamp,
  type StickyShape,
  STYLE_FIELD_VALUES,
  STYLE_FIELDS,
  STYLE_LIMITS,
  STYLE_PATCH,
  type StyleField,
  type StylePatch,
  type TextAlign,
  type VerticalAlign,
  type WidthMode,
} from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import { BOARD_COLORS, isBoardColor, isStickyColor, STICKY_COLORS } from "../palette.ts";

/**
 * Where a field's control sits on the context toolbar: with the block's shape (fill, border),
 * with its text, or with the block as a whole.
 */
export type StyleGroup = "shape" | "text" | "block";

/**
 * The palette a color field offers: the board's 23 colors, or the stickies' 16.
 */
export type PaletteName = "board" | "sticky";

/**
 * A color field a kind takes: the palette its names come from, and whether a custom `#rrggbb`,
 * `none` (no fill, no border) and `auto` (the kind's own: the fill's ink for text, the kind's
 * hairline for a border) are allowed too.
 */
export interface ColorDeclaration {
  readonly type: "color";
  readonly group: StyleGroup;
  readonly palette: PaletteName;
  readonly custom: boolean;
  readonly none: boolean;
  readonly auto: boolean;
  readonly default: string;
}

/**
 * A number field a kind takes, from `minimum` to `maximum` in steps of `step`. A type size may
 * also be `auto`, the kind's own size for its text.
 */
export interface NumberDeclaration {
  readonly type: "number";
  readonly group: StyleGroup;
  readonly minimum: number;
  readonly maximum: number;
  readonly step: number;
  readonly auto: boolean;
  readonly default: number | "auto";
}

/**
 * A field a kind takes as on or off (#206): true or false, with the default it reads as when
 * the block sets nothing.
 */
export interface ToggleDeclaration {
  readonly type: "toggle";
  readonly group: StyleGroup;
  readonly default: boolean;
}

/**
 * A field a kind takes as one of a few words.
 */
export interface ChoiceDeclaration<Choice extends string> {
  readonly type: "choice";
  readonly group: StyleGroup;
  readonly choices: readonly Choice[];
  readonly default: Choice;
}

/**
 * The style fields a kind takes, each with its default and the values it allows. A field left
 * out is one the kind refuses.
 */
export interface StyleDeclarations {
  readonly fill?: ColorDeclaration;
  readonly fillOpacity?: NumberDeclaration;
  readonly border?: ColorDeclaration;
  readonly borderOpacity?: NumberDeclaration;
  readonly borderStyle?: ChoiceDeclaration<BlockBorderStyle>;
  readonly borderWidth?: NumberDeclaration;
  readonly cornerRadius?: NumberDeclaration;
  readonly textColor?: ColorDeclaration;
  readonly textOpacity?: NumberDeclaration;
  readonly fontFamily?: ChoiceDeclaration<FontFamily>;
  readonly fontSize?: NumberDeclaration;
  readonly textAlign?: ChoiceDeclaration<TextAlign>;
  readonly verticalAlign?: ChoiceDeclaration<VerticalAlign>;
  readonly shape?: ChoiceDeclaration<ShapeType>;
  readonly widthMode?: ChoiceDeclaration<WidthMode>;
  readonly pen?: ChoiceDeclaration<PenTool>;
  readonly strokeOpacity?: NumberDeclaration;
  readonly stickyShape?: ChoiceDeclaration<StickyShape>;
  readonly showAuthor?: ToggleDeclaration;
  readonly linkView?: ChoiceDeclaration<LinkView>;
  readonly stamp?: ChoiceDeclaration<Stamp>;
  readonly mapRoot?: ToggleDeclaration;
  readonly mapLayout?: ChoiceDeclaration<(typeof MAP_LAYOUTS)[number]>;
}

/**
 * One field's declaration, whichever field it is.
 */
export type FieldDeclaration =
  | ColorDeclaration
  | NumberDeclaration
  | ToggleDeclaration
  | ChoiceDeclaration<string>;

/**
 * A kind's whole style with every field it takes filled in: the block's own value, or the
 * kind's default. Fields the kind does not take are left out.
 */
export type ResolvedStyle = BlockStyle;

/**
 * Why a style was refused: the field, and what it allows, in words.
 */
export interface StyleRefusal {
  readonly field: string;
  readonly message: string;
}

/**
 * What the definitions need of a kind to check its style: its declarations and its noun.
 */
export interface StyledKind {
  readonly style: StyleDeclarations;
  readonly noun: { readonly bare: string; readonly indefinite: string };
}

/**
 * A field's declaration in a kind, read without reaching any inherited property.
 */
export function declarationOf(
  declarations: StyleDeclarations,
  field: string,
): FieldDeclaration | undefined {
  if (!isStyleField(field) || !Object.hasOwn(declarations, field)) return undefined;
  return declarations[field];
}

/**
 * The names a palette offers.
 */
export function paletteNames(palette: PaletteName): readonly string[] {
  return palette === "sticky" ? STICKY_COLORS : BOARD_COLORS;
}

/**
 * Whether a color value is one a color declaration allows.
 */
function allowsColor(declaration: ColorDeclaration, value: unknown): boolean {
  if (typeof value !== "string") return false;
  if (value === "none") return declaration.none;
  if (value === "auto") return declaration.auto;
  if (/^#[0-9a-f]{6}$/.test(value)) return declaration.custom;
  return declaration.palette === "sticky" ? isStickyColor(value) : isBoardColor(value);
}

/**
 * Whether a number value is one a number declaration allows: in its range, or `auto` where it
 * takes it.
 */
function allowsNumber(declaration: NumberDeclaration, value: unknown): boolean {
  if (value === "auto") return declaration.auto;
  return typeof value === "number" && Number.isFinite(value) &&
    value >= declaration.minimum && value <= declaration.maximum;
}

/**
 * Whether a value is one a declaration allows. The value has passed its shape already.
 */
export function allowsValue(declaration: FieldDeclaration, value: unknown): boolean {
  switch (declaration.type) {
    case "color":
      return allowsColor(declaration, value);
    case "number":
      return allowsNumber(declaration, value);
    case "toggle":
      return typeof value === "boolean";
    case "choice":
      return typeof value === "string" && declaration.choices.some((choice) => choice === value);
  }
}

/**
 * What a declaration allows, in words, for a refusal: the sixteen names of a sticky's fill, a
 * range of numbers, or the choices.
 */
export function allowedWords(declaration: FieldDeclaration): string {
  switch (declaration.type) {
    case "color": {
      const extra = [
        ...(declaration.custom ? ["#rrggbb"] : []),
        ...(declaration.none ? ["none"] : []),
        ...(declaration.auto ? ["auto"] : []),
      ];
      return joinChoices([...paletteNames(declaration.palette), ...extra]);
    }
    case "number": {
      const range = `a number from ${declaration.minimum} to ${declaration.maximum}`;
      return declaration.auto ? `${range} or auto` : range;
    }
    case "toggle":
      return "true or false";
    case "choice":
      return joinChoices(declaration.choices);
  }
}

/**
 * Checks a style or a patch against a kind: every field named must be one the kind takes, and
 * every value one it allows (null, in a patch, resets a field and is always allowed). Answers
 * the first field refused, or null when the kind takes all of it.
 */
export function checkStyle(
  kind: StyledKind,
  style: BlockStyle | StylePatch,
): StyleRefusal | null {
  // A frozen style checked against a kind before gets the same answer: one command styling
  // 10,000 blocks hands each the same frozen patch, so it is checked once per kind.
  if (!Object.isFrozen(style)) return refusalOf(kind, style);
  const answers = CHECKED.get(style) ?? new WeakMap<StyleDeclarations, StyleRefusal | null>();
  CHECKED.set(style, answers);
  const known = answers.get(kind.style);
  if (known !== undefined) return known;
  const answer = refusalOf(kind, style);
  answers.set(kind.style, answer);
  return answer;
}

/**
 * Each frozen style's answer, per kind's declarations.
 */
const CHECKED = new WeakMap<object, WeakMap<StyleDeclarations, StyleRefusal | null>>();

/**
 * The first field of `style` the kind refuses, or null.
 */
function refusalOf(kind: StyledKind, style: BlockStyle | StylePatch): StyleRefusal | null {
  for (const field of Object.keys(style)) {
    const declaration = declarationOf(kind.style, field);
    if (declaration === undefined) {
      const takes = Object.keys(kind.style);
      const what = takes.length === 0 ? "no style" : joinChoices(takes);
      return {
        field,
        message: `${kind.noun.indefinite} has no style field ${field}; it takes ${what}`,
      };
    }
    const value: unknown = Reflect.get(style, field);
    if (value === null || allowsValue(declaration, value)) continue;
    return {
      field,
      message: `${kind.noun.indefinite}'s ${field} is ${allowedWords(declaration)}`,
    };
  }
  return null;
}

/**
 * Reads a stored style through a kind's declarations, field by field: a field the kind takes,
 * in shape and allowed, is kept; anything else (an unknown field, a value out of range, a
 * sticky's fill outside its palette) reads as the default. Only own fields are read. Answers
 * NO_STYLE, the one shared empty style, when nothing is set.
 */
export function readStyle(kind: StyledKind, stored: unknown): BlockStyle {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return NO_STYLE;
  const read: WritableStyle = {};
  let count = 0;
  for (const field of STYLE_FIELDS) {
    if (!Object.hasOwn(stored, field)) continue;
    const declaration = declarationOf(kind.style, field);
    if (declaration === undefined) continue;
    if (copyField(read, field, Reflect.get(stored, field), declaration)) count++;
  }
  return count === 0 ? NO_STYLE : Object.freeze(read);
}

/**
 * A style being built field by field.
 */
type WritableStyle = { -readonly [Field in StyleField]?: BlockStyle[Field] };

/**
 * Each field's reader: the value in its stored form, or undefined when it is not one in shape.
 * Typed per field, so a style built from them needs no second reading as a whole.
 */
const FIELD_READERS: { readonly [Field in StyleField]: (raw: unknown) => BlockStyle[Field] } =
  Object.freeze({
    fill: (raw) => readValue(STYLE_FIELD_VALUES.fill, raw),
    fillOpacity: (raw) => readValue(STYLE_FIELD_VALUES.fillOpacity, raw),
    border: (raw) => readValue(STYLE_FIELD_VALUES.border, raw),
    borderOpacity: (raw) => readValue(STYLE_FIELD_VALUES.borderOpacity, raw),
    borderStyle: (raw) => readValue(STYLE_FIELD_VALUES.borderStyle, raw),
    borderWidth: (raw) => readValue(STYLE_FIELD_VALUES.borderWidth, raw),
    cornerRadius: (raw) => readValue(STYLE_FIELD_VALUES.cornerRadius, raw),
    textColor: (raw) => readValue(STYLE_FIELD_VALUES.textColor, raw),
    textOpacity: (raw) => readValue(STYLE_FIELD_VALUES.textOpacity, raw),
    fontFamily: (raw) => readValue(STYLE_FIELD_VALUES.fontFamily, raw),
    fontSize: (raw) => readValue(STYLE_FIELD_VALUES.fontSize, raw),
    textAlign: (raw) => readValue(STYLE_FIELD_VALUES.textAlign, raw),
    verticalAlign: (raw) => readValue(STYLE_FIELD_VALUES.verticalAlign, raw),
    shape: (raw) => readValue(STYLE_FIELD_VALUES.shape, raw),
    widthMode: (raw) => readValue(STYLE_FIELD_VALUES.widthMode, raw),
    pen: (raw) => readValue(STYLE_FIELD_VALUES.pen, raw),
    strokeOpacity: (raw) => readValue(STYLE_FIELD_VALUES.strokeOpacity, raw),
    stickyShape: (raw) => readValue(STYLE_FIELD_VALUES.stickyShape, raw),
    showAuthor: (raw) => readValue(STYLE_FIELD_VALUES.showAuthor, raw),
    linkView: (raw) => readValue(STYLE_FIELD_VALUES.linkView, raw),
    stamp: (raw) => readValue(STYLE_FIELD_VALUES.stamp, raw),
    mapRoot: (raw) => readValue(STYLE_FIELD_VALUES.mapRoot, raw),
    mapLayout: (raw) => readValue(STYLE_FIELD_VALUES.mapLayout, raw),
  });

/**
 * A value read with its schema, or undefined when the schema refuses it.
 */
function readValue<Value>(schema: Schema<Value>, raw: unknown): Value | undefined {
  const read = check(schema, raw);
  return read.ok ? read.value : undefined;
}

/**
 * Copies `raw` into `style` as `field` when it is a value in shape that the declaration allows;
 * answers whether it did.
 */
function copyField<Field extends StyleField>(
  style: WritableStyle,
  field: Field,
  raw: unknown,
  declaration: FieldDeclaration,
): boolean {
  const value = readAllowed(field, raw, declaration);
  if (value === undefined) return false;
  style[field] = value;
  return true;
}

/**
 * The most stored values remembered for one field of one declaration before they are all
 * forgotten: a board uses a handful of colors and sizes, so a few hundred is plenty.
 */
export const REMEMBERED_VALUES = 256;

/**
 * Each stored value already read for each field, and what it read as: the value, or undefined
 * when it was refused. Typed per field, as FIELD_READERS is, so a remembered value needs no
 * second reading.
 */
type ReadValues = { readonly [Field in StyleField]: Map<unknown, BlockStyle[Field] | undefined> };

/**
 * An empty store of values read, one map per field.
 */
function newReadValues(): ReadValues {
  // One map per style field, every field of the protocol's list.
  return {
    fill: new Map(),
    fillOpacity: new Map(),
    border: new Map(),
    borderOpacity: new Map(),
    borderStyle: new Map(),
    borderWidth: new Map(),
    cornerRadius: new Map(),
    textColor: new Map(),
    textOpacity: new Map(),
    fontFamily: new Map(),
    fontSize: new Map(),
    textAlign: new Map(),
    verticalAlign: new Map(),
    shape: new Map(),
    widthMode: new Map(),
    pen: new Map(),
    strokeOpacity: new Map(),
    stickyShape: new Map(),
    showAuthor: new Map(),
    linkView: new Map(),
    stamp: new Map(),
    mapRoot: new Map(),
    mapLayout: new Map(),
  };
}

/**
 * The values read under each declaration (#199). Reading one field through its schema and its
 * declaration is the dearest step of reading a style, and restyling 10,000 blocks reads the same
 * few values 20,000 times: the undo of each block and what the undo expects.
 */
const READ_VALUES = new WeakMap<FieldDeclaration, ReadValues>();

/**
 * `raw` read as `field` under `declaration`: the value when it is in shape and allowed, else
 * undefined. A string, or a number other than -0, is answered from the values remembered, since
 * the answer depends on nothing else; -0, which a map does not tell from 0, is read every time.
 */
export function readAllowed<Field extends StyleField>(
  field: Field,
  raw: unknown,
  declaration: FieldDeclaration,
): BlockStyle[Field] | undefined {
  const remembers = typeof raw === "string" || (typeof raw === "number" && !Object.is(raw, -0));
  if (!remembers) return readThrough(field, raw, declaration);
  let store = READ_VALUES.get(declaration);
  if (store === undefined) {
    store = newReadValues();
    READ_VALUES.set(declaration, store);
  }
  const values: Map<unknown, BlockStyle[Field] | undefined> = store[field];
  if (values.has(raw)) return values.get(raw);
  const allowed = readThrough(field, raw, declaration);
  // A hostile document storing a million different numbers costs no more than this many.
  if (values.size >= REMEMBERED_VALUES) values.clear();
  values.set(raw, allowed);
  return allowed;
}

/**
 * `raw` read as `field` through its schema, then held to `declaration`; undefined when either
 * refuses it.
 */
function readThrough<Field extends StyleField>(
  field: Field,
  raw: unknown,
  declaration: FieldDeclaration,
): BlockStyle[Field] | undefined {
  const value = FIELD_READERS[field](raw);
  return value !== undefined && allowsValue(declaration, value) ? value : undefined;
}

/**
 * Copies `field` of `from` into `style`, as it is.
 */
function copySet<Field extends StyleField>(
  style: WritableStyle,
  from: BlockStyle,
  field: Field,
): void {
  const value = from[field];
  if (value !== undefined) style[field] = value;
}

/**
 * A kind's whole style: each field it takes, the block's own value or the kind's default. A
 * style that sets nothing gives the kind's defaults, the same object every time.
 */
export function resolveStyle(kind: StyledKind, style: BlockStyle): ResolvedStyle {
  if (style === NO_STYLE) return defaultsOf(kind);
  const resolved: WritableStyle = { ...defaultsOf(kind) };
  for (const field of STYLE_FIELDS) {
    if (declarationOf(kind.style, field) !== undefined) copySet(resolved, style, field);
  }
  return Object.freeze(resolved);
}

/**
 * Each kind's defaults, made once per declarations object.
 */
const DEFAULTS = new WeakMap<StyleDeclarations, ResolvedStyle>();

/**
 * A kind's defaults: every field it takes at its default value.
 */
export function defaultsOf(kind: StyledKind): ResolvedStyle {
  const known = DEFAULTS.get(kind.style);
  if (known !== undefined) return known;
  const defaults: WritableStyle = {};
  for (const field of STYLE_FIELDS) {
    const declaration = declarationOf(kind.style, field);
    if (declaration !== undefined) copyField(defaults, field, declaration.default, declaration);
  }
  const made = Object.freeze(defaults);
  DEFAULTS.set(kind.style, made);
  return made;
}

/**
 * Checks a kind's declarations when its definition is made: each a field the protocol knows,
 * each default allowed by its own declaration, and each number range inside the protocol's
 * limits. Answers what is wrong, or null.
 */
export function declarationProblem(declarations: StyleDeclarations): string | null {
  const unknown = Object.keys(declarations).find((field) => !isStyleField(field));
  if (unknown !== undefined) return `declares ${JSON.stringify(unknown)}, which is no style`;
  for (const field of STYLE_FIELDS) {
    const declaration = declarationOf(declarations, field);
    if (declaration === undefined) continue;
    const shape = check(STYLE_FIELD_VALUES[field], declaration.default);
    if (!shape.ok || !allowsValue(declaration, declaration.default)) {
      return `has a default for ${field} outside its own values`;
    }
    if (declaration.type === "number" && !insideLimits(field, declaration)) {
      return `allows ${field} outside the protocol's range`;
    }
  }
  return null;
}

/**
 * Whether a number declaration's range lies inside the protocol's limits for its field.
 */
function insideLimits(field: StyleField, declaration: NumberDeclaration): boolean {
  const limits = field === "borderWidth"
    ? STYLE_LIMITS.borderWidth
    : field === "cornerRadius"
    ? STYLE_LIMITS.cornerRadius
    : field === "fontSize"
    ? STYLE_LIMITS.fontSize
    : STYLE_LIMITS.opacity;
  return [declaration.minimum, declaration.maximum, declaration.step].every(Number.isFinite) &&
    declaration.step > 0 && declaration.minimum >= limits.min &&
    declaration.maximum <= limits.max && declaration.minimum <= declaration.maximum;
}

/**
 * A patch being built field by field.
 */
type WritablePatch = { -readonly [Field in StyleField]?: StylePatch[Field] };

/**
 * The patch that puts `fields` back as `style` holds them: each field's value, or null for one
 * it does not set, so the field reads as the kind's default again.
 */
export function patchBack(style: BlockStyle, fields: readonly StyleField[]): StylePatch {
  const patch: WritablePatch = {};
  for (const field of fields) putBack(patch, style, field);
  return patch;
}

/**
 * The patch that puts `fields` back as a block of `kind` stores them, each read with `stored`:
 * the value as `readStyle` reads it, or null for a field the kind does not take or a value it
 * refuses. The same as `patchBack(readStyle(kind, stored), fields)`, reading only the fields
 * named, which is what an undo of a style change over 10,000 blocks reads (#199).
 */
export function storedPatch(
  kind: StyledKind,
  fields: readonly StyleField[],
  stored: (field: StyleField) => unknown,
): StylePatch {
  const patch: WritablePatch = {};
  for (const field of fields) putStored(patch, kind, field, stored(field));
  return patch;
}

/**
 * Sets `field` of `patch` to `raw` as a block of `kind` reads it, or null when it reads as unset.
 */
function putStored<Field extends StyleField>(
  patch: WritablePatch,
  kind: StyledKind,
  field: Field,
  raw: unknown,
): void {
  const declaration = raw === undefined ? undefined : declarationOf(kind.style, field);
  patch[field] = declaration === undefined ? null : readAllowed(field, raw, declaration) ?? null;
}

/**
 * Sets `field` of `patch` to its value in `style`, or null when `style` does not set it.
 */
function putBack<Field extends StyleField>(
  patch: WritablePatch,
  style: BlockStyle,
  field: Field,
): void {
  patch[field] = style[field] ?? null;
}

/**
 * A style with a patch laid over it: each field the patch sets takes its value, each it resets
 * with null goes, and the rest stay. What a style change makes of a block, worked out where it
 * is shown before the board answers (a color tried under the pointer).
 */
export function patchedStyle(style: BlockStyle, patch: StylePatch): BlockStyle {
  const next: WritableStyle = { ...style };
  for (const field of STYLE_FIELDS) {
    if (Object.hasOwn(patch, field)) layField(next, patch, field);
  }
  return Object.freeze(next);
}

/**
 * Sets `field` of `style` to the patch's value, or removes it when the patch resets it.
 */
function layField<Field extends StyleField>(
  style: WritableStyle,
  patch: StylePatch,
  field: Field,
): void {
  if (patch[field] === null) {
    delete style[field];
    return;
  }
  // Read again by the field's own reader, which also types it as the style's field.
  const value = FIELD_READERS[field](patch[field]);
  if (value !== undefined) style[field] = value;
}

/**
 * A style patch read from a plain value, as a page builds one from what a person chose: its
 * fields in shape, each value in its stored form; an empty patch for anything else.
 */
export function readPatch(value: unknown): StylePatch {
  const read = check(STYLE_PATCH, value);
  return read.ok ? read.value : {};
}
