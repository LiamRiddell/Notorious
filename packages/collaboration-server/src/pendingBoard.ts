/**
 * @module
 *
 * The board as a batch of operations sees it: the changes made so far, before any is kept.
 */
import {
  blockDefinition,
  type BlockLock,
  type Board,
  checkConnectorStyle,
  checkConnectorStylePatch,
  checkStyle,
  foreignKindOf,
  holdsBlocks,
  isConvertibleKind,
  isGroupKind,
  type LockLookup,
  lockRefusal,
  type LockWriter,
  markRefusal,
  textLimitOf,
} from "@notorious/model";
import { PendingLayers } from "./pendingLayers.ts";
import { kindGateRefusal } from "./kindGate.ts";
import { ANY_TYPE } from "./pointerGate.ts";
import { editFileNames, PICTURE_TYPES, PointerChecks, tableFileNames } from "./pointerChecks.ts";
import {
  type BoardOperation,
  type CommentOperation,
  isCommentOperation,
} from "@notorious/protocol";
import {
  addedBlocks,
  type EditOf,
  MAX_DEPTH,
  namedBlock,
  OperationError,
  UNLOCKED,
} from "./operationBlocks.ts";
import { lineChecked } from "./applyOperations.ts";

/**
 * A board as a command's checks see it: the board itself, overlaid with what the earlier
 * edits in the command changed, so each edit is checked as if those before it were applied.
 */
export class PendingBoard {
  /**
   * The kind of each block an earlier edit added or removed; null when it was removed.
   */
  private readonly kinds = new Map<string, string | null>();
  /**
   * The frame an earlier edit put each block in; null when it sits on the board.
   */
  private readonly parents = new Map<string, string | null>();
  /**
   * The blocks an earlier edit put in each frame, the other way round from `parents`, so a
   * removal finds them without reading every edit before it.
   */
  private readonly held = new Map<string, Set<string>>();
  /**
   * The text length an earlier edit left each block with.
   */
  private readonly lengths = new Map<string, number>();
  /**
   * Whether each connector an earlier edit touched exists afterwards.
   */
  private readonly connectors = new Map<string, boolean>();
  /**
   * The lock an earlier edit left each block with (#132): a lock edit's, or none for a block the
   * command added.
   */
  private readonly locks = new Map<string, BlockLock>();
  /**
   * The lock an earlier edit left each connector with (#1099): a lock edit's, or none for a
   * connector the command drew.
   */
  private readonly lineLocks = new Map<string, BlockLock>();
  /**
   * The pointer checks of the command (pointerChecks.ts).
   */
  private readonly pointing: PointerChecks;
  /**
   * Where each move of the command takes its block, so a locked card its frame carries passes.
   */
  private readonly moves: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
  /**
   * The frames an undo or a redo puts back, which a locked card may go back into (ADR-0093);
   * empty for a command someone sends.
   */
  private readonly restored: ReadonlySet<string>;
  /**
   * The board's layers as the earlier edits left them, for the locked layer rule (ADR-0134).
   */
  private readonly layers: PendingLayers;
  /**
   * The board as the lock rule reads it, made once for the command.
   */
  private readonly lookup: LockLookup = {
    lockOf: (id) => this.lockOf(id),
    connectorLockOf: (id) => this.connectorLockOf(id),
    lockedLineOn: (id) => this.lockedLineOn(id),
    parentOf: (id) => this.parentOf(id),
    placeOf: (id) => this.board.placeOf(id),
  };

  /**
   * Starts from `board` with no edits applied, for a command of `operations` sent by `writer`,
   * or an undo or a redo of one when `restoring`.
   */
  constructor(
    private readonly board: Board,
    private readonly writer: LockWriter,
    operations: readonly BoardOperation[],
    private readonly restoring: boolean,
  ) {
    const moves = new Map<string, { readonly x: number; readonly y: number }>();
    for (const operation of operations) {
      if (operation.action === "move") moves.set(operation.id, operation);
    }
    this.moves = moves;
    this.restored = restoring ? new Set(addedBlocks(operations)) : new Set();
    const blocks = {
      exists: (id: string) => this.exists(id),
      parentOf: (id: string) => this.parentOf(id),
    };
    this.layers = new PendingLayers(board, blocks, operations);
    this.pointing = new PointerChecks(
      () => board.blocks().values(),
      writer,
      restoring,
      (message, at) => {
        throw new OperationError("not_allowed", `edit ${at + 1}: ${message}`);
      },
    );
  }

  /**
   * Checks one edit against the locks on what it changes, as the earlier edits left them, then
   * against the board, and records what it leaves.
   */
  check(operation: BoardOperation, at: number): void {
    // A placeholder's block takes a move, a lock, a key, a frame or a deletion only (#1570).
    const kindOf = (id: string) => this.kindOf(id);
    const kept = kindGateRefusal(this.board, operation, namedBlock(operation), at, kindOf);
    if (kept !== null) throw new OperationError(kept.code, kept.message);
    const refused = lockRefusal(operation, at, this.writer, this.moves, this.lookup, this.restored);
    if (refused !== null) throw new OperationError(refused.code, refused.message);
    const layered = this.layers.refusal(operation, at);
    if (layered !== null) throw new OperationError(layered.code, layered.message);
    if (isCommentOperation(operation)) this.checkComment(operation, at);
    else this.checkEdit(operation, at);
    this.recordLock(operation);
    this.layers.record(operation);
  }

  /**
   * Records the lock an edit leaves its block with (#132, ADR-0071): a lock edit's, or none for a
   * block the command adds.
   */
  private recordLock(operation: BoardOperation): void {
    if (operation.action === "lock") {
      const by = { kind: this.writer.kind, name: this.writer.name };
      const kept = operation.locked ? { locked: true, by } : UNLOCKED;
      (operation.item === "connector" ? this.lineLocks : this.locks).set(operation.id, kept);
    }
    if (operation.action === "add") this.locks.set(operation.block.id, UNLOCKED);
    if (operation.action === "connect") this.lineLocks.set(operation.id, UNLOCKED);
  }

  /**
   * A connector's lock, counting the earlier edits; undefined when it does not exist.
   */
  private connectorLockOf(id: string): BlockLock | undefined {
    if (this.hasConnector(id) !== true) return undefined;
    return this.lineLocks.get(id) ?? this.board.connectorLockOf(id);
  }

  /**
   * The id of a locked connector attached to block `id`, counting the earlier edits; undefined
   * for none.
   */
  private lockedLineOn(id: string): string | undefined {
    for (const line of this.board.connectorsTouching(id)) {
      if (this.hasConnector(line.id) !== true) continue;
      const lock = this.lineLocks.get(line.id) ?? this.board.connectorLockOf(line.id);
      if (lock?.locked === true) return line.id;
    }
    return undefined;
  }

  /**
   * Refuses an edit of what its `id` names when that is not there: a connector when the edit says
   * `item: "connector"` (a lock edit of a line, #1099), otherwise a block.
   */
  private needNamed(operation: { readonly id: string; readonly item?: string }, at: number): void {
    if (operation.item === "connector") return this.needConnector(operation.id, at);
    this.need(operation.id, at);
  }

  /**
   * A block's lock, counting the earlier edits; undefined when it does not exist.
   */
  private lockOf(id: string): BlockLock | undefined {
    if (!this.exists(id)) return undefined;
    return this.locks.get(id) ?? this.board.lockOf(id);
  }

  /**
   * Checks one edit, the `at`-th of its command counting from 0, and records what it
   * changes. Throws an OperationError when the edit would be refused. Any kind of block may link
   * (#226), go on a layer (ADR-0134) or take a reaction (ADR-0184): the board checks the address,
   * the layer, and the emoji with its limits, as it checks a layer's name, key and count. A layer's
   * own edits (`layer`, `layerRemove`) need no check here: the board checks them whole.
   */
  private checkEdit(operation: Exclude<BoardOperation, CommentOperation>, at: number): void {
    // Each kind of edit has its own check; an edit that only names a block needs it to exist.
    switch (operation.action) {
      case "add":
        return this.checkAdd(operation, at);
      case "move":
      case "resize":
      case "title":
      case "collapse":
      case "fold":
      case "lock":
      case "blockLayer":
      case "react":
        return this.needNamed(operation, at);
      case "parent":
        return this.checkParent(operation, at);
      case "insert":
        return this.checkInsert(operation, at);
      case "delete":
        return this.checkDelete(operation, at);
      case "remove":
        return this.checkRemove(operation, at);
      case "connect":
      case "disconnect":
      case "reconnect":
      case "line":
      case "label":
      case "waypoints":
      case "reverse":
        return this.checkConnectorEdit(operation, at);
      case "style":
        return this.checkStyled(operation, at);
      case "z":
        return this.checkStacked(operation, at);
      case "target":
      case "format":
      case "rotate":
      case "flip":
      case "picture":
      case "tableEdit":
        return this.checkKindSetting(operation, at);
      case "point":
        return this.checkPoint(operation, at);
      case "frameOrder":
        return this.checkKindRule(operation, at);
      case "convert":
        return this.checkConvert(operation, at);
      case "mark":
      case "list":
        return this.checkFormatted(operation, at);
      case "link":
        return this.checkLink(operation, at);
      case "startView":
      case "background":
      case "tag":
      case "tagRemove":
      case "blockTag":
        return this.checkBoardWide(operation, at);
    }
  }

  /**
   * Checks an edit that sets something only some kinds hold: the block exists and its kind takes a
   * board link's target, a frame's format, a turn or a place in the order of frames.
   */
  private checkKindRule(
    operation: EditOf<"target" | "format" | "rotate" | "frameOrder">,
    at: number,
  ): void {
    this.need(operation.id, at);
    const kind = this.kindOf(operation.id);
    switch (operation.action) {
      case "target":
        return this.refuseTarget(kind, at);
      case "format":
        return this.refuseFraming(kind, operation, at);
      case "rotate":
        return this.refuseRotation(kind, at);
      case "frameOrder":
        return this.refuseFrameOrder(kind, at);
    }
  }

  /**
   * Checks a comment edit (ADR-0192). The board checks the thread, the message, the anchor and who
   * wrote what; a restored thread comes back whole, with its writers and times, only when an undo
   * or a redo puts it back, so no one else may write a message in another's name.
   */
  private checkComment(operation: CommentOperation, at: number): void {
    if (operation.action === "commentRestore" && !this.restoring) {
      throw new OperationError("not_allowed", `edit ${at + 1}: only an undo restores a thread`);
    }
    // Read state is a person's own (ADR-0188): an agent has none, so it cannot mark anything.
    const marks = operation.action === "commentRead" ||
      operation.action === "commentUnread" ||
      operation.action === "commentReadAll";
    if (marks && this.writer.kind === "agent") {
      throw new OperationError(
        "not_allowed",
        `edit ${at + 1}: an agent has no read state`,
      );
    }
  }

  /**
   * Checks a point edit, the `at`-th of its command: the block exists, and the pointer it sets is
   * one this writer may write.
   */
  private checkPoint(operation: EditOf<"point">, at: number): void {
    this.need(operation.id, at);
    this.pointing.content(this.kindOf(operation.id) ?? "", operation.content, at);
  }

  /**
   * Checks an edit that sets something only some kinds take, the `at`-th of its command: a board
   * link's target, a frame's format, a turn, a flip (ADR-0218), an image's picture, which it needs
   * (ADR-0124), or a table's data (ADR-0331).
   */
  private checkKindSetting(
    operation: EditOf<"target" | "format" | "rotate" | "flip" | "picture" | "tableEdit">,
    at: number,
  ): void {
    this.need(operation.id, at);
    const kind = this.kindOf(operation.id);
    // A table edit needs a table (ADR-0331); its row, column and cell are the board's to check.
    if (operation.action === "tableEdit") {
      this.refuseTable(kind, at);
      return this.pointing.named(kind, editFileNames(operation.edit), [ANY_TYPE], at);
    }
    if (operation.action === "target") return this.refuseTarget(kind, at);
    if (operation.action === "format") return this.refuseFraming(kind, operation, at);
    if (operation.action === "rotate") return this.refuseRotation(kind, at);
    if (operation.action === "flip") return this.refuseFlip(kind, operation, at);
    this.refuseImage(kind, true, at);
    return this.pointing.named(kind, [operation.image.asset], PICTURE_TYPES, at);
  }

  /**
   * Checks the board-wide edits: the protocol has checked a start view's rectangle (ADR-0088), a
   * background's name (ADR-0254) and a tag's shape (ADR-0123), and the board checks a tag's name and
   * color; a tag on a block needs the block, of a kind that carries tags.
   */
  private checkBoardWide(
    operation: EditOf<"startView" | "background" | "tag" | "tagRemove" | "blockTag">,
    at: number,
  ): void {
    if (operation.action !== "blockTag") return;
    this.need(operation.id, at);
    this.refuseTags(this.kindOf(operation.id), at);
  }

  /**
   * Refuses a tag (ADR-0123) on a block whose kind carries none, with `bad_block` naming the kind.
   */
  private refuseTags(kind: string | undefined, at: number): void {
    const definition = blockDefinition(kind);
    if (definition?.fields.tags === true) return;
    const noun = definition?.noun.indefinite ?? "this block";
    throw new OperationError("bad_block", `edit ${at + 1}: tags: ${noun} takes no tags`);
  }

  /**
   * Refuses a frame's options (ADR-0090) on a block whose kind takes none, with `bad_block`
   * naming the first field. Whether a preset is one the protocol lists it has checked already.
   */
  private refuseFraming(
    kind: string | undefined,
    options: { preset?: unknown; contentHidden?: unknown; clip?: unknown },
    at: number,
  ): void {
    const field = (["preset", "contentHidden", "clip"] as const).find((name) =>
      options[name] !== undefined
    );
    const definition = blockDefinition(kind);
    if (field === undefined || definition?.fields.framing === true) return;
    const noun = definition?.noun.indefinite ?? "this block";
    throw new OperationError("bad_block", `edit ${at + 1}: ${field}: ${noun} has no frame options`);
  }

  /**
   * Refuses a place in the order of frames (#139, ADR-0205) on a block whose kind does not frame,
   * with `bad_block` naming the kind. Whether the key is a stacking key the protocol has checked.
   */
  private refuseFrameOrder(kind: string | undefined, at: number): void {
    const definition = blockDefinition(kind);
    if (definition?.fields.framing === true) return;
    const noun = definition?.noun.indefinite ?? "this block";
    throw new OperationError(
      "bad_block",
      `edit ${at + 1}: frameOrder: ${noun} has no place in the order of frames`,
    );
  }

  /**
   * Refuses a rotation (ADR-0104) on a block whose kind does not turn, with `bad_block` naming the
   * field and the kind. Whether the angle is a finite number the protocol has checked already.
   */
  private refuseRotation(kind: string | undefined, at: number): void {
    const definition = blockDefinition(kind);
    if (definition?.rotatable === true) return;
    const noun = definition?.noun.indefinite ?? "this block";
    throw new OperationError("bad_block", `edit ${at + 1}: rotation: ${noun} does not turn`);
  }

  /**
   * Refuses a flip (ADR-0218) on a block whose kind does not flip, with `bad_block` naming the
   * field and the kind, a flag of false included; an edit naming neither flag changes nothing and
   * passes. Whether each flag is true or false the protocol has checked already.
   */
  private refuseFlip(
    kind: string | undefined,
    flags: { readonly flipX?: boolean; readonly flipY?: boolean },
    at: number,
  ): void {
    const field = flags.flipX !== undefined ? "flipX" : flags.flipY !== undefined ? "flipY" : null;
    if (field === null) return;
    const definition = blockDefinition(kind);
    if (definition?.flips === true) return;
    const noun = definition?.noun.indefinite ?? "this block";
    throw new OperationError("bad_block", `edit ${at + 1}: ${field}: ${noun} does not flip`);
  }

  /**
   * Refuses points (ADR-0106) on a block whose kind is not drawn from them, and a drawing sent
   * without them, with `bad_block` naming the field and the kind. Whether the points are well
   * formed the protocol has checked already.
   */
  private refusePoints(kind: string | undefined, given: boolean, at: number): void {
    const definition = blockDefinition(kind);
    const drawn = definition?.fields.points === true;
    if (drawn === given) return;
    const noun = definition?.noun.indefinite ?? "this block";
    const why = drawn ? "needs its points" : "is not drawn from points";
    throw new OperationError("bad_block", `edit ${at + 1}: points: ${noun} ${why}`);
  }

  /**
   * Refuses a picture (ADR-0117) on a block whose kind shows none, and an image sent without one,
   * with `bad_block` naming the field and the kind. Whether the picture is well formed the protocol
   * has checked already.
   */
  private refuseImage(kind: string | undefined, given: boolean, at: number): void {
    const definition = blockDefinition(kind);
    const pictured = definition?.fields.image === true;
    if (pictured === given) return;
    const noun = definition?.noun.indefinite ?? "this block";
    const why = pictured ? "needs its picture" : "shows no picture";
    throw new OperationError("bad_block", `edit ${at + 1}: image: ${noun} ${why}`);
  }

  /**
   * Checks a link edit: the block exists, and a link card's address is not taken away (ADR-0120).
   * Any kind may link; the board checks the address itself (#226).
   */
  private checkLink(operation: EditOf<"link">, at: number): void {
    this.need(operation.id, at);
    if (operation.href === null) this.refuseAddress(this.kindOf(operation.id), false, at);
  }

  /**
   * Refuses a link card (ADR-0120) added without its address or having it taken away, with
   * `bad_block` naming the field. Any other kind may hold an address or none.
   */
  private refuseAddress(kind: string | undefined, given: boolean, at: number): void {
    const definition = blockDefinition(kind);
    if (given || definition?.fields.linkCard !== true) return;
    throw new OperationError(
      "bad_block",
      `edit ${at + 1}: href: ${definition.noun.indefinite} needs its address`,
    );
  }

  /**
   * Refuses a target on a block whose kind links to no board, with `bad_block` naming the field.
   * Whether the target is a document id the protocol has checked already.
   */
  private refuseTarget(kind: string | undefined, at: number): void {
    const definition = blockDefinition(kind);
    if (definition?.fields.target !== true) {
      const noun = definition?.noun.indefinite ?? "this block";
      throw new OperationError("bad_block", `edit ${at + 1}: target: ${noun} links to no board`);
    }
  }

  /**
   * Checks a key change: the block or connector it names exists.
   */
  private checkStacked(operation: EditOf<"z">, at: number): void {
    if (operation.item === "block") return this.need(operation.id, at);
    if (!this.hasConnector(operation.id)) {
      throw new OperationError("missing", `edit ${at + 1}: no connector ${operation.id}`);
    }
  }

  /**
   * The kind of a block, or undefined when it does not exist.
   */
  private kindOf(id: string): string | undefined {
    if (this.kinds.has(id)) return this.kinds.get(id) ?? undefined;
    return this.board.kindOf(id) ?? foreignKindOf(this.board, id);
  }

  /**
   * Whether a block exists.
   */
  private exists(id: string): boolean {
    return this.kindOf(id) !== undefined;
  }

  /**
   * The frame a block sits in, or null when it sits on the board.
   */
  private parentOf(id: string): string | null {
    return this.parents.has(id) ? this.parents.get(id) ?? null : this.board.parentOf(id);
  }

  /**
   * The length of a block's text.
   */
  private lengthOf(id: string): number {
    return this.lengths.get(id) ?? this.board.textLength(id);
  }

  /**
   * Whether a connector exists.
   */
  private hasConnector(id: string): boolean | undefined {
    return this.connectors.has(id) ? this.connectors.get(id) : this.board.hasConnector(id);
  }

  /**
   * Refuses the edit when the block it names does not exist.
   */
  private need(id: string, at: number): void {
    if (!this.exists(id)) throw new OperationError("missing", `edit ${at + 1}: no block ${id}`);
  }

  /**
   * Refuses the edit when the block it names is missing or holds no blocks, being no frame or
   * group, or is a group and the block of `kind` going in is a frame (ADR-0126).
   */
  private frame(id: string, at: number, kind: string | undefined): void {
    if (!this.exists(id)) throw new OperationError("missing", `edit ${at + 1}: no frame ${id}`);
    const holder = this.kindOf(id);
    if (!holdsBlocks(holder)) {
      throw new OperationError(
        "invalid",
        `edit ${at + 1}: ${id} is not a frame or a group, so it holds no blocks`,
      );
    }
    if (isGroupKind(holder) && blockDefinition(kind)?.canContain === true) {
      throw new OperationError("invalid", `edit ${at + 1}: a frame cannot be a member of a group`);
    }
  }

  /**
   * Checks a new block: its id is free, and its parent, if it has one, is another block
   * that is a frame.
   */
  private checkAdd(operation: EditOf<"add">, at: number): void {
    const { id, parent, text } = operation.block;
    if (this.exists(id)) throw new OperationError("exists", `edit ${at + 1}: block ${id} exists`);
    if (parent !== undefined) {
      if (parent === id) {
        throw new OperationError("invalid", `edit ${at + 1}: a block cannot contain itself`);
      }
      this.frame(parent, at, operation.block.kind);
    }
    if (operation.block.style !== undefined) {
      this.refuseStyle(operation.block.kind, operation.block.style, at);
    }
    if (operation.block.target !== undefined) this.refuseTarget(operation.block.kind, at);
    // A stamp is the server's to write; only an undo or a redo brings back the ones it read.
    if (
      !this.restoring &&
      (operation.block.created !== undefined || operation.block.edited !== undefined)
    ) {
      throw new OperationError(
        "invalid",
        `edit ${at + 1}: created and edited are written by the server, not named in an edit`,
      );
    }
    this.refuseFraming(operation.block.kind, operation.block, at);
    if (operation.block.rotation !== undefined) this.refuseRotation(operation.block.kind, at);
    this.refuseFlip(operation.block.kind, operation.block, at);
    this.refusePoints(operation.block.kind, operation.block.points !== undefined, at);
    if (operation.block.tags !== undefined) this.refuseTags(operation.block.kind, at);
    this.refuseImage(operation.block.kind, operation.block.image !== undefined, at);
    this.pointing.content(operation.block.kind, operation.block.content, at);
    this.pointing.named(
      operation.block.kind,
      operation.block.image ? [operation.block.image.asset] : [],
      PICTURE_TYPES,
      at,
    );
    if (operation.block.table !== undefined) this.refuseTable(operation.block.kind, at);
    this.pointing.named(
      operation.block.kind,
      tableFileNames(operation.block.table),
      [ANY_TYPE],
      at,
    );
    this.refuseAddress(operation.block.kind, operation.block.href !== undefined, at);
    this.refuseLength(operation.block.kind, text?.length ?? 0, at);
    this.kinds.set(id, operation.block.kind);
    this.putIn(id, parent ?? null);
    this.lengths.set(id, text?.length ?? 0);
  }

  /**
   * Refuses table data or a table edit for a block of `kind` that holds no table, `bad_block`.
   */
  private refuseTable(kind: string | undefined, at: number): void {
    const definition = blockDefinition(kind);
    if (definition?.fields.table === true) return;
    const noun = definition?.noun.indefinite ?? "this block";
    throw new OperationError("bad_block", `edit ${at + 1}: table: ${noun} holds no table`);
  }

  /**
   * Checks a conversion (#173, ADR-0225): the block exists and both kinds are among the three that
   * convert, refused `bad_block` naming the kind that does not. The block's text, marks, tags and
   * the rest are checked by the board as the edit is applied, after the edits before it have made
   * the block fit. Later edits of the command see the block as its new kind.
   */
  private checkConvert(operation: EditOf<"convert">, at: number): void {
    this.need(operation.id, at);
    const from = this.kindOf(operation.id);
    if (from === undefined || !isConvertibleKind(from) || !isConvertibleKind(operation.kind)) {
      const refused = from !== undefined && isConvertibleKind(from) ? operation.kind : from;
      const noun = blockDefinition(refused)?.noun.indefinite ?? "this block";
      throw new OperationError(
        "bad_block",
        `edit ${
          at + 1
        }: kind: ${noun} cannot be converted; only a sticky, a text block and a note convert`,
      );
    }
    this.kinds.set(operation.id, operation.kind);
  }

  /**
   * Checks a style change: the block exists and its kind takes every field and value named.
   */
  private checkStyled(operation: EditOf<"style">, at: number): void {
    this.need(operation.id, at);
    this.refuseStyle(this.kindOf(operation.id), operation.style, at);
  }

  /**
   * Refuses a style a kind does not take, with `bad_style` naming the field and what the kind
   * allows, so an agent can correct its call.
   */
  private refuseStyle(
    kind: string | undefined,
    style: EditOf<"style">["style"],
    at: number,
  ): void {
    const definition = blockDefinition(kind);
    if (definition === undefined) {
      throw new OperationError("bad_style", `edit ${at + 1}: this block takes no style`);
    }
    const refused = checkStyle(definition, style);
    if (refused !== null) {
      throw new OperationError("bad_style", `edit ${at + 1}: ${refused.message}`);
    }
  }

  /**
   * Checks a block moving into a frame or out onto the board.
   */
  private checkParent(operation: EditOf<"parent">, at: number): void {
    this.need(operation.id, at);
    if (operation.parent !== null) {
      this.frame(operation.parent, at, this.kindOf(operation.id));
      this.refuseLoop(operation.id, operation.parent, at);
    }
    this.putIn(operation.id, operation.parent);
  }

  /**
   * Refuses putting block `id` into frame `parent` when that frame is the block itself or
   * one of its own descendants, or when the chain of frames is deeper than the board accepts.
   */
  private refuseLoop(id: string, parent: string, at: number): void {
    let walk: string | null = parent;
    for (let depth = 0; walk !== null; depth++) {
      if (walk === id || depth > MAX_DEPTH) {
        throw new OperationError(
          "invalid",
          `edit ${at + 1}: frames cannot contain each other in a loop`,
        );
      }
      walk = this.parentOf(walk);
    }
  }

  /**
   * Checks text being inserted: the position is inside the text, and the result is not too
   * long.
   */
  private checkInsert(operation: EditOf<"insert">, at: number): void {
    this.need(operation.id, at);
    const length = this.lengthOf(operation.id);
    if (operation.at > length) {
      throw new OperationError(
        "invalid",
        `edit ${at + 1}: position ${operation.at} is past the end (${length})`,
      );
    }
    this.refuseLength(this.kindOf(operation.id), length + operation.text.length, at);
    this.lengths.set(operation.id, length + operation.text.length);
  }

  /**
   * Refuses a body longer than its kind holds, `too_large` naming the kind and its limit: a
   * shape's 6,000 characters (ADR-0082), or every block's million.
   */
  private refuseLength(kind: string | undefined, length: number, at: number): void {
    const limit = textLimitOf(kind);
    if (length <= limit) return;
    const noun = blockDefinition(kind)?.noun.indefinite ?? "a block";
    throw new OperationError(
      "too_large",
      `edit ${at + 1}: ${noun}'s text must be at most ${limit} characters`,
    );
  }

  /**
   * Checks a mark or a list being set (ADR-0121): the block exists, its kind takes the mark or
   * lists, and the run lies inside its text as the earlier edits left it. Whether the value is
   * one the mark holds the board checks as it applies it.
   */
  private checkFormatted(operation: EditOf<"mark" | "list">, at: number): void {
    this.need(operation.id, at);
    // The kind must take the mark, or lists for a list.
    const definition = blockDefinition(this.kindOf(operation.id));
    const rule = definition?.fields.richText;
    const refused = operation.action === "mark"
      ? markRefusal(rule, operation.mark)
      : rule?.lists === true
      ? null
      : "it takes no lists";
    if (refused !== null) {
      const noun = definition?.noun.indefinite ?? "this block";
      throw new OperationError("bad_block", `edit ${at + 1}: ${noun}: ${refused}`);
    }
    // A mark covers at least one character; a list may name one line by a caret.
    const length = this.lengthOf(operation.id);
    const empty = operation.action === "list";
    if (operation.from > operation.to || (operation.from === operation.to && !empty)) {
      throw new OperationError("invalid", `edit ${at + 1}: from must come before to`);
    }
    if (operation.to > length) {
      throw new OperationError(
        "invalid",
        `edit ${
          at + 1
        }: the run ${operation.from} to ${operation.to} runs past the end (${length})`,
      );
    }
  }

  /**
   * Checks text being deleted: the range lies inside the text.
   */
  private checkDelete(operation: EditOf<"delete">, at: number): void {
    this.need(operation.id, at);
    const length = this.lengthOf(operation.id);
    if (operation.at + operation.length > length) {
      throw new OperationError(
        "invalid",
        `edit ${at + 1}: the range runs past the end (${length})`,
      );
    }
    this.lengths.set(operation.id, length - operation.length);
  }

  /**
   * Checks a block being removed, and moves the blocks inside it out onto the board.
   */
  private checkRemove(operation: EditOf<"remove">, at: number): void {
    this.need(operation.id, at);
    // What the block holds goes to the frame around it, or the board, as the board does it.
    const up = this.keptParent(operation.id);
    this.kinds.set(operation.id, null);
    const children = new Set(this.board.childrenOf(operation.id));
    for (const child of this.held.get(operation.id) ?? []) children.add(child);
    for (const child of children) {
      if (this.parentOf(child) === operation.id) this.putIn(child, up === child ? null : up);
    }
  }

  /**
   * Records that an earlier edit put block `id` in frame `parent`, or on the board for null.
   */
  private putIn(id: string, parent: string | null): void {
    const before = this.parents.get(id);
    if (before !== undefined && before !== null) this.held.get(before)?.delete(id);
    this.parents.set(id, parent);
    if (parent === null) return;
    const listed = this.held.get(parent);
    if (listed === undefined) this.held.set(parent, new Set([id]));
    else listed.add(id);
  }

  /**
   * The frame a removed block's contents go to, as the earlier edits left the board: the frame
   * it sits in when that exists and holds blocks, or null for the board.
   */
  private keptParent(id: string): string | null {
    const parent = this.parentOf(id);
    if (parent === null || parent === id) return null;
    return holdsBlocks(this.kindOf(parent)) ? parent : null;
  }

  /**
   * Checks a new connector: its id is free and the block at each end that has one exists.
   */
  private checkConnect(operation: EditOf<"connect">, at: number): void {
    if (this.hasConnector(operation.id)) {
      throw new OperationError("exists", `edit ${at + 1}: connector ${operation.id} exists`);
    }
    for (const end of [operation.from, operation.to]) {
      if (typeof end === "string") this.need(end, at);
    }
    if (operation.style !== undefined) {
      lineChecked(at, () => checkConnectorStyle(operation.style));
    }
    this.connectors.set(operation.id, true);
  }

  /**
   * Checks a connector's style being changed (ADR-0100): the connector exists, and every color
   * the patch names is one a line takes.
   */
  private checkConnectorEdit(
    operation: EditOf<
      "connect" | "disconnect" | "reconnect" | "line" | "label" | "waypoints" | "reverse"
    >,
    at: number,
  ): void {
    if (operation.action === "connect") return this.checkConnect(operation, at);
    if (operation.action === "disconnect") return this.checkDisconnect(operation, at);
    if (operation.action === "reconnect") return this.checkReconnect(operation, at);
    if (operation.action === "line") return this.checkLine(operation, at);
    // A label's and a reversal's own rules are the board's; the connector must be there.
    return this.needConnector(operation.id, at);
  }

  /**
   * Checks a connector style edit (ADR-0100): the connector is there and the patch is one the
   * board takes.
   */
  private checkLine(operation: EditOf<"line">, at: number): void {
    this.needConnector(operation.id, at);
    lineChecked(at, () => checkConnectorStylePatch(operation.style));
  }

  /**
   * Refuses an edit of a connector that does not exist, as the earlier edits left the board.
   */
  private needConnector(id: string, at: number): void {
    if (!this.hasConnector(id)) {
      throw new OperationError("missing", `edit ${at + 1}: no connector ${id}`);
    }
  }

  /**
   * Checks a connector end being moved: the connector exists, and the end moves either to a block
   * that exists, with its anchor, or to a point on the board alone (ADR-0089).
   */
  private checkReconnect(operation: EditOf<"reconnect">, at: number): void {
    if (!this.hasConnector(operation.id)) {
      throw new OperationError("missing", `edit ${at + 1}: no connector ${operation.id}`);
    }
    const { block, point, anchor } = operation;
    if ((block === undefined) === (point === undefined)) {
      throw new OperationError(
        "invalid",
        `edit ${at + 1}: an end moves to a block or to a point, so give one of block and point`,
      );
    }
    if (point !== undefined && anchor !== undefined) {
      throw new OperationError(
        "invalid",
        `edit ${at + 1}: anchor: a free end attaches to no block, so has no anchor`,
      );
    }
    if (block !== undefined) this.need(block, at);
  }

  /**
   * Checks a connector being removed: it exists.
   */
  private checkDisconnect(operation: EditOf<"disconnect">, at: number): void {
    if (!this.hasConnector(operation.id)) {
      throw new OperationError("missing", `edit ${at + 1}: no connector ${operation.id}`);
    }
    this.connectors.set(operation.id, false);
  }
}
