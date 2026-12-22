/**
 * @module
 *
 * The board's styles, moves, resizes, text, removal and connector edits.
 */
import { LoroMap, LoroText } from "loro-crdt";
import { LABELS_KEY, labelsMap, OLD_LABEL_KEY, readLabels, writeLabel } from "./connectorLabels.ts";
import {
  type BlockKind,
  type ConnectorStyleField,
  type ConnectorTarget,
  type InlineMark,
  isFramePreset,
  LABEL_MIDDLE,
  type ListStyle,
  MAX_CONNECTOR_LABELS,
  MAX_INDENT,
  readAnchor,
  readTarget,
  readWaypoints,
  storedAnchor,
  storedTarget,
  type StyleField,
  type StylePatch,
} from "@notorious/protocol";
import { blockDefinition, holdsBlocks, isBlockKind } from "./blocks/registry.ts";
import { keepsPreset } from "./blocks/frame.ts";
import { storedPatch } from "./blocks/style.ts";
import {
  checkConnectorStyle,
  checkConnectorStylePatch,
  storedConnectorField,
  writeConnectorStyle,
} from "./blocks/connectorStyle.ts";
import { ITEM_ID, MAX_COORDINATE, MAX_SIZE, MAX_TEXT, MAX_TITLE } from "./limits.ts";
import { CARD_BAND } from "./blocks/stackOrder.ts";
import {
  isInlineMark,
  isListStyle,
  lineAt,
  lineStarts,
  markRefusal,
  type MarkValue,
  storedMarkValue,
  type TextFormat,
} from "./blocks/textMarks.ts";
import {
  formatOfRun,
  lineFormatAt,
  markRuns,
  mayHoldMarks,
  noteMarked,
  replaceMarks,
  runProblem,
  setLines,
  setMark,
  writeLines,
} from "./richText.ts";
import { BoardError, type ConnectorAnchors } from "./boardTypes.ts";
import { checkFolds, checkZ } from "./boardChecks.ts";
import {
  checkAddedLabels,
  checkAnchor,
  checkFreeAnchor,
  checkId,
  checkLabelFields,
  checkLength,
  checkNumber,
  checkWaypoints,
  lineStyle,
  WAYPOINTS_KEY,
  writeWaypoints,
} from "./boardConnectors.ts";
import { checkStylePatch, STYLE_KEYS, writeStyle } from "./boardStyles.ts";
import {
  checkBodyLength,
  checkFormat,
  checkText,
  hasFormat,
  refuseRichText,
  richTextOf,
} from "./boardTextChecks.ts";
import { BoardLayers } from "./boardLayerEdits.ts";

/**
 * The board's styles, moves, resizes, text, removal and connector edits.
 */
export abstract class BoardText extends BoardLayers {
  protected abstract checkTarget(target: unknown, what: string): ConnectorTarget;
  abstract kindOf(id: string): BlockKind | undefined;

  /**
   * A connector's map, to edit.
   */
  protected override connectorMap(id: string): LoroMap {
    checkId(id, "connector");
    const connector = this.internalConnectors.get(id);
    if (!(connector instanceof LoroMap)) throw new BoardError("missing", `no connector ${id}`);
    return connector;
  }

  /**
   * Changes a block's style: each field the patch names is set, or reset to the kind's default
   * with null; the others are left as they are. Refused whole, with `bad_style` naming the
   * field, when the block's kind does not take a field or a value.
   */
  setStyle(id: string, patch: StylePatch): void {
    const { block, kind } = this.blockOfKind(id);
    writeStyle(block, checkStylePatch(kind, patch), (key, value) => {
      this.handles.wrote(id, key, value);
    });
  }

  /**
   * Each of `fields` as block `id` stores it now, read through its kind: the value, or null for a
   * field it does not set (or sets to something its kind does not take), so the patch puts every
   * field back as it reads. Empty for no such block. What an undo of a style change sets.
   */
  styleBefore(id: string, fields: readonly StyleField[]): StylePatch {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return {};
    if (this.handles.map(id) === null) return {};
    const definition = blockDefinition(this.handles.kind(id));
    if (definition === undefined) return {};
    // Each field is read once per command: the undo reads it before the edit, what the undo
    // expects reads it after, as the edit wrote it (#199).
    return storedPatch(definition, fields, (field) => this.handles.stored(id, STYLE_KEYS[field]));
  }

  /**
   * Moves a block.
   */
  moveBlock(id: string, x: number, y: number): void {
    this.internalBlock(id);
    const place = {
      x: checkNumber(x, "x", -MAX_COORDINATE, MAX_COORDINATE),
      y: checkNumber(y, "y", -MAX_COORDINATE, MAX_COORDINATE),
    };
    this.boxes.setPlace(id, place);
    this.places?.touch("block", id);
  }

  /**
   * Resizes a block. A frame made at a preset whose new proportions are not the preset's becomes
   * `custom` in the same change (ADR-0090); one resized keeping them, as a handle dragged with
   * Shift does, keeps its preset. A preset this build does not list is left as it is.
   */
  resizeBlock(id: string, w: number, h: number): void {
    const { block, kind } = this.blockOfKind(id);
    const width = checkNumber(w, "w", 1, MAX_SIZE);
    const height = checkNumber(h, "h", 1, MAX_SIZE);
    this.boxes.setSize(id, { w: width, h: height });
    this.places?.touch("block", id);
    if (blockDefinition(kind)?.fields.framing !== true) return;
    const preset: unknown = block.get("preset");
    if (isFramePreset(preset) && !keepsPreset(preset, width, height)) block.delete("preset");
  }

  /**
   * Renames a block.
   */
  setTitle(id: string, title: string): void {
    this.blockOfKind(id).block.set("title", checkText(title, "title", MAX_TITLE));
  }

  /**
   * Folds or unfolds a block (docs/features/collapsible-cards.md). Only a kind that folds is
   * folded (`fields.collapsible`: a note, a sticky, a frame): any other kind is refused with
   * `bad_block` naming it (#1506). Unfolding is allowed for every kind, so a block an older board
   * or agent left folded can be opened.
   */
  setCollapsed(id: string, collapsed: boolean): void {
    if (typeof collapsed !== "boolean") {
      throw new BoardError("bad_number", "collapsed must be true or false");
    }
    const { kind } = this.blockOfKind(id);
    if (collapsed) checkFolds(kind);
    // A fold is not written to the card: it joins the records written when the command ends, one
    // for all the cards it folds and one for all it unfolds (ADR-0344).
    this.folds.pend(id, collapsed);
    if (this.indexing === 0) this.flushFolds();
  }

  /**
   * Puts a block in a frame, or takes it out with null.
   */
  setParent(id: string, parent: string | null): void {
    const block = this.internalBlock(id);
    const checked = this.checkParent(parent, id, block.get("kind"));
    this.links = null;
    if (checked === null) block.delete("parent");
    else block.set("parent", checked);
  }

  /**
   * Inserts text into a block at a character position. With `format.marks` the text carries
   * exactly those marks, counted from its start, and none it would take from the text around it;
   * with `format.lines` the lines its line breaks start, counted from 1, take those list formats
   * (ADR-0121).
   */
  insertText(id: string, at: number, text: string, format: TextFormat = {}): void {
    const { block, kind } = this.blockOfKind(id);
    const body = this.internalText(id);
    const checked = checkText(text, "text", MAX_TEXT);
    const index = checkNumber(at, "position", 0, body.length);
    if (!Number.isInteger(index)) throw new BoardError("bad_number", "position must be whole");
    const run = runProblem(body, index, index, true);
    if (run !== null) throw new BoardError("bad_text", run);
    if (body.length + checked.length > MAX_TEXT) {
      throw new BoardError("bad_text", `text must be at most ${MAX_TEXT} characters`);
    }
    checkBodyLength(kind, body.length + checked.length);
    const formatted = checkFormat(kind, checked, format, false);
    if (hasFormat(formatted)) noteMarked(block);
    body.insert(index, checked);
    if (formatted.marks !== undefined) {
      replaceMarks(body, index, index + checked.length, formatted.marks);
    }
    writeLines(block, body, index, formatted.lines ?? []);
  }

  /**
   * Sets mark `mark` over `from` up to `to` of a block's text, or takes it away with null
   * (ADR-0121): true for bold, italic, underline and strike, an address for a link (a bare domain
   * read as `https://`), a palette color's name or `#rrggbb` for color and highlight. Refused with
   * `bad_block` for a kind that does not take the mark, `bad_text` for a run outside the text or
   * a value the mark does not hold, and `missing` for no such block.
   */
  markText(id: string, from: number, to: number, mark: string, value: unknown): void {
    const { block, kind } = this.blockOfKind(id);
    const body = this.internalText(id);
    if (!isInlineMark(mark)) throw new BoardError("bad_text", "no such mark");
    refuseRichText(kind, markRefusal(richTextOf(kind), mark));
    const run = runProblem(body, from, to);
    if (run !== null) throw new BoardError("bad_text", run);
    if (value === null) {
      setMark(body, from, to, mark, null);
      return;
    }
    const stored = storedMarkValue(mark, value);
    if (!stored.ok) throw new BoardError("bad_text", stored.message);
    noteMarked(block);
    setMark(body, from, to, mark, stored.value);
  }

  /**
   * Makes every line the run `from` to `to` touches, both ends counted, a list item of `list`, or
   * with null a plain line (ADR-0121). `indent` sets each line's level, 0 to 4; left out, each line
   * keeps its own. Refused with `bad_block` for a kind that takes no lists and `bad_text` for a run
   * outside the text or an indent out of range.
   */
  setList(id: string, from: number, to: number, list: string | null, indent?: number): void {
    const { block, kind } = this.blockOfKind(id);
    const body = this.internalText(id);
    if (richTextOf(kind)?.lists !== true) refuseRichText(kind, "it takes no lists");
    if (list !== null && !isListStyle(list)) {
      throw new BoardError("bad_text", "a list is bullet, ordered, check or checked");
    }
    const run = runProblem(body, from, to, true);
    if (run !== null) throw new BoardError("bad_text", run);
    if (
      indent !== undefined && (!Number.isSafeInteger(indent) || indent < 0 || indent > MAX_INDENT)
    ) {
      throw new BoardError("bad_text", `indent is 0 to ${MAX_INDENT}`);
    }
    if (list !== null) noteMarked(block);
    setLines(block, body, from, to, list, indent);
  }

  /**
   * The runs of one mark's value over `from` up to `to` of a block's text, null where it is off:
   * what an undo of a `mark` edit sets back. Empty for no such block or a run outside its text.
   */
  markRunsOf(
    id: string,
    from: number,
    to: number,
    mark: InlineMark,
  ): { from: number; to: number; value: MarkValue | null }[] {
    const body = this.bodyOf(id);
    if (body === null || from < 0 || to > body.length) return [];
    return markRuns(body, from, to, mark);
  }

  /**
   * The list format of every line the run `from` to `to` touches, both ends counted, with where
   * each line starts: what an undo of a `list` edit sets back. Empty for no such block.
   */
  listFormatsOf(
    id: string,
    from: number,
    to: number,
  ): { start: number; list: ListStyle | null; indent: number }[] {
    const value = this.hasBlock(id) ? this.internalBlocks.get(id) : undefined;
    const body = this.bodyOf(id);
    if (!(value instanceof LoroMap) || body === null) return [];
    const starts = lineStarts(body.toString());
    const last = lineAt(starts, Math.min(to, body.length));
    const formats: { start: number; list: ListStyle | null; indent: number }[] = [];
    for (let line = lineAt(starts, Math.max(0, from)); line <= last; line++) {
      const format = lineFormatAt(value, body, starts, line);
      formats.push({
        start: starts[line] ?? 0,
        list: format?.list ?? null,
        indent: format?.indent ?? 0,
      });
    }
    return formats;
  }

  /**
   * The format of `length` characters of a block's text from `at`, as an insertion of them
   * carries it: their marks counted from `at`, an empty list when they have none, and the list
   * format of the lines their line breaks start. Empty for a block whose kind takes no rich text,
   * and for no such block. What an undo of a deletion puts back with the text.
   */
  formatOfRun(id: string, at: number, length: number): TextFormat {
    const kind = this.kindOf(id);
    const rule = kind === undefined ? undefined : richTextOf(kind);
    const value = this.internalBlocks.get(id);
    const body = this.bodyOf(id);
    // A block never marked holds no marks to put back, nor any the text around it could lend.
    if (
      rule === undefined || body === null || !(value instanceof LoroMap) || !mayHoldMarks(value)
    ) {
      return {};
    }
    if (at < 0 || length <= 0 || at + length > body.length) return { marks: [] };
    return formatOfRun(body, rule, at, length);
  }

  /**
   * A block's text container, or null when there is no such block.
   */
  protected bodyOf(id: string): LoroText | null {
    const value = this.hasBlock(id) ? this.internalBlocks.get(id) : undefined;
    const body = value instanceof LoroMap ? value.get("text") : undefined;
    return body instanceof LoroText ? body : null;
  }

  /**
   * Deletes `length` characters of a block's text from a position. Refused with `bad_text` for a
   * range that would cut a character in half (an emoji is two UTF-16 units).
   */
  deleteText(id: string, at: number, length: number): void {
    const body = this.internalText(id);
    const index = checkNumber(at, "position", 0, body.length);
    const count = checkNumber(length, "length", 0, body.length - index);
    if (!Number.isInteger(index) || !Number.isInteger(count)) {
      throw new BoardError("bad_number", "position and length must be whole");
    }
    const run = runProblem(body, index, index + count, true);
    if (run !== null) throw new BoardError("bad_text", run);
    if (count > 0) body.delete(index, count);
  }

  /**
   * Why the run `from` to `to` of a block's text cannot be edited, or null when it can: a run
   * outside the text, or one that would cut a character in half (an emoji is two UTF-16 units,
   * and the text is edited by whole characters). A caret is the run from a position to itself.
   */
  textRunProblem(id: string, from: number, to: number): string | null {
    return runProblem(this.internalText(id), from, to, true);
  }

  protected internalText(id: string): LoroText {
    const body = this.blockOfKind(id).block.get("text");
    if (!(body instanceof LoroText)) throw new BoardError("missing", `block ${id} has no text`);
    return body;
  }

  /**
   * Removes a block and the connectors attached to it, and hands what it holds to the frame it
   * sits in, or to the board when it sits on the board (ADR-0093): a frame removed alone leaves
   * its contents where they were, one level up, as unwrapping it does.
   */
  removeBlock(id: string): void {
    const removed = this.internalBlock(id);
    // Each comment pinned to it stays where it was drawn, as a free pin (ADR-0192).
    this.internalComments.keepPinsOf(id);
    const up = this.keptParent(id);
    const stored: unknown = removed.get("parent");
    const links = this.linksNow();
    this.internalBlocks.delete(id);
    this.boxes.remove(id);
    this.handles.forget(id);
    this.places?.touch("block", id);
    // With the links kept, only the connectors and blocks they name are read; each is checked
    // again here, so the links only ever narrow what is read.
    for (const key of links?.touching(id) ?? this.internalConnectors.keys()) {
      const value = this.internalConnectors.get(key);
      if (!(value instanceof LoroMap)) continue;
      const from: unknown = value.get("from");
      const to: unknown = value.get("to");
      if (from !== id && to !== id) continue;
      this.internalConnectors.delete(key);
      this.places?.touch("connector", key);
      links?.disconnected(key, from, to);
    }
    for (const key of links?.childrenOf(id) ?? this.internalBlocks.keys()) {
      const value = this.handles.map(key);
      // A block of a kind this build does not know keeps what it holds; reads drop the parent.
      if (value !== null && isBlockKind(this.handles.kind(key)) && value.get("parent") === id) {
        // Two frames a merge left holding each other: the one left goes to the board, never
        // inside itself.
        const to = up === null || up === key ? null : up;
        if (to === null) value.delete("parent");
        else value.set("parent", to);
        links?.moved(key, id, to);
      }
    }
    links?.removed(id, typeof stored === "string" ? stored : null);
  }

  /**
   * The frame a removed block's contents go to: the one it sits in, when that is a block of a
   * kind that holds others, or null for the board. A parent that is missing, the block itself,
   * of a kind that holds nothing or of a kind this build does not know reads as the board, as
   * `blocks()` reads it.
   */
  protected keptParent(id: string): string | null {
    const parent = this.parentOf(id);
    if (parent === null || parent === id) return null;
    return holdsBlocks(this.kindOf(parent)) ? parent : null;
  }

  /**
   * Connects two blocks. Without a stacking key the connector goes above the top of the upper
   * band (#187).
   */
  addConnector(
    id: string,
    from: ConnectorTarget,
    to: ConnectorTarget,
    label = "",
    z?: string,
    anchors: ConnectorAnchors = {},
  ): void {
    checkId(id, "connector");
    if (this.internalConnectors.get(id) !== undefined) {
      throw new BoardError("exists", `connector ${id} exists`);
    }
    const start = this.checkTarget(from, "from");
    const end = this.checkTarget(to, "to");
    checkLength(start, end);
    const labels = checkAddedLabels(checkText(label, "label", MAX_TITLE), anchors.labels);
    const style = anchors.style === undefined
      ? null
      : lineStyle(() => checkConnectorStyle(anchors.style));
    const waypoints = anchors.waypoints === undefined ? [] : checkWaypoints(anchors.waypoints);
    const key = z === undefined ? this.keyAboveTop(CARD_BAND) : checkZ(z, "z");
    // An end left `auto` stores nothing, as a connector from before anchors holds nothing.
    const ends = (["fromAnchor", "toAnchor"] as const).flatMap((field) => {
      const given = anchors[field];
      const anchor = given === undefined ? "auto" : checkAnchor(given, field);
      checkFreeAnchor(field === "fromAnchor" ? start : end, anchor, field);
      return anchor === "auto" ? [] : [{ field, anchor }];
    });
    this.links = null;
    const connector = this.internalConnectors.setContainer(id, new LoroMap());
    connector.set("from", storedTarget(start));
    connector.set("to", storedTarget(end));
    // One label at the middle is stored as before labels had places, which reads the same.
    if (labels === null) connector.set(OLD_LABEL_KEY, label);
    else if (labels.length > 0) {
      const stored = connector.setContainer(LABELS_KEY, new LoroMap());
      for (const { id: labelId, ...fields } of labels) writeLabel(stored, labelId, fields);
    }
    connector.set("z", key);
    for (const { field, anchor } of ends) connector.set(field, storedAnchor(anchor));
    if (style !== null) writeConnectorStyle(connector, style);
    writeWaypoints(connector, waypoints);
    this.places?.touch("connector", id);
  }

  /**
   * Replaces the points a connector's line bends through, whole (ADR-0198); an empty list
   * straightens it to its shape's own path. Refused with `bad_connector` for more than
   * MAX_WAYPOINTS or a point that is not a finite number within the board, and `missing` for no
   * such connector.
   */
  setConnectorWaypoints(id: string, points: unknown): void {
    const connector = this.connectorMap(id);
    writeWaypoints(connector, checkWaypoints(points));
    this.places?.touch("connector", id);
  }

  /**
   * Sets or resets fields of a connector's style (ADR-0100): each field the patch names is set,
   * or with null goes back to its default; the rest stay as they are. Refused with `bad_style`
   * naming the field, and `missing` for no such connector.
   */
  setConnectorStyle(id: string, patch: unknown): void {
    const connector = this.connectorMap(id);
    writeConnectorStyle(connector, lineStyle(() => checkConnectorStylePatch(patch)));
  }

  /**
   * Sets one of a connector's labels (ADR-0176): the fields given are set and the rest kept, a new
   * label taking the middle unless a position is given, and empty text removes the label. Refused
   * with `missing` for no such connector or no such label to remove, `bad_connector` for a new
   * label without text or past MAX_CONNECTOR_LABELS, and `bad_text`, `bad_number` or `bad_id` for
   * a field it cannot take.
   */
  setConnectorLabel(
    id: string,
    label: string,
    fields: {
      readonly text?: unknown;
      readonly position?: unknown;
      readonly orientation?: unknown;
      readonly size?: unknown;
      readonly color?: unknown;
    },
  ): void {
    const connector = this.connectorMap(id);
    checkId(label, "label");
    const checked = checkLabelFields(fields);
    const labels = readLabels(connector);
    if (!labels.some((each) => each.id === label)) {
      if (checked.text === "") throw new BoardError("missing", `no label ${label} on ${id}`);
      if (checked.text === undefined) {
        throw new BoardError("bad_connector", `label ${label} is new and needs text`);
      }
      if (labels.length >= MAX_CONNECTOR_LABELS) {
        throw new BoardError(
          "bad_connector",
          `a connector carries at most ${MAX_CONNECTOR_LABELS} labels`,
        );
      }
      writeLabel(labelsMap(connector), label, { position: LABEL_MIDDLE, ...checked });
      return;
    }
    writeLabel(labelsMap(connector), label, checked);
  }

  /**
   * Swaps a connector's two ends, each with its anchor, so it runs the other way (ADR-0100); its
   * caps stay where they are, so an arrowhead at its end now points at what was its start. All
   * four fields are written in one change, so two replicas reversing at once settle on one
   * writer's ends.
   */
  reverseConnector(id: string): void {
    const connector = this.connectorMap(id);
    const from = readTarget(connector.get("from"));
    const to = readTarget(connector.get("to"));
    if (from === undefined || to === undefined) {
      throw new BoardError("bad_connector", `connector ${id} has an end this build cannot read`);
    }
    const fromAnchor = readAnchor(connector.get("fromAnchor"));
    const toAnchor = readAnchor(connector.get("toAnchor"));
    this.links = null;
    // The line keeps its shape, so its waypoints now run from the new start (ADR-0198).
    const bends = readWaypoints(connector.get(WAYPOINTS_KEY));
    if (bends !== undefined) writeWaypoints(connector, bends.toReversed());
    connector.set("from", storedTarget(to));
    connector.set("to", storedTarget(from));
    // An `auto` end stores nothing, as a connector from before anchors holds nothing.
    for (const [field, anchor] of [["fromAnchor", toAnchor], ["toAnchor", fromAnchor]] as const) {
      if (anchor === "auto") connector.delete(field);
      else connector.set(field, storedAnchor(anchor));
    }
    this.places?.touch("connector", id);
  }

  /**
   * One of a connector's style fields as stored: its value, null when unset, and undefined for
   * no such connector. Cheap, for checking that a field still reads what an undo expects.
   */
  connectorStyleField(id: string, field: ConnectorStyleField): string | number | null | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    const connector = this.internalConnectors.get(id);
    return connector instanceof LoroMap ? storedConnectorField(connector, field) : undefined;
  }
}
