/**
 * @module
 * A block as the board stores and reads it, the same for every kind. The kind's own facts (its
 * sizes, its fields, its exports) are in its definition (definition.ts); this file holds only
 * the shape every block shares, so the definitions can name it without reaching the CRDT.
 */
import type {
  BlockAuthor,
  BlockKind,
  BlockStamp,
  BlockStyle,
  FramePreset,
  ImageAsset,
  LineFormat,
  LockOwner,
  Reaction,
  TableData,
  TextMark,
} from "@notorious/protocol";
import type { ContentPointer } from "@notorious/protocol/contentPointer";

/**
 * A new block.
 */
export interface BlockInput {
  readonly id: string;
  readonly kind: BlockKind;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title?: string;
  readonly text?: string;
  /**
   * The frame that contains it.
   */
  readonly parent?: string;
  readonly collapsed?: boolean;
  /**
   * The style fields it sets; the rest read as its kind's defaults.
   */
  readonly style?: BlockStyle;
  /**
   * Its stacking key (#187); without one it goes above the top of its band.
   */
  readonly z?: string;
  /**
   * The board a board link points at, by its document id (ADR-0072); only a kind whose
   * definition takes a target has one.
   */
  readonly target?: string;
  /**
   * A frame's preset, whether its content is hidden and whether it clips its content
   * (ADR-0090); only a kind whose definition takes them has them.
   */
  readonly preset?: FramePreset;
  readonly contentHidden?: boolean;
  readonly clip?: boolean;
  /**
   * How far it is turned, in degrees clockwise about its center (ADR-0104); only a kind whose
   * definition turns takes one, and it is stored in (-180, 180].
   */
  readonly rotation?: number;
  /**
   * Whether it is mirrored left to right (`flipX`) and top to bottom (`flipY`) about its center
   * (#163, ADR-0218); only a kind whose definition flips takes them, and each is stored only when
   * true.
   */
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  /**
   * What it links to (#226, ADR-0119): a web page, an email address or a block link; none when
   * left out.
   */
  readonly href?: string;
  /**
   * A stroke's points (ADR-0106): x, y and pressure for each, x and y in board units from its top
   * left corner; only a kind drawn from points has them, and it needs them.
   */
  readonly points?: number[];
  /**
   * An image's picture (ADR-0117): the vault blob holding the original file and its size in pixels;
   * only a kind that shows a picture has one, and it needs one.
   */
  readonly image?: ImageAsset;
  /**
   * A heavy block's pointer at its content document (ADR-0404 §2); only a kind that takes content
   * has one, and the collaboration server checks who may write it.
   */
  readonly content?: ContentPointer;
  /**
   * The marks over its text and the list format of its lines (ADR-0121); only a kind whose
   * definition takes rich text has them.
   */
  readonly marks?: readonly TextMark[];
  readonly lines?: readonly LineFormat[];
  /**
   * The board's tags it carries, by id (ADR-0123): only a kind that takes tags, at most eight.
   */
  readonly tags?: readonly string[];
  /**
   * The id of the layer it goes on (ADR-0134); left out for Default.
   */
  readonly layer?: string;
  /**
   * Whether the blocks only a flow from it reaches are folded away (#550, ADR-0139); shown when
   * left out.
   */
  readonly folded?: boolean;
  /**
   * A frame's place in the board's order of frames (#139, ADR-0205), a stacking key; only a kind
   * that frames takes one, and a frame without one comes after every keyed frame.
   */
  readonly frameOrder?: string;
  /**
   * A table's columns, rows and view (#1250, ADR-0331); only a table takes them, and a table
   * without them starts empty.
   */
  readonly table?: TableData;
}

/**
 * A block as read from the board.
 *
 * `foreign` is true for a block of a kind this build does not know, a later version's (#1570): the
 * page draws it as a read-only placeholder at its stored place and size, and its kind, title, text
 * and style here are a plain card's, read from nothing it stores. Left out for every other block,
 * and `Board.blocks()` never reads one.
 */
export interface Block {
  readonly id: string;
  readonly kind: BlockKind;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title: string;
  readonly text: string;
  readonly parent: string | null;
  readonly collapsed: boolean;
  /**
   * The style fields it sets, frozen; a field left out reads as its kind's default.
   */
  readonly style: BlockStyle;
  /**
   * Its stacking key within its band (#187, ADR-0070), or `""` when it has none or a malformed
   * one, which stacks below every keyed block.
   */
  readonly z: string;
  /**
   * Whether it is locked in place (#132, ADR-0071): saved with the board, it refuses every change
   * but a connector drawn to it until someone unlocks it. False for a board from before schema 5.
   */
  readonly locked: boolean;
  /**
   * Who locked it, or null when it is not locked (or the board does not say who).
   */
  readonly lockedBy: LockOwner | null;
  /**
   * The board a board link points at, by its document id (ADR-0072). Left out for every other
   * kind, and for a link whose stored target is not a document id, which reads as `missing`.
   */
  readonly target?: string;
  /**
   * A frame's preset (ADR-0090): `custom` for one that holds none, or one this build does not
   * list. Left out for every kind whose definition takes no preset.
   */
  readonly preset?: FramePreset;
  /**
   * Whether a frame hides its content on screen (ADR-0090). It hides nothing from agents, search
   * or export: hiding is a presentation aid, not access control. Left out for every other kind.
   */
  readonly contentHidden?: boolean;
  /**
   * Whether a frame clips its content at its edges (ADR-0090). Left out for every other kind.
   */
  readonly clip?: boolean;
  /**
   * How far it is turned, in degrees clockwise about its center, in (-180, 180] (ADR-0104). Left
   * out when it is not turned, and for every kind that does not turn.
   */
  readonly rotation?: number;
  /**
   * True while it is mirrored left to right (`flipX`) or top to bottom (`flipY`) about its center
   * (#163, ADR-0218); its box stays as stored and only its drawing mirrors. Left out, never false,
   * when it is not flipped that way, and for every kind that does not flip.
   */
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  /**
   * What it links to (#226, ADR-0119), in the form `readHref` keeps; left out when it links
   * nowhere.
   */
  readonly href?: string;
  /**
   * A stroke's points (ADR-0106): x, y and pressure for each. Left out for every kind not drawn from
   * points, and for a stroke whose stored points are malformed, which draws nothing.
   */
  readonly points?: number[];
  /**
   * An image's picture (ADR-0117). Left out for every other kind, and for an image whose stored
   * picture is malformed, which shows as missing.
   */
  readonly image?: ImageAsset;
  /**
   * A heavy block's pointer at its content document (ADR-0404 §2). Left out for none, for every
   * kind that takes no content, and for a stored value that is not one, which is never rewritten.
   */
  readonly content?: ContentPointer;
  /**
   * The marks over its text, in order of where they start, and the list format of its lines
   * (ADR-0121). Each is left out when it has none, and for every kind that takes no rich text.
   */
  readonly marks?: readonly TextMark[];
  readonly lines?: readonly LineFormat[];
  /**
   * The board's tags it carries, by id and in the board's order (ADR-0123); left out when it
   * carries none, and for a kind that takes no tags.
   */
  readonly tags?: readonly string[];
  /**
   * The id of the layer it names, as stored (ADR-0134), whether or not the board still has that
   * layer; left out for none and for Default. `Board.layerOf` says which layer it is on.
   */
  readonly layer?: string;
  /**
   * True when the blocks only a flow from it reaches are folded away (#550, ADR-0139); left out
   * when they are shown. `foldedAway` says which blocks that hides.
   */
  readonly folded?: true;
  /**
   * A frame's place in the board's order of frames (#139, ADR-0205), a stacking key; left out for
   * a frame with no place of its own, which comes after every keyed frame in reading order, and
   * for every kind that does not frame.
   */
  readonly frameOrder?: string;
  /**
   * Who last changed a sticky's text (#206, ADR-0185): the writer the server stamped, a person or
   * an agent by name. Left out for every kind that records none, for a sticky written before
   * authors and for a stored author that is malformed, which all read as Unknown.
   */
  readonly author?: BlockAuthor;
  /**
   * Who made the block and when (#227, ADR-0226): the writer and the server's clock at the change
   * that added it. Left out for a block written before stamps and for a stored stamp that is
   * malformed.
   */
  readonly created?: BlockStamp;
  /**
   * Who last changed the block and when (#227, ADR-0226), under the same rules as `created`.
   */
  readonly edited?: BlockStamp;
  /**
   * How many dots the block received in the last dot vote that ended (#1010, ADR-0243), from 1 up
   * to MAX_VOTES; left out for a block that received none and for a stored count that is not a
   * whole number in range. Written only by the collaboration server when a vote starts or ends,
   * never by an edit.
   */
  readonly votes?: number;
  /**
   * The emoji people reacted with and who chose each (#232, ADR-0184), in string order; left
   * out when nobody reacted. Reactions are never copied with a block.
   */
  readonly reactions?: readonly Reaction[];
  /**
   * A table's columns and rows in order, with its view (#1250, ADR-0331), read leniently from
   * the parts the board stores. Left out for every other kind; a table holding none reads as an
   * empty one.
   */
  readonly table?: TableData;
  readonly foreign?: true;
}
