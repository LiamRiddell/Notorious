/**
 * @module
 * The comment pins a picture of the board paints when asked (#208): each open thread's, where the
 * board shows it, with its writer's initials. The board's threads are the core's whether the
 * comments plugin is on or off (plugins.md, "The comments plugin's seam"), so the board keeps
 * their anchors here from its snapshot and each patch, and an image export paints them without
 * the plugin. A resolved thread, or one whose pin has nowhere to go, paints none; the painter
 * keeps those inside the picture.
 *
 * ```mermaid
 * flowchart LR
 *   SNAPSHOT["Snapshot: comments"] --> KEPT["PictureThreads"]
 *   PATCH["Patch: comments, commentsRemoved"] --> KEPT
 *   KEPT -->|"pins(lookup)"| PICTURE["PaintedPin: x, y, initials"]
 * ```
 */
import type { PaintedPin } from "@notorious/canvas";
import { type CommentThread, type PinLookup, pinPosition } from "@notorious/protocol";

/**
 * A writer's initials for an avatar: the first letters of up to two words, upper case, or "?" for
 * a name with no letter. Read by code points so an emoji or a letter outside the Basic Latin
 * block is one character.
 */
export function initialsOf(name: string): string {
  const words = name.split(/\s+/u).filter((word) => word.length > 0).slice(0, 2);
  const letters = words.map((word) => [...word][0]?.toLocaleUpperCase() ?? "");
  const joined = letters.join("");
  return joined.length === 0 ? "?" : joined;
}

/**
 * The board's threads as a picture reads them, by id.
 */
export class PictureThreads {
  #threads = new Map<string, CommentThread>();

  /**
   * Takes the board's whole set of threads, at the start and after a reload.
   */
  load(threads: readonly CommentThread[]): void {
    this.#threads = new Map(threads.map((thread) => [thread.id, thread]));
  }

  /**
   * Takes the threads a change touched and the ids it removed.
   */
  patch(
    changed: readonly CommentThread[] | undefined,
    removed: readonly string[] | undefined,
  ): void {
    for (const id of removed ?? []) this.#threads.delete(id);
    for (const thread of changed ?? []) this.#threads.set(thread.id, thread);
  }

  /**
   * The pins a picture paints: each open thread's, where `lookup` puts it, in the order the board
   * lists the threads (by the time of the first message, then by id), so the later is on top.
   */
  pins(lookup: PinLookup): PaintedPin[] {
    return [...this.#threads.values()].sort(byFirstMessage).flatMap((thread) => {
      if (thread.resolved !== undefined) return [];
      const at = pinPosition(thread.anchor, lookup);
      return at === undefined
        ? []
        : [{ x: at.x, y: at.y, text: initialsOf(thread.createdBy.name) }];
    });
  }
}

/**
 * Threads in the order the board lists them: by the time of the first message, then by id.
 */
function byFirstMessage(first: CommentThread, second: CommentThread): number {
  const before = first.messages[0]?.createdAt ?? 0;
  const after = second.messages[0]?.createdAt ?? 0;
  if (before !== after) return before - after;
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}
