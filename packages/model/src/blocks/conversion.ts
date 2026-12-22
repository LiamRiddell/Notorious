/**
 * @module
 * Changing a sticky, a text block or a note into another of the three (#173, ADR-0225): which
 * kinds convert, what a block must be like before its kind can change, and which style fields
 * travel with it. The kinds share a block's id, place, frame and connectors; they differ in what
 * their text takes (a note is plain, a sticky takes five marks and no lists, a text block takes
 * every mark and lists) and in the style fields each declares. A field the new kind does not take
 * leaves the block, but is kept in a hidden field of the block under the kind it left, so
 * converting back restores it (a sticky's color across a trip through a text block).
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["Block and target kind"] --> READY{"Text, marks, tags,<br/>turn, fold fit?"}
 *   READY -->|"no"| REFUSE["Reason, by name"]
 *   READY -->|"yes"| SPLIT["Style split: taken by the target, or left"]
 *   SPLIT --> KEPT["Left fields kept under the old kind"]
 *   SPLIT --> BACK["Fields kept under the target restored"]
 * ```
 */
import { BLOCK_KINDS, type BlockKind, STYLE_FIELDS, type StyleField } from "@notorious/protocol";
import type { Block } from "./block.ts";
import { checkStyle } from "./style.ts";
import { blockDefinition } from "./registry.ts";
import { checkLines, checkMarks } from "./textMarks.ts";

/**
 * The kinds that convert into one another: a sticky, a text block and a note.
 */
export const CONVERTIBLE_KINDS = Object.freeze(["sticky", "textBlock", "note"] as const);

/**
 * One kind that converts.
 */
export type ConvertibleKind = (typeof CONVERTIBLE_KINDS)[number];

/**
 * Whether `kind` is one of the three that convert, looked up in the list so a prototype word
 * never is.
 */
export function isConvertibleKind(kind: unknown): kind is ConvertibleKind {
  return CONVERTIBLE_KINDS.some((each) => each === kind);
}

/**
 * The most style fields the hidden field holds for one kind: every field there is.
 */
const MAX_KEPT_FIELDS = STYLE_FIELDS.length;

/**
 * The most characters the hidden field's text is read at, so a hostile one is not parsed.
 */
const MAX_KEPT_TEXT = 4_000;

/**
 * A style value as stored: a name, a number or a flag.
 */
export type StoredStyleValue = string | number | boolean;

/**
 * The style fields a block keeps while it is another kind, by the kind it left.
 */
type Kept = Map<ConvertibleKind, Map<StyleField, StoredStyleValue>>;

/**
 * Why a block cannot be converted to `to` as it is, or null when it can: the plan moves a title
 * into the text, takes off marks, lists and tags the new kind refuses, straightens a turned block
 * and unfolds a collapsed one first, so what remains is a refusal naming the field.
 */
export function conversionProblem(block: Block, to: BlockKind): string | null {
  if (!isConvertibleKind(block.kind) || !isConvertibleKind(to)) {
    return kindProblem(block.kind, to);
  }
  // The sticky's definition is the stickies plugin's (ADR-0384): a process with none refuses.
  const target = blockDefinition(to);
  if (target === undefined) return kindProblem(block.kind, to);
  if (target.fields.title === "none" && block.title !== "") {
    return `title: ${target.noun.indefinite} has no title`;
  }
  const limit = target.fields.maxText;
  if (limit !== undefined && block.text.length > limit) {
    return `text: ${target.noun.indefinite} holds at most ${limit} characters`;
  }
  if (block.rotation !== undefined && block.rotation !== 0 && !target.rotatable) {
    return `rotation: ${target.noun.indefinite} does not turn`;
  }
  if (target.fields.tags !== true && (block.tags?.length ?? 0) > 0) {
    return `tags: ${target.noun.indefinite} takes no tags`;
  }
  if (block.collapsed && !target.fields.collapsible) {
    return `collapsed: ${target.noun.indefinite} does not fold`;
  }
  return formatProblem(block, to);
}

/**
 * The refusal for converting a block of kind `from` to kind `to` when one of them is not a sticky,
 * a text block or a note, naming the kind that does not convert.
 */
export function kindProblem(from: BlockKind, to: BlockKind): string {
  const refused = isConvertibleKind(from) ? to : from;
  const noun = blockDefinition(refused)?.noun.indefinite ?? "this block";
  return `${noun} cannot be converted; only a sticky, a text block and a note convert`;
}

/**
 * Why the block's marks and list lines do not fit the kind `to`, or null when they do.
 */
function formatProblem(block: Block, to: ConvertibleKind): string | null {
  const rule = blockDefinition(to)?.fields.richText;
  const marks = checkMarks(block.marks ?? [], block.text, rule);
  if (!marks.ok) return `marks: ${marks.message}`;
  const lines = checkLines(block.lines ?? [], block.text, rule, true);
  return lines.ok ? null : `lines: ${lines.message}`;
}

/**
 * Whether a stored value is one a style field is stored as.
 */
function isStoredValue(value: unknown): value is StoredStyleValue {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

/**
 * Whether kind `to` takes `value` for `field` from kind `from`: a value it accepts, and for a color,
 * one drawn from the same palette, so a field that means another thing on the new kind (a sticky's
 * paper becoming a text block's background, #1794) is set aside rather than carried.
 */
function takes(
  from: ConvertibleKind,
  to: ConvertibleKind,
  field: StyleField,
  value: StoredStyleValue,
): boolean {
  const definition = blockDefinition(to);
  if (definition === undefined || checkStyle(definition, { [field]: value }) !== null) return false;
  const was = blockDefinition(from)?.style[field];
  const now = definition.style[field];
  if (was?.type !== "color" || now?.type !== "color") return true;
  return was.palette === now.palette;
}

/**
 * The hidden field's text read as what it keeps, by kind. Anything that is not the shape written
 * here (a malformed or hostile value from another replica) reads as nothing kept, and a field or
 * a kind this build does not list is left out.
 */
export function readKept(raw: unknown): Kept {
  const kept: Kept = new Map();
  if (typeof raw !== "string" || raw.length > MAX_KEPT_TEXT) return kept;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    // Text that is not JSON keeps nothing; anything else is a fault and goes on.
    if (!(error instanceof SyntaxError)) throw error;
    return kept;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return kept;
  for (const kind of CONVERTIBLE_KINDS) {
    if (!Object.hasOwn(parsed, kind)) continue;
    const fields = keptFields(kind, Reflect.get(parsed, kind));
    if (fields.size > 0) kept.set(kind, fields);
  }
  return kept;
}

/**
 * The fields kept for `kind` out of a parsed value, each one a style field of that kind with a
 * value its kind allows.
 */
function keptFields(kind: ConvertibleKind, value: unknown): Map<StyleField, StoredStyleValue> {
  const fields = new Map<StyleField, StoredStyleValue>();
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fields;
  for (const field of STYLE_FIELDS) {
    if (fields.size >= MAX_KEPT_FIELDS) break;
    if (!Object.hasOwn(value, field)) continue;
    const stored: unknown = Reflect.get(value, field);
    if (isStoredValue(stored) && takes(kind, kind, field, stored)) fields.set(field, stored);
  }
  return fields;
}

/**
 * What converting changes of a block's style fields.
 */
export interface StyleCarry {
  /**
   * The fields to write: those restored from what the block kept while it was the target kind.
   */
  readonly restore: ReadonlyMap<StyleField, StoredStyleValue>;
  /**
   * The fields the target kind does not take, which leave the block.
   */
  readonly drop: readonly StyleField[];
  /**
   * The hidden field's new text, or null when nothing is kept and the field goes.
   */
  readonly kept: string | null;
}

/**
 * How a block's style changes in going from kind `from` to kind `to`: each stored field the
 * target takes stays as it is, each it does not take leaves and is kept under `from`, and each
 * field kept under `to` that the block no longer sets is restored. `stored` is the block's style
 * fields as stored and `keptText` its hidden field, as stored.
 */
export function carryStyle(
  stored: ReadonlyMap<StyleField, StoredStyleValue>,
  from: ConvertibleKind,
  to: ConvertibleKind,
  keptText: unknown,
): StyleCarry {
  const kept = readKept(keptText);
  const left = new Map<StyleField, StoredStyleValue>();
  for (const [field, value] of stored) {
    if (!takes(from, to, field, value)) left.set(field, value);
  }
  const restore = new Map<StyleField, StoredStyleValue>();
  for (const [field, value] of kept.get(to) ?? []) {
    if (!stored.has(field) || left.has(field)) restore.set(field, value);
  }
  // What was kept under the target has come back; what leaves now is kept under the old kind.
  kept.delete(to);
  if (left.size > 0) kept.set(from, left);
  else kept.delete(from);
  return { restore, drop: [...left.keys()], kept: keptAsText(kept) };
}

/**
 * The hidden field's text for what is kept, or null for nothing.
 */
function keptAsText(kept: Kept): string | null {
  if (kept.size === 0) return null;
  const out: Record<string, Record<string, StoredStyleValue>> = {};
  for (const kind of BLOCK_KINDS) {
    const fields = isConvertibleKind(kind) ? kept.get(kind) : undefined;
    if (fields !== undefined) out[kind] = Object.fromEntries(fields);
  }
  return JSON.stringify(out);
}
