/**
 * @module
 * Which tools the rail shows, and in what order (#207, ADR-0256). The layout is the person's own:
 * a list of pinned slot ids, kept by the core in the app data folder (ADR-0289), never in a vault,
 * and versioned. Select and Hand (the `select` slot) is always pinned and always first. Every
 * operation here is pure and answers the new layout or a refusal that names why, so the commands
 * `app.tool.pin`, `app.tool.unpin` and `app.tool.reorder` refuse a duplicate, an unknown id and a
 * list over MAX_PINNED the same way for people and agents. What is read back is checked: a
 * layout that is corrupt or of another version reads as the default rail, and the unreadable text
 * is kept under another key for diagnosis, so nothing the person chose is lost without a trace.
 *
 * ```mermaid
 * flowchart LR
 *   STORED["stored text"] --> READ["readLayout: version 1, a list of ids"]
 *   READ -->|"corrupt or other version"| DEFAULT["the default rail; the text kept aside"]
 *   READ --> RESOLVE["resolveLayout: unknown and repeated ids dropped, Select first"]
 *   RESOLVE --> RAIL["the rail's slots"]
 *   COMMAND["pin, unpin, reorder, move"] --> OPS["pure operations: layout or refusal"]
 *   OPS --> KEEP["writeLayout"]
 * ```
 */
import { check, list, number, object, text } from "@notorious/validation";
import { ignoreExpected } from "@notorious/validation/errors";
import type { DeviceStorage } from "./deviceStorage.ts";

/**
 * The slot that cannot be unpinned or moved: Select and Hand.
 */
export const FIXED_SLOT = "select";

/**
 * The most tools a layout may pin.
 */
export const MAX_PINNED = 50;

/**
 * The version of the stored layout.
 */
export const RAIL_LAYOUT_VERSION = 1;

/**
 * The storage key the layout is kept under.
 */
export const RAIL_LAYOUT_KEY = "rail.layout";

/**
 * The storage key an unreadable layout is kept aside under, for diagnosis.
 */
export const RAIL_LAYOUT_REJECTED_KEY = "rail.rejected";

/**
 * What is stored: the version and the pinned ids.
 */
const STORED = object({
  version: number({ min: 1, max: 1_000_000, whole: true }),
  pinned: list(text({ max: 64 }), { max: 10_000 }),
});

/**
 * A refusal: why an operation changed nothing.
 */
export type LayoutRefusal =
  | "unknown"
  | "duplicate"
  | "too_many"
  | "fixed"
  | "not_pinned"
  | "already_pinned"
  | "mismatch";

/**
 * The words for each refusal.
 */
export const LAYOUT_REFUSALS: Readonly<Record<LayoutRefusal, string>> = Object.freeze({
  unknown: "There is no such tool",
  duplicate: "A tool is named twice",
  too_many: `The rail pins at most ${MAX_PINNED} tools`,
  fixed: "Select and Hand cannot be unpinned or moved",
  not_pinned: "That tool is not pinned",
  already_pinned: "That tool is already pinned",
  mismatch: "The list must hold exactly the pinned tools, each once",
});

/**
 * The answer of an operation: the new layout, or why nothing changed.
 */
export type LayoutResult =
  | { readonly ok: true; readonly layout: readonly string[] }
  | { readonly ok: false; readonly refusal: LayoutRefusal };

const done = (layout: readonly string[]): LayoutResult => ({ ok: true, layout });
const refused = (refusal: LayoutRefusal): LayoutResult => ({ ok: false, refusal });

/**
 * The tools a fresh rail pins, in the reference whiteboard's order: Select, Sticky note, Text,
 * Shapes and lines, the freehand pen, Frame and Comment, then the + (parity/rail/common.md). Every
 * other tool (Note, Table, Mermaid, More blocks and the rest) is reached from the More tools panel
 * and can be pinned there. A layout a person already has is theirs and is never changed to this.
 */
export const DEFAULT_PINNED: readonly string[] = Object.freeze([
  FIXED_SLOT,
  "sticky",
  "textBlock",
  "shape",
  "stroke",
  "frame",
  "comment",
]);

/**
 * The default rail: the reference whiteboard's seven tools, in order, those among `slotIds`.
 */
export function defaultLayout(slotIds: readonly string[]): string[] {
  return resolveLayout(DEFAULT_PINNED, slotIds);
}

/**
 * A layout made safe to draw: ids no slot has and ids repeated are dropped, at most MAX_PINNED
 * are kept, and Select and Hand is first whatever was stored. Anything that is not a list reads
 * as the default rail.
 */
export function resolveLayout(stored: unknown, slotIds: readonly string[]): string[] {
  if (!Array.isArray(stored)) return defaultLayout(slotIds);
  const known = new Set(slotIds);
  const seen = new Set<string>();
  const layout: string[] = [];
  for (const id of [FIXED_SLOT, ...stored]) {
    if (typeof id !== "string" || !known.has(id) || seen.has(id)) continue;
    if (layout.length >= MAX_PINNED) break;
    seen.add(id);
    layout.push(id);
  }
  return layout;
}

/**
 * Pins a tool at the end of the rail.
 */
export function pinTool(
  layout: readonly string[],
  id: unknown,
  slotIds: readonly string[],
): LayoutResult {
  if (typeof id !== "string" || !slotIds.includes(id)) return refused("unknown");
  if (layout.includes(id)) return refused("already_pinned");
  if (layout.length >= MAX_PINNED) return refused("too_many");
  return done([...layout, id]);
}

/**
 * Takes a tool off the rail. Select and Hand cannot be.
 */
export function unpinTool(layout: readonly string[], id: unknown): LayoutResult {
  if (id === FIXED_SLOT) return refused("fixed");
  if (typeof id !== "string" || !layout.includes(id)) return refused("not_pinned");
  return done(layout.filter((each) => each !== id));
}

/**
 * Puts the pinned tools in a new order. `ids` must hold every pinned tool once, Select and Hand
 * first when it is named at all; a list over MAX_PINNED, an id no slot has and a repeated id are
 * each refused by name.
 */
export function reorderTools(
  layout: readonly string[],
  ids: unknown,
  slotIds: readonly string[],
): LayoutResult {
  if (!Array.isArray(ids)) return refused("mismatch");
  if (ids.length > MAX_PINNED) return refused("too_many");
  const known = new Set(slotIds);
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== "string" || !known.has(id)) return refused("unknown");
    if (seen.has(id)) return refused("duplicate");
    seen.add(id);
  }
  if (ids.includes(FIXED_SLOT) && ids[0] !== FIXED_SLOT) return refused("fixed");
  const order = ids.includes(FIXED_SLOT) ? ids : [FIXED_SLOT, ...ids];
  const pinned = new Set(layout);
  if (order.length !== pinned.size || !order.every((id) => pinned.has(id))) {
    return refused("mismatch");
  }
  return done(order);
}

/**
 * Moves a pinned tool one place up (-1) or down (1), never above Select and Hand. Answers the
 * layout unchanged at either end.
 */
export function moveTool(layout: readonly string[], id: unknown, step: 1 | -1): LayoutResult {
  if (id === FIXED_SLOT) return refused("fixed");
  const at = typeof id === "string" ? layout.indexOf(id) : -1;
  if (at < 0) return refused("not_pinned");
  const to = at + step;
  if (to < 1 || to >= layout.length) return done(layout);
  const next = [...layout];
  const moved = next[at];
  const other = next[to];
  if (moved === undefined || other === undefined) return done(layout);
  next[at] = other;
  next[to] = moved;
  return done(next);
}

/**
 * The layout with `id` taken out and put so that it stands at place `index` of the tools
 * remaining (a drop on the rail: the gap's place counted among all the tools, `id` included).
 * The place is held between just after Select and Hand and the end.
 */
export function movedTo(layout: readonly string[], id: unknown, index: number): LayoutResult {
  if (id === FIXED_SLOT) return refused("fixed");
  const at = typeof id === "string" ? layout.indexOf(id) : -1;
  if (typeof id !== "string" || at < 0) return refused("not_pinned");
  const rest = layout.filter((each) => each !== id);
  const gap = Number.isFinite(index) ? Math.trunc(index) : layout.length;
  const place = Math.min(rest.length, Math.max(1, gap > at ? gap - 1 : gap));
  return done([...rest.slice(0, place), id, ...rest.slice(place)]);
}

/**
 * The layout kept in `storage`, resolved against the slots there are, and whether what was kept
 * had to be set aside (corrupt, or of a version this build does not read). Set-aside text is
 * written under RAIL_LAYOUT_REJECTED_KEY and the default rail is used; nothing kept reads as the
 * default rail without anything set aside.
 */
export function readLayout(
  storage: DeviceStorage | null,
  slotIds: readonly string[],
): { readonly layout: string[]; readonly rejected: boolean } {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(RAIL_LAYOUT_KEY) ?? null;
  } catch (error) {
    // Storage that refuses to be read throws a DOMException: the default rail.
    ignoreExpected(error, DOMException);
    raw = null;
  }
  if (raw === null) return { layout: defaultLayout(slotIds), rejected: false };
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    // JSON.parse refuses text that is not JSON with a SyntaxError: read as no layout below.
    ignoreExpected(error, SyntaxError);
    parsed = null;
  }
  const read = check(STORED, parsed);
  if (read.ok && read.value.version === RAIL_LAYOUT_VERSION) {
    return { layout: resolveLayout(read.value.pinned, slotIds), rejected: false };
  }
  try {
    storage?.setItem(RAIL_LAYOUT_REJECTED_KEY, raw.slice(0, 100_000));
  } catch (error) {
    // A full disk or a refusing page: the default rail is used and nothing more is kept.
    ignoreExpected(error, DOMException);
  }
  return { layout: defaultLayout(slotIds), rejected: true };
}

/**
 * Keeps the layout; a full or refusing storage keeps it for this session only. Answers whether it
 * was kept.
 */
export function writeLayout(storage: DeviceStorage | null, layout: readonly string[]): boolean {
  try {
    storage?.setItem(
      RAIL_LAYOUT_KEY,
      JSON.stringify({ version: RAIL_LAYOUT_VERSION, pinned: layout }),
    );
    return storage !== null;
  } catch (error) {
    // A full disk or a refusing page: the layout is not kept.
    ignoreExpected(error, DOMException);
    return false;
  }
}

/**
 * The slots the rail draws: the pinned ones that still exist, in the person's order. A slot that
 * went away (a plug-in block type removed) leaves no gap.
 */
export function pinnedSlots<Slot extends { readonly id: string }>(
  slots: readonly Slot[],
  layout: readonly string[],
): Slot[] {
  const byId = new Map(slots.map((slot) => [slot.id, slot]));
  const drawn = resolveLayout(layout, slots.map((slot) => slot.id));
  return drawn.flatMap((id) => {
    const slot = byId.get(id);
    return slot === undefined ? [] : [slot];
  });
}
