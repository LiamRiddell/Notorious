/**
 * @module
 *
 * The board scene's render, culling and showing of cards.
 */
import { type ConnectorLabel, labelsOf } from "@notorious/model/blocks";
import { BlockSprite } from "../blockSprite/blockSprite.ts";
import { type SceneBlock } from "../blockSprite/spriteTypes.ts";
import { dimmedByFind } from "../eraseFades.ts";
import { type DrawnCard, reuseCard } from "../cardLayer.ts";
import type { LineResult } from "../noteLayout.ts";
import { type Rect, visibleRect } from "../camera.ts";
import { type DrawnLabel, shownLabel } from "../drawnLabels.ts";
import { resolveNeighbors } from "../headerNeighbors.ts";
import { hiddenAtRest } from "../restingHeaders.ts";
import { LABEL_ZOOM, movedLabel, type PlacedLabel, placedLabels } from "../connectorLabels.ts";
import { type SelectionSummary } from "../selectionSummary.ts";
import { type FarBlock } from "../farTiles.ts";
import { blockForm, textForm } from "../levelOfDetail.ts";
import { showsAny } from "../frameClip.ts";
import { marksIn, outsetOf } from "../overlayStyle.ts";
import { selectionScreenRect } from "../selectionReport.ts";
import { type GridStyle, isGridStyle } from "../gridBackground.ts";
import {
  BARS_DRAWING,
  FAR_DRAWING,
  GLYPHS_DRAWING,
  LIFTED,
  LINE_TEXTS_PER_FRAME,
  MARGIN,
  NEW_SPRITE_MS,
  NOTHING,
} from "./sceneConstants.ts";
import { BoardSceneCamera } from "./sceneCamera.ts";

/**
 * The board scene's grid, render, culling and showing of cards.
 */
export abstract class BoardSceneCulling extends BoardSceneCamera {
  protected abstract drawConnectors(cards: boolean): void;
  protected abstract selectionFacts(asDrawn?: boolean): SelectionSummary;

  /**
   * Draws the grid as dots, as lines or not at all (#149). Snapping does not depend on it: blocks
   * snap to the same step with the grid hidden.
   */
  setGridStyle(style: GridStyle): void {
    const next = isGridStyle(style) ? style : "dots";
    if (next === this.internalGridStyle) return;
    this.internalGridStyle = next;
    this.schedule();
  }

  get gridStyle(): GridStyle {
    return this.internalGridStyle;
  }

  /**
   * Draws a frame: the camera, the blocks on screen, the connectors, the selection, the
   * locks and the other people's cursors.
   */
  protected override render(): void {
    this.internalBoardFrames++;
    const { x, y, zoom } = this.internalCamera;
    for (const group of [this.layers.world, this.layers.decor]) {
      group.position.set(-x * zoom, -y * zoom);
      group.scale.set(zoom);
    }
    this.drawGrid();
    const editing = this.internalEditing !== null;
    const namesHidden = this.names.move(this.internalCamera, this.app.screen, editing);
    for (const owed of this.names.takeOwed()) this.showNames(owed);
    this.lineLabels.move(this.internalCamera);
    const cards = this.cards?.draws(zoom) === true;
    this.setFarMode(
      blockForm(Number.POSITIVE_INFINITY, zoom, this.farMode ? "far" : "middle") === "far",
    );
    this.slice.begin();
    this.lineBudget = LINE_TEXTS_PER_FRAME;
    this.textOwed = false;
    this.paintPicture();
    this.cullUnlessCovered(cards);
    this.internalMostLineTexts = Math.max(
      this.internalMostLineTexts,
      LINE_TEXTS_PER_FRAME - this.lineBudget,
    );
    if (this.textOwed || this.pictures.pending || namesHidden) this.schedule();
    this.drawConnectors(cards);
    this.showLineLabels();
    this.drawOverlay();
    this.highlightNames();
    // The card layer draws people's cursors over its cards; the scene draws them otherwise.
    this.drawPeers(cards);
    this.app.render();
    // The chrome hears of the camera once a frame at most, however many events moved it.
    if (this.toldCamera !== this.internalCamera) {
      this.toldCamera = this.internalCamera;
      this.events.camera(this.internalCamera);
    }
    if (this.heightsChanged) {
      this.heightsChanged = false;
      this.events.measured?.();
    }
    // What is placed on the blocks as drawn follows a gesture's preview, once a frame.
    const told = this.toldPreview;
    if (told.preview !== this.preview || told.pending !== this.pending.size) {
      this.toldPreview = { preview: this.preview, pending: this.pending.size };
      this.events.previewed?.();
    }
    // The selection's rectangle follows the camera, so the app reads both of the same frame.
    this.reportSelection();
  }

  /**
   * Paints at most one board link preview this frame, and draws again the cards on the board
   * that were waiting for it; a card that has left the board is never asked for again.
   */
  protected paintPicture(): void {
    if (!this.pictures.pending) return;
    for (const id of this.pictures.paintNext()) {
      if (this.internalBlocks.has(id) && this.sprites.has(id)) this.dirty.add(id);
    }
  }

  /**
   * Tells the app where the selection is drawn on screen, when that changed this frame: the
   * selected blocks' union as the overlay drew it, raised over the names drawn above them.
   */
  protected override reportSelection(): void {
    const camera = this.internalCamera;
    // The selection line of an outset kind is part of the selection as drawn (ADR-0418, #1794).
    const line = this.selectionFacts().outset ? outsetOf(this.internalTheme) : 0;
    const frame = selectionScreenRect(
      this.selectionBounds,
      camera,
      this.nameTop(camera.zoom),
      line,
    );
    this.selectionReporter.report(frame);
  }

  /**
   * The highest board y a name drawn above a selected block reaches, or null when no selected
   * block shows one. Only the labeled blocks are walked when they are fewer than the selection.
   */
  protected nameTop(zoom: number): number | null {
    let top: number | null = null;
    const labeledFewer = this.labeled.size < this.internalSelection.length;
    for (const id of labeledFewer ? this.labeled.ids : this.internalSelection) {
      if (!this.selected.has(id) || !this.labeled.has(id)) continue;
      const block = this.internalBlocks.get(id);
      const rect = this.drawnRect(id);
      const label = block === undefined ? null : this.moduleOf(block.kind).drawing.nameLabel;
      // A name is drawn only on a block wide enough on screen, at one size at every zoom.
      if (rect === undefined || label === null || !(rect.w * zoom >= label.minimumWidth)) continue;
      const nameTop = rect.y - label.band / zoom;
      if (top === null || nameTop < top) top = nameTop;
    }
    return top;
  }

  /**
   * Culls again only when it could change something: the board, a gesture or the zoom
   * changed, or the screen left the area culled last time. A pan inside that area, which is
   * every pan when the whole board is on screen, costs nothing per block.
   */
  protected cullUnlessCovered(cards: boolean): void {
    const { width, height } = this.app.screen;
    const view = visibleRect(this.internalCamera, width, height);
    const last = this.culled;
    // Far out the sprites are not drawn, so the blocks they owe a drawing wait for the middle.
    const covered = last !== null && last.version === this.version &&
      last.zoom === this.internalCamera.zoom && last.cards === cards &&
      (this.farMode ? !this.farOwed : this.dirty.size === 0) && this.preview === null &&
      this.pending.size === 0 && view.x >= last.area.x && view.y >= last.area.y &&
      view.x + view.w <= last.area.x + last.area.w && view.y + view.h <= last.area.y + last.area.h;
    if (covered) {
      this.handCards(cards, this.visible, true);
      return;
    }
    const area = this.cull(cards);
    this.culled = {
      area,
      version: this.version,
      zoom: this.internalCamera.zoom,
      cards,
    };
  }

  protected cull(cards: boolean): Rect {
    const { width, height } = this.app.screen;
    const zoom = this.internalCamera.zoom;
    const area = visibleRect(
      {
        ...this.internalCamera,
        x: this.internalCamera.x - MARGIN / zoom,
        y: this.internalCamera.y - MARGIN / zoom,
      },
      width + MARGIN * 2,
      height + MARGIN * 2,
    );
    if (this.farMode) {
      this.cullFar(area);
      return area;
    }
    const visible = this.ghosts.within(this.index.query(area));
    this.lineWindow = { top: area.y, bottom: area.y + area.h };
    // Hide what left the screen, then draw what is on it, or hide it too for the card layer.
    for (const id of this.visible) {
      if (!visible.has(id)) {
        const sprite = this.sprites.get(id);
        if (sprite !== undefined) sprite.container.visible = false;
      }
    }
    if (cards) {
      // The scene keeps drawing a card until the layer has drawn it.
      const layer = this.cards;
      for (const id of visible) {
        if (layer?.shows?.(id) === false) {
          this.show(id);
          continue;
        }
        const sprite = this.sprites.get(id);
        if (sprite !== undefined) sprite.container.visible = false;
        // A card the layer draws is never shown by the scene, which is what clears a block's
        // mark; left marked it would hold the cull open on every frame after.
        else this.dirty.delete(id);
      }
    } else {
      for (const id of visible) this.show(id);
    }
    this.visible = visible;
    this.handCards(cards, visible);
    this.showNames(visible);
    return area;
  }

  /**
   * Far out (#159): shows the squares of the board meeting `area`, each drawn again when its
   * blocks changed since they were last checked, and the names and the edited card on screen,
   * without asking the index for every block in view.
   */
  protected cullFar(area: Rect): void {
    const owed = this.farTiles.show(area, this.farSource, this.internalTheme, this.farTouched);
    this.farTouched.clear();
    // Squares still to be drawn are drawn on the next frames, which cull again for them.
    this.farOwed = owed;
    if (owed) this.textOwed = true;
    // The labeled blocks come from their own grid, and the ones a gesture draws elsewhere are
    // added, so a zoom reads the frames near the screen rather than every frame (#1315).
    const moving = [this.preview?.keys() ?? [], this.pending.keys()];
    const named = this.labeled.drawnMeeting(area, moving, (id) => {
      return this.internalConcealed.has(id) ? undefined : this.drawnRect(id);
    });
    this.handCards(false, named);
    this.showNames(named);
  }

  /**
   * Draws the board far out, or stops: the squares replace every sprite, which stay as they are
   * for when the board is drawn up close again.
   */
  protected setFarMode(far: boolean): void {
    if (far === this.farMode) return;
    this.farMode = far;
    this.layers.frames.visible = !far;
    this.layers.cards.visible = !far;
    if (!far) this.farTiles.hide();
    this.culled = null;
  }

  /**
   * How block `id` is drawn far out, or null when it is not drawn in the squares: the card being
   * edited, which its editor draws, or a block no longer on the board.
   */
  protected override farBlock(id: string): FarBlock | null {
    const block = this.drawnBlock(id);
    const rect = this.paintedRect(id);
    if (block === undefined || rect === undefined || this.internalConcealed.has(id)) return null;
    const module = this.moduleOf(block.kind);
    const layer = module.rules.layer;
    if (id === this.internalEditing && layer === 1) return null;
    const clip = this.drawnClip(id);
    if (!showsAny(clip)) return null;
    const far = { block, rect, drawing: module.drawing, layer, stack: this.stacking(id) };
    return clip === null ? far : { ...far, clip };
  }

  /**
   * The blocks a gesture moves now or that wait for the board to confirm where it put them,
   * drawn far out over every square, in stacking order.
   */
  protected override movingFar(): readonly FarBlock[] {
    if (this.preview === null && this.pending.size === 0) return NOTHING;
    const ids = new Set([...this.preview?.keys() ?? [], ...this.pending.keys()]);
    const moving = [...ids].flatMap((id) => this.farBlock(id) ?? []);
    return moving.sort((one, other) => one.layer - other.layer || one.stack - other.stack);
  }

  /**
   * Draws the labels of the connectors on screen at their places along their lines (#67), or
   * none under LABEL_ZOOM, where they could not be read.
   */
  protected showLineLabels(): void {
    const { zoom } = this.internalCamera;
    if (!(zoom >= LABEL_ZOOM)) {
      this.lineLabels.show([]);
      return;
    }
    const { width, height } = this.app.screen;
    const placed: PlacedLabel[] = [];
    for (const id of this.lineGrid.inOrder(visibleRect(this.internalCamera, width, height))) {
      const connector = this.routes.connectors.get(id);
      const path = this.routes.paths.get(id);
      const labels = connector === undefined ? [] : this.labelsDrawn(id, labelsOf(connector));
      if (path === undefined || labels.length === 0) continue;
      placed.push(...placedLabels(id, path, labels));
    }
    this.lineLabels.show(placed);
  }

  /**
   * The labels of connector `id` as drawn: the one being dragged at its place (#108). A label let
   * go is drawn where it fell until the board holds it there, or no longer holds it.
   */
  protected labelsDrawn(id: string, labels: readonly ConnectorLabel[]): readonly ConnectorLabel[] {
    const move = this.labelMove;
    if (move === null || move.connector !== id) return labels;
    const held = labels.find((each) => each.id === move.label);
    if (move.sent && (held === undefined || held.position === move.position)) {
      this.labelMove = null;
      return labels;
    }
    return movedLabel(labels, move.label, move.position);
  }

  /**
   * Draws the names of the labeled blocks on screen, at one size whatever the zoom, leaving out
   * the block being edited, whose editor draws its name, and blocks too narrow on screen.
   */
  protected showNames(visible: ReadonlySet<string>): void {
    if (this.names.deferNames(visible)) return this.showing.remember(visible, NOTHING, NOTHING);
    const labels: DrawnLabel[] = [];
    const zoom = this.internalCamera.zoom;
    this.names.dragging(this.preview);
    // Walks the fewer of the labeled blocks and those on screen (#1315).
    for (const id of this.labeled.within(visible, this.names.highlighted())) {
      const block = this.internalBlocks.get(id);
      const rect = this.drawnRect(id);
      const label = block === undefined ? null : this.moduleOf(block.kind).drawing.nameLabel;
      if (block === undefined || rect === undefined || label === null) continue;
      if (hiddenAtRest(label, this.names.highlighted().has(id))) continue;
      const marks = this.headerMarks.of(id);
      const total = this.totals.get(id);
      const shown = shownLabel(
        id,
        label,
        block,
        rect,
        zoom,
        id === this.internalEditing,
        marks,
        total,
      );
      if (shown !== null) labels.push(shown);
    }
    const bodies = (own: DrawnLabel, pill: Rect) =>
      this.bodies.meets(own, pill, this.version, this.internalCamera.zoom);
    const capped = this.names.capped(labels);
    const named = resolveNeighbors(capped, this.internalCamera, this.names.highlighted(), bodies);
    this.showing.remember(visible, capped, named);
    this.names.show(named);
  }

  /**
   * Tells the card layer what is on screen, and once more with nothing when it stops drawing.
   * Inside the area culled last (`covered`) with nothing changed since, the cards handed last
   * go again as they are, with no card made or sorted.
   */
  protected handCards(cards: boolean, visible: ReadonlySet<string>, covered = false): void {
    if (this.cards === null) return;
    const editing = this.editedCard();
    // With nothing to draw and nothing drawn, the layer is not told again every frame.
    if (!cards && !this.cardsShown && editing === null && !this.editingHanded) return;
    this.cardsShown = cards;
    this.editingHanded = editing !== null;
    const last = this.handedList;
    if (cards && covered && last !== null && last.version === this.version) {
      this.cards.update({
        camera: this.internalCamera,
        cards: last.cards,
        editing,
        viewport: this.app.screen,
      });
      return;
    }
    const drawn = cards ? this.cardsOnScreen(visible) : { cards: [], stacks: [] };
    if (!cards) this.handed = new Map();
    this.handedList = cards
      ? {
        version: this.version,
        cards: drawn.cards,
        ids: drawn.cards.map((card) => card.block.id),
        stacks: drawn.stacks,
      }
      : null;
    this.cards.update({
      camera: this.internalCamera,
      cards: drawn.cards,
      editing,
      viewport: this.app.screen,
    });
  }

  /**
   * The card of the block being edited, wherever it is and at any zoom: the one handed last
   * frame while nothing about it changed.
   */
  protected editedCard(): DrawnCard | null {
    const id = this.internalEditing;
    const block = id === null ? undefined : this.drawnBlock(id);
    const rect = id === null ? undefined : this.drawnRect(id);
    if (id === null || block === undefined || rect === undefined) return null;
    const next = {
      block,
      rect,
      results: this.results.get(id) ?? NOTHING,
      ...this.totalOf(id),
      // The set answers at once, however much is selected (#1316).
      selected: this.selected.has(id),
      ...this.previewLook(id),
    };
    this.editingCard = reuseCard(this.editingCard ?? undefined, next);
    return this.editingCard;
  }

  /**
   * The note's Total for its card, or nothing when it has none.
   */
  protected override totalOf(id: string): { total?: string } {
    const total = this.totals.get(id);
    return total === undefined ? {} : { total };
  }

  /**
   * How a gesture shows a card beyond its box: scaled whole, or with its width fixed, while a
   * text block's handle is dragged and until the board answers (ADR-0079).
   */
  protected previewLook(id: string): { scale?: number; fixesWidth?: boolean } {
    const preview = this.preview?.get(id) ?? this.pending.get(id);
    if (preview === undefined) return {};
    return {
      ...(preview.scale === undefined ? {} : { scale: preview.scale }),
      ...(preview.fixesWidth === true ? { fixesWidth: true } : {}),
    };
  }

  /**
   * The cards on screen in stacking order, each the one handed last frame when unchanged, and
   * where each stacks. Each card's stacking key is read once, before sorting.
   */
  protected cardsOnScreen(
    visible: ReadonlySet<string>,
  ): { readonly cards: DrawnCard[]; readonly stacks: number[] } {
    const handed = new Map<string, DrawnCard>();
    const keyed: { readonly card: DrawnCard; readonly key: number }[] = [];
    const selected = this.selected;
    for (const id of visible) {
      const block = this.drawnBlock(id);
      const rect = this.paintedRect(id);
      // The card being edited goes in its own slot, never in the sorted list; a hidden block is
      // drawn by no layer.
      if (block === undefined || rect === undefined || id === this.internalEditing) continue;
      if (this.internalConcealed.has(id) && !this.ghosts.has(id)) continue;
      const clip = this.drawnClip(id);
      if (!showsAny(clip)) continue;
      const card = reuseCard(this.handed.get(id), {
        block,
        rect,
        results: this.results.get(id) ?? NOTHING,
        ...this.totalOf(id),
        selected: selected.has(id),
        ...(this.unseen.has(id) ? { activity: true } : {}),
        ...this.previewLook(id),
        ...(this.eraseFades.has(id) || dimmedByFind(this.internalHighlighted, this.found, id)
          ? { dimmed: true }
          : {}),
        enter: this.ghosts.lookOf(
          id,
          performance.now(),
          this.canvasMotion,
          this.enters.lookOf(id, performance.now(), this.canvasMotion.enter) ??
            this.pickUps.look(id, performance.now(), this.canvasMotion),
        ),
        ...(clip === null ? {} : { clip }),
      });
      handed.set(id, card);
      keyed.push({ card, key: this.stacking(id) });
    }
    this.handed = handed;
    keyed.sort((one, other) => one.key - other.key);
    return { cards: keyed.map((entry) => entry.card), stacks: keyed.map((entry) => entry.key) };
  }

  /**
   * Where a block stacks: containers under cards, each in the index's order, and the blocks being
   * dragged over everything else in their layer, so a dragged card never slides under another.
   */
  protected stacking(id: string): number {
    const lifted = this.preview?.has(id) === true ? LIFTED : 0;
    return (this.index.stack(id) ?? this.ghosts.stackOf(id) ?? 0) + lifted;
  }

  /**
   * Keeps a block a frame hides undrawn (#128); true when it is one.
   */
  protected override hideIfConcealed(id: string): boolean {
    if (!this.internalConcealed.has(id) || this.ghosts.has(id)) return false;
    const sprite = this.sprites.get(id);
    if (sprite !== undefined) sprite.container.visible = false;
    this.dirty.delete(id);
    return true;
  }

  /**
   * How opaque a block is drawn: a card being edited not at all, since its editor draws it (hiding
   * it by alpha keeps Pixi from rebuilding the render group, which a change to `visible` would), a
   * drawing the eraser has marked faint (#201), and every other block whole.
   */
  protected alphaOf(id: string, block: SceneBlock): number {
    if (id === this.internalEditing && this.internalLayerOf(block) === 1) return 0;
    const entering = this.enters.lookOf(id, performance.now(), this.canvasMotion.enter)?.alpha ??
      1;
    const dim = marksIn(this.internalTheme).dimUnmatched;
    const found = dimmedByFind(this.internalHighlighted, this.found, id);
    const ghost = this.ghosts.alphaOf(id, performance.now(), this.canvasMotion);
    return this.eraseFades.alphaOf(id, found, performance.now(), dim, this.canvasMotion) *
      entering * ghost;
  }

  /**
   * Shows one block, drawing it if it changed since it was last drawn.
   */
  protected show(id: string): void {
    if (this.hideIfConcealed(id)) return;
    // A zoom that brings hundreds of blocks into the middle form for the first time makes their
    // sprites as many as the frame's slice allows (FORM_SLICE_MS), the rest on later frames.
    const isNew = !this.sprites.has(id);
    if (isNew && this.slice.expired()) {
      this.textOwed = true;
      this.dirty.add(id);
      return;
    }
    if (isNew) this.slice.charge(NEW_SPRITE_MS);
    const sprite = this.spriteOf(id);
    const block = this.internalBlocks.get(id) ?? this.departed.get(id);
    if (sprite === undefined || block === undefined) return;
    // A block being dragged or just dropped is drawn where the gesture put it, and on top; inside
    // a clipping frame, only the part inside it (#134).
    const clip = this.drawnClip(id);
    sprite.container.visible = showsAny(clip);
    sprite.clipTo(clip, this.paintedRect(id) ?? block, this.rotationOf(id));
    const alpha = this.alphaOf(id, block);
    if (sprite.container.alpha !== alpha) sprite.container.alpha = alpha;
    const stacking = this.stacking(id);
    if (sprite.container.zIndex !== stacking) sprite.container.zIndex = stacking;
    const preview = this.preview?.get(id) ?? this.pending.get(id);
    const shown = this.drawnBlock(id) ?? block;
    const rect = this.paintedRect(id);
    const form = this.formOf(sprite, shown, rect?.h ?? block.h);
    if (preview === undefined && !this.dirty.has(id) && form === sprite.drawnForm) {
      // Lines the window now reaches are built, a few a frame, without drawing the block again.
      if (sprite.owesLines(this.lineWindow) && this.buildLines(sprite)) {
        this.dirty.add(id);
      }
      return;
    }
    // A zoom across a form's threshold changes the blocks the slice allows; the rest keep the form
    // they had until a later frame.
    if (preview === undefined && !this.dirty.has(id) && this.slice.expired()) {
      this.dirty.add(id);
      this.textOwed = true;
      return;
    }
    // A card changing height is drawn as a collapsed one that tall (#771).
    const folding = this.cardFolds.has(id);
    const drawn = folding ? { ...shown, ...rect, collapsed: true } : { ...shown, ...rect };
    const results = this.results.get(id) ?? NOTHING;
    const look = this.textLookOf(sprite, drawn, results, form);
    sprite.draw(drawn, results, this.internalTheme, look.showText, look.far, look.bars, folding);
    sprite.drawnForm = look;
    this.pickUps.apply(sprite, id, rect ?? block, performance.now(), this.canvasMotion);
    const linesOwed = look.showText && this.buildLines(sprite);
    const owed = look !== form || linesOwed;
    if (owed) this.textOwed = true;
    if (preview !== undefined || owed) this.dirty.add(id);
    else this.dirty.delete(id);
  }

  /**
   * The form to draw `drawn` in: `form`, or bars in place of its text when the frame has drawn
   * the text of enough blocks. Text is the costly part: a frame draws the text of a few blocks, and
   * the rest show it as bars until a later frame, so zooming across the text level never stalls.
   */
  protected textLookOf(
    sprite: BlockSprite,
    drawn: SceneBlock,
    results: readonly LineResult[],
    form: typeof FAR_DRAWING | typeof BARS_DRAWING | typeof GLYPHS_DRAWING,
  ): typeof FAR_DRAWING | typeof BARS_DRAWING | typeof GLYPHS_DRAWING {
    if (!form.showText || !sprite.changes(drawn, results, this.internalTheme, true, false, false)) {
      return form;
    }
    // A block's text costs up to a millisecond, so the clock is read for each.
    if (this.slice.spent()) return BARS_DRAWING;
    return form;
  }

  /**
   * How a block `height` board units high is drawn at the zoom now (levelOfDetail.ts): far, or its
   * text as bars or as glyphs, each switched with hysteresis from how it was drawn before. A
   * block the card layer would draw but has not yet is drawn as a middle block.
   */
  protected formOf(
    sprite: BlockSprite,
    block: SceneBlock,
    height: number,
  ): typeof FAR_DRAWING | typeof BARS_DRAWING | typeof GLYPHS_DRAWING {
    const zoom = this.internalCamera.zoom;
    const form = blockForm(height * zoom, zoom, sprite.form);
    sprite.form = form;
    if (form === "far") return FAR_DRAWING;
    const text = textForm(sprite.bodySize(block, this.internalTheme) * zoom, sprite.textForm);
    sprite.textForm = text;
    return text === "glyphs" ? GLYPHS_DRAWING : BARS_DRAWING;
  }

  /**
   * Builds the lines of a sprite's text in the window, out of what this frame has left; true
   * when some are still to be built on a later frame.
   */
  protected buildLines(sprite: BlockSprite): boolean {
    const room = this.slice.spent() ? 0 : this.lineBudget;
    this.lineBudget -= this.slice.chargeTexts(sprite.drawLines(this.lineWindow, room));
    const owed = sprite.owesLines(this.lineWindow);
    if (owed) this.textOwed = true;
    return owed;
  }

  /**
   * A block's sprite, made the first time the block is seen.
   */
  protected spriteOf(id: string): BlockSprite | undefined {
    const existing = this.sprites.get(id);
    if (existing !== undefined) return existing;
    const block = this.internalBlocks.get(id);
    if (block === undefined) return undefined;
    const module = this.moduleOf(block.kind);
    const sprite = new BlockSprite(
      block,
      module.drawing,
      this.internalTheme,
      this.pictures,
      (picture) => this.fades.alphaOf(picture, performance.now()),
    );
    this.sprites.set(id, sprite);
    const layer = module.rules.layer === 0 ? this.layers.frames : this.layers.cards;
    layer.addChild(sprite.container);
    this.dirty.add(id);
    return sprite;
  }

  /**
   * Where block `id` is painted: its drawn rectangle, or where a removed block fading out last was.
   * Only painting reads this; hit tests, gestures and bounds read `#drawnRect`.
   */
  protected paintedRect(id: string): Rect | undefined {
    const rect = this.drawnRect(id);
    if (rect !== undefined) return rect;
    const departed = this.departed.get(id);
    return departed === undefined ? undefined : this.rectOf(departed);
  }

  /**
   * The rectangle a block is drawn in now, a dragged block where the drag has it.
   */
  protected override drawnRect(id: string): Rect | undefined {
    const block = this.internalBlocks.get(id);
    if (block === undefined) return undefined;
    const preview = this.preview?.get(id) ?? this.pending.get(id);
    // A block scaled whole is drawn at the box the gesture scaled, its measured size included.
    if (preview !== undefined && preview.scale !== undefined) {
      return { x: preview.x, y: preview.y, w: preview.w, h: preview.h };
    }
    if (preview === undefined) return this.rectOf(block);
    // A dragged handle sets the width, whatever width the card was drawn at before.
    return { ...this.rectOf({ ...block, ...preview }), w: preview.w };
  }
}
