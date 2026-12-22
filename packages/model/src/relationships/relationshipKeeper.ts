/**
 * @module
 *
 * Keeps one open board's relationship index matching the board (#1270, ADR-0320 addendum). The
 * board actor holds one keeper per board. The index is made the first time an agent reads
 * relationships: loaded from the file saved at the last close when there is one, caught up from
 * the CRDT's diff since the version it was saved at, and built from the board whole when there is
 * none or it does not match. From then on each batch of changes the actor applies is read into it
 * from the same diff, so a read never reads the board whole.
 *
 * ```mermaid
 * flowchart TD
 *   READ["first relationship read"] --> SAVED{"saved file?"}
 *   SAVED -->|"reads, same format, schema and board"| LOAD["load"]
 *   SAVED -->|"none or refused"| BUILD["build from the board"]
 *   LOAD --> DIFF{"history holds its version?"}
 *   DIFF -->|"yes"| CATCH["read what changed since"]
 *   DIFF -->|"no"| BUILD
 *   CATCH --> COUNT{"counts match the board?"}
 *   COUNT -->|"no"| BUILD
 *   COUNT -->|"yes"| KEPT["kept index"]
 *   BUILD --> KEPT
 *   BATCH["each batch of changes"] --> APPLY["read what changed since"] --> KEPT
 * ```
 */
import type { RelationshipQuery, RelationshipSection } from "@notorious/protocol";
import { boardChangesSince, boardVersion } from "../boardChanges.ts";
import type { CrdtDocument, CrdtVersion } from "../crdt.ts";
import { BOARD_SCHEMA } from "../schema.ts";
import { decodeRelationships, encodeRelationships } from "./relationshipFile.ts";
import { RelationshipIndex, type RelationshipSource } from "./relationshipIndex.ts";
import { readRelationships } from "./relationshipRead.ts";

/**
 * A board as the keeper reads it: the index's reads and the document they come from.
 */
export interface RelationshipBoard extends RelationshipSource {
  readonly document: CrdtDocument;
}

/**
 * How the index was last made: loaded from a file and caught up, built from the board whole,
 * or not yet made.
 */
export type RelationshipOrigin = "none" | "loaded" | "built";

/**
 * The board version of a CRDT version: how many changes its history holds from every writer. It
 * only ever grows, and every replica holding the same changes counts the same.
 */
export function versionNumber(crdt: CrdtVersion): number {
  let total = 0;
  for (const count of Object.values(crdt)) total += count;
  return total;
}

/**
 * Whether two CRDT versions name the same changes.
 */
function sameVersion(left: CrdtVersion, right: CrdtVersion): boolean {
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((peer) => left[peer] === right[peer]);
}

/**
 * Whether the index counts as many stored blocks and connectors as the board holds.
 */
function countsMatch(index: RelationshipIndex, source: RelationshipSource): boolean {
  return index.storedBlocks === source.blockIds().length &&
    index.storedConnectors === source.connectorIds().length;
}

/**
 * One board's relationship index, kept matching the board.
 */
export class RelationshipKeeper {
  readonly #board: string;
  readonly #source: RelationshipBoard;
  readonly #schema: number;
  #saved: Uint8Array | null;
  #index: RelationshipIndex | null = null;
  #unsaved = false;
  #origin: RelationshipOrigin = "none";

  /**
   * A keeper of board `board`, read from `source`, with the file saved for it, if any. `schema`
   * is the board schema files must have been written for: this build's, unless a test says.
   */
  constructor(
    board: string,
    source: RelationshipBoard,
    saved: Uint8Array | null = null,
    schema: number = BOARD_SCHEMA,
  ) {
    this.#board = board;
    this.#source = source;
    this.#saved = saved;
    this.#schema = schema;
  }

  /**
   * How the index was last made.
   */
  get origin(): RelationshipOrigin {
    return this.#origin;
  }

  /**
   * Whether the index changed since it was last saved.
   */
  get unsaved(): boolean {
    return this.#unsaved;
  }

  /**
   * The index, caught up with the board's last change; made the first time it is asked for.
   */
  index(): RelationshipIndex {
    const crdt = boardVersion(this.#source.document);
    const index = this.#index;
    if (index === null) {
      const made = this.#load(crdt) ?? this.#build(crdt, null);
      this.#index = made;
      return made;
    }
    if (sameVersion(index.crdt, crdt)) return index;
    const changes = boardChangesSince(this.#source.document, index.crdt);
    if (changes === null) {
      const built = this.#build(crdt, index);
      this.#index = built;
      return built;
    }
    if (index.apply(this.#source, changes, versionNumber(crdt), crdt)) this.#unsaved = true;
    return index;
  }

  /**
   * Reads a batch of changes into an index already made, answering whether it holds anything
   * not saved yet; an index never asked for stays unmade, so a board no agent reads costs nothing.
   */
  changed(): boolean {
    if (this.#index === null) return false;
    this.index();
    return this.#unsaved;
  }

  /**
   * The answer to a relationship read.
   */
  read(query: RelationshipQuery): RelationshipSection {
    return readRelationships(this.index(), query);
  }

  /**
   * The bytes to save when the index changed since it was last saved, else null. Taking them
   * counts the index as saved; a save that fails is made again after the next change.
   */
  takeSave(): Uint8Array | null {
    if (this.#index === null || !this.#unsaved) return null;
    this.#unsaved = false;
    return encodeRelationships(this.#index.state(), this.#schema);
  }

  /**
   * The index from the saved file, caught up with the board; null when there is no file or it
   * does not read. A file that reads but does not match the board builds the index again with
   * its aliases.
   */
  #load(crdt: CrdtVersion): RelationshipIndex | null {
    const saved = this.#saved;
    this.#saved = null;
    if (saved === null) return null;
    const state = decodeRelationships(saved, this.#board, this.#schema);
    if (state === null) return null;
    const index = new RelationshipIndex(state);
    const changes = boardChangesSince(this.#source.document, state.crdt);
    if (changes === null) return this.#build(crdt, index);
    const changed = index.apply(this.#source, changes, versionNumber(crdt), crdt);
    if (!countsMatch(index, this.#source)) return this.#build(crdt, index);
    this.#unsaved = changed;
    this.#origin = "loaded";
    return index;
  }

  /**
   * The index built from the board whole, with the aliases of `previous` when it replaces one.
   */
  #build(crdt: CrdtVersion, previous: RelationshipIndex | null): RelationshipIndex {
    this.#unsaved = true;
    this.#origin = "built";
    return RelationshipIndex.build(this.#board, this.#source, versionNumber(crdt), crdt, previous);
  }
}
