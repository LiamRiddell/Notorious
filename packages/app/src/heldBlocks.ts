/**
 * @module
 * Which blocks a new list of locks changes the holder of: a lock taken, let go of, or passed to
 * someone else. The board controller hands these to the kind instances, so the context toolbar
 * and an open menu dim (or wake) their controls with "Held by" the moment someone else takes a
 * selected block, not only when the selection next changes. Comparing reads each list once.
 */

/**
 * A field of a value that may be an object, read without trusting its shape.
 */
function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
}

/**
 * Who holds each block in a list of locks, by block id, skipping entries that are not locks.
 */
function holders(locks: unknown): Map<string, string> {
  const held = new Map<string, string>();
  if (!Array.isArray(locks)) return held;
  const entries: readonly unknown[] = locks;
  for (const entry of entries) {
    const block = field(entry, "block");
    if (typeof block !== "string") continue;
    const holder = field(entry, "holder");
    // The name is part of what is held, since the menu and the toolbar show it.
    const key = typeof holder === "object" && holder !== null
      ? `${String(field(holder, "session"))}\n${String(field(holder, "name"))}`
      : "";
    held.set(block, key);
  }
  return held;
}

/**
 * The blocks whose holder differs between `previous` and `next`: two lists of locks, read
 * defensively, so anything that is not a list, or an entry that is not a lock, holds nothing.
 */
export function heldChanges(previous: unknown, next: unknown): Set<string> {
  const before = holders(previous);
  const after = holders(next);
  const changed = new Set<string>();
  for (const [block, holder] of after) if (before.get(block) !== holder) changed.add(block);
  for (const block of before.keys()) if (!after.has(block)) changed.add(block);
  return changed;
}
