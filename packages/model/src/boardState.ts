/**
 * @module
 *
 * The board's fields and its constructor, with no behavior of its own.
 */
import { LoroMap } from "loro-crdt";
import { CrdtDocument, loroOf } from "./crdt.ts";
import { type BlockStamp, type Layer, type PinPlace, type Tag } from "@notorious/protocol";
import type { Block } from "./blocks/block.ts";
import { CommentStore } from "./boardComments.ts";
import { BlockPlaces } from "./blockPlaces.ts";
import { BoardLinks } from "./boardLinks.ts";
import { BlockHandles } from "./blockHandles.ts";
import { BlockFolds } from "./blockFolds.ts";
import { DocumentWatch } from "./documentWatch.ts";
import { configureTextStyles } from "./richText.ts";
import { BoardBoxes } from "./blockBoxes.ts";
import { BoardError, type ReadAheadPass } from "./boardTypes.ts";

/**
 * The board's fields and its constructor, with no behavior of its own.
 */
export abstract class BoardState {
  abstract block(id: string): Block | undefined;
  protected abstract connectorPoint(id: string, along: number): PinPlace | undefined;
  abstract hasConnector(id: string): boolean;

  readonly document: CrdtDocument;

  /**
   * The document's root maps, looked up once: every edit and read goes through them, and finding
   * a root map again costs a call into the CRDT each time.
   */
  protected readonly internalBlocks: LoroMap;

  protected readonly boxes: BoardBoxes;

  protected readonly internalConnectors: LoroMap;

  /**
   * Each block's map and kind, read once per command while `indexed` runs (ADR-0127).
   */
  protected readonly handles: BlockHandles;

  /**
   * Which cards are folded: the fold records the document holds and the folds a command has not
   * written yet (#1519, ADR-0344).
   */
  protected readonly folds: BlockFolds;

  /**
   * The document as the board last left it, when it ran a command (`indexed`) or wrote folds
   * itself, with the handles and the fold records it keeps true to it. A document holding more or
   * fewer operations when the next command starts was changed by something else (an import, a
   * revert): the blocks the change names are read again, or everything when it cannot say
   * (ADR-0348).
   */
  protected readonly watch: DocumentWatch;

  /**
   * How far the board has read its blocks ahead of the command that will need them (`readAhead`):
   * the pass in hand, `finished` once every block is held, and null before the first pass and
   * after the handles were dropped.
   */
  protected internalReadAhead: ReadAheadPass | "finished" | null = null;

  /**
   * The writer and the time the next folds are stamped with, which the collaboration server names
   * for the command it applies (`noteFoldWriter`); null for none.
   */
  protected foldStamp: BlockStamp | null = null;

  /**
   * Where each block sits, indexed for questions about a place; made on first use.
   */
  protected places: BlockPlaces | null = null;

  /**
   * Which blocks each frame holds and which connectors touch each block, kept only while a
   * command is applied (`indexed`) and read on first use; null otherwise.
   */
  protected links: BoardLinks | null = null;

  /**
   * How many `indexed` runs are under way: links are kept while it is above 0.
   */
  protected indexing = 0;

  /**
   * The board's tags as last read, with the document's version then (ADR-0123); dropped by every
   * tag edit, since an edit not yet committed leaves the version as it was.
   */
  protected tagCache: { readonly version: string; readonly tags: readonly Tag[] } | null = null;

  /**
   * The board's layers as last read, with the document's version then (ADR-0134); dropped by every
   * layer edit, as the tags are.
   */
  protected layerCache: { readonly version: string; readonly layers: readonly Layer[] } | null =
    null;

  /**
   * The board's comment threads (#208, ADR-0192).
   */
  protected readonly internalComments: CommentStore;

  protected constructor(document: CrdtDocument) {
    this.document = document;
    this.internalComments = new CommentStore(document, {
      block: (id) => this.block(id),
      hasConnector: (id) => this.hasConnector(id),
      connectorPoint: (id, along) => this.connectorPoint(id, along),
    }, (problem, message) => new BoardError(problem, message));
    const loro = loroOf(document);
    this.internalBlocks = loro.getMap("blocks");
    this.boxes = new BoardBoxes(loro);
    this.internalConnectors = loro.getMap("connectors");
    this.handles = new BlockHandles(this.internalBlocks);
    this.folds = new BlockFolds(loro);
    this.watch = new DocumentWatch(loro);
    // Every board's document knows how each mark grows before anything marks its text (ADR-0121).
    configureTextStyles(document);
  }
}
