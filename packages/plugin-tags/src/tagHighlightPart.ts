/**
 * @module
 * The tags plugin's part of one open board (ADR-0364): the person's tag highlight (#987,
 * ADR-0236). It keeps the board's tags from the snapshot and from each patch that carries them,
 * reads the board's blocks from its host, draws the blocks it keeps whole and every other one
 * faint through the host, follows each change the board hears, and tells the pill and the main
 * menu what it picks. The board makes one as it opens and closes it with the board; Escape ends
 * the highlight through `dismiss`.
 *
 * ```mermaid
 * flowchart LR
 *   HANDLER["app.view.highlight_tags"] -->|"pick"| PART["TagHighlightPart"]
 *   BOARD["loaded: snapshot, patched: patch"] --> PART
 *   PART -->|"highlight"| SCENE["The board's blocks, faint or whole"]
 *   PART -->|"set"| SHOWN["SHOWN_HIGHLIGHT: the pill, the main menu"]
 * ```
 */
import type { BoardPart, BoardPartHost, BoardSnapshot } from "@notorious/app/plugin";
import { type BoardPatchView, byTagName, type Tag } from "@notorious/protocol";
import { TagHighlight } from "./tagHighlight.ts";
import { SHOWN_HIGHLIGHT, type ShownHighlightStore } from "./tagHighlightShown.ts";

/**
 * One board's tag highlight, as the tags plugin keeps it.
 */
export class TagHighlightPart implements BoardPart {
  readonly #shown: ShownHighlightStore;
  readonly #highlight: TagHighlight;
  /**
   * The board's tags in name order, as the board's snapshot and patches carry them.
   */
  #tags: readonly Tag[] = [];

  constructor(host: BoardPartHost, shown: ShownHighlightStore = SHOWN_HIGHLIGHT) {
    this.#shown = shown;
    this.#highlight = new TagHighlight({
      tags: () => this.#tags,
      blocks: () => host.blocks(),
      show: (ids) => host.highlight?.(ids),
      changed: (picked) => this.#show(picked),
    });
  }

  /**
   * The tags picked now, empty with no highlight on.
   */
  get picked(): readonly Tag[] {
    return this.#highlight.picked;
  }

  /**
   * Highlights the blocks carrying any of the tags `ids` names; none of the board's, or an empty
   * list, ends the highlight. True when a highlight is on afterwards.
   */
  pick(ids: readonly string[]): boolean {
    return this.#highlight.pick(ids);
  }

  /**
   * The board's whole snapshot: its tags are taken and the highlight read again.
   */
  loaded(snapshot: BoardSnapshot): void {
    this.#take(snapshot.tags ?? []);
    this.#highlight.patched();
  }

  /**
   * A patch: new tags are taken and shown to the main menu, and a sticky tagged or untagged, or
   * a tag removed, changes what the highlight keeps.
   */
  patched(patch: BoardPatchView): void {
    if (patch.tags !== undefined) this.#take(patch.tags);
    if (patch.tags !== undefined || patch.blocks.length > 0) this.#highlight.patched();
  }

  /**
   * Escape: ends the highlight; true when one was on.
   */
  dismiss(): boolean {
    return this.#highlight.clear();
  }

  /**
   * The board is closing: its highlight is no longer shown.
   */
  close(): void {
    this.#shown.clear(this);
  }

  /**
   * Takes the board's tags, in name order whatever order they came in, and shows them.
   */
  #take(tags: readonly Tag[]): void {
    this.#tags = tags.toSorted(byTagName);
    this.#show(this.#highlight.picked);
  }

  /**
   * Tells the pill and the main menu the board's tags and the ones picked.
   */
  #show(picked: readonly Tag[]): void {
    this.#shown.set(this, { tags: this.#tags, picked });
  }
}

/**
 * Makes the tags plugin's part for one open board.
 */
export function tagHighlightPart(host: BoardPartHost): TagHighlightPart {
  return new TagHighlightPart(host);
}
