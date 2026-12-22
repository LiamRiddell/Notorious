/**
 * @module
 *
 * The board scene's loading and clipping of blocks.
 */
import type { KindModule } from "../sceneParties.ts";
import { stackingOf } from "../sceneHelpers.ts";
import {
  type AreaMode,
  type ConnectorPath,
  type LassoLoop,
  resolveStyle,
  turnedBounds,
} from "@notorious/model/blocks";
import { hidesContents } from "@notorious/model/blocks";
import type { Grip } from "../blocks/drawing.ts";
import { type BlockRules, keepingRatio, rulesOf } from "../blocks/rules.ts";
import { type SceneBlock } from "../blockSprite/spriteTypes.ts";
import { renderedRect } from "../renderedRect.ts";
import { drawnHeight } from "../cardLayer.ts";
import { type SceneConnector } from "../sceneConnector.ts";
import { loadOrder } from "../loadOrder.ts";
import { type StageListener } from "../stagedBlocks.ts";
import { picturesFade } from "../pictureFades.ts";
import { type Rect } from "../camera.ts";
import { pathInLoop } from "../connectorHits.ts";
import { concealedBy } from "../hiddenContent.ts";
import { type SceneLayer } from "../sceneLayers.ts";
import { encloses, intersection, NO_ROOM } from "../frameClip.ts";
import { clipPath, clipRectsOf } from "../connectorClip.ts";
import { sceneMotion } from "../canvasMotion.ts";
import { type LassoTaken, type TypeScale } from "../sceneInput.ts";
import { type MarqueeCandidate, marqueeHits } from "../selectionGeometry.ts";
import { BoardSceneState } from "./sceneState.ts";

/**
 * The board scene's loading: creating sprites, setting layers, concealing and clipping blocks and indexing them.
 */
export abstract class BoardSceneLoading extends BoardSceneState {
  abstract apply(patch: {
    readonly blocks: readonly SceneBlock[];
    readonly removed: readonly string[];
    readonly connectors: readonly SceneConnector[];
    readonly disconnected: readonly string[];
    readonly layers?: readonly SceneLayer[] | undefined;
    /**
     * The blocks someone else changed (ADR-0166): a collapsed one shows the activity dot.
     */
    readonly changedByOthers?: readonly string[] | undefined;
  }): void;
  protected abstract candidates(area: Rect): Iterable<MarqueeCandidate>;
  protected abstract clearFades(): void;
  protected abstract connectorsIn(area: Rect, mode?: AreaMode): string[];
  protected abstract hideIfConcealed(id: string): boolean;
  abstract holdsBlocks(id: string): boolean;
  abstract locked(id: string): boolean;
  protected abstract rotationOf(id: string): number | undefined;
  abstract selectableOf(id: string, within?: string | null): string;
  abstract setSelection(ids: readonly string[]): void;
  protected abstract trackFlow(id: string): void;
  protected abstract turningNow(): boolean;

  /**
   * A kind's drawing and rules, resolved from the registries the first time its name is met.
   * A name that is no kind resolves to the fallback, once like any other.
   */
  protected override moduleOf(kind: string): KindModule {
    const known = this.modulesByKind.get(kind);
    if (known !== undefined) return known;
    const drawing = this.drawings(kind);
    const rules = rulesOf(this.definitions(kind), drawing);
    const module = { drawing, rules };
    this.modulesByKind.set(kind, module);
    if (rules.grip !== null) this.widenReach(rules.grip);
    return module;
  }

  /**
   * Widens the reach hit tests look past a block to cover a grip.
   */
  protected widenReach(grip: Grip): void {
    const reach = this.reach;
    const edge = Number.isFinite(grip.edge) ? Math.max(0, grip.edge) : 0;
    reach.above = Math.max(reach.above, grip.above, edge);
    reach.below = Math.max(reach.below, grip.below, edge);
    reach.left = Math.max(reach.left, grip.left, edge);
    reach.right = Math.max(reach.right, grip.right, edge);
  }

  /**
   * A block's type size and the sizes its kind takes, for a block whose corners scale its type
   * (a text block, ADR-0079); undefined for any other.
   */
  protected typeScale(id: string): TypeScale | undefined {
    const block = this.internalBlocks.get(id);
    const definition = block === undefined ? undefined : this.definitions(block.kind);
    const declared = definition?.style.fontSize;
    if (block === undefined || definition === undefined || declared === undefined) return;
    const size = resolveStyle(definition, block.style).fontSize;
    if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) return undefined;
    return { size, smallest: declared.minimum, largest: declared.maximum };
  }

  /**
   * The rules of a block on the board, or undefined when there is no such block.
   */
  protected override rulesOf(id: string): BlockRules | undefined {
    const block = this.internalBlocks.get(id);
    if (block === undefined) return undefined;
    const module = this.moduleOf(block.kind);
    // A link card shown as an embed keeps 16:9 when resized (#182, ADR-0270).
    return module.drawing.keepsRatio?.(block) === true ? keepingRatio(module.rules) : module.rules;
  }

  /**
   * The layer a block sits in, so containers are always under cards.
   */
  protected internalLayerOf(block: SceneBlock): number {
    return this.moduleOf(block.kind).rules.layer;
  }

  /**
   * The place from the bottom of the board layer block `id` is on (ADR-0134): its outermost
   * holder's layer, 0 on a board with only Default.
   */
  protected levelOf(id: string): number {
    return this.boardLayers.levelOf(id, this.blockOf);
  }

  /**
   * The board layer a connector draws on (ADR-0134): the higher of the layers of the blocks it
   * ends on, so a line stays over what it joins; the bottom one for a line between two points.
   */
  protected connectorLevel(connector: SceneConnector): number {
    if (!this.boardLayers.layered) return 0;
    let level = 0;
    for (const end of [connector.from, connector.to]) {
      if (typeof end === "string") level = Math.max(level, this.levelOf(end));
    }
    return level;
  }

  /**
   * The block's rectangle as drawn, a collapsed card being only its header. A kind whose stored
   * height is a minimum (a note, ADR-0087) is drawn at that height or its content's, whichever
   * is larger; any other measured card at the height its card was drawn.
   */
  protected rectOf(block: SceneBlock): Rect {
    return renderedRect(block, {
      height: this.measured.get(block.id),
      width: this.measuredWidths.get(block.id),
      growsWithContent: this.moduleOf(block.kind).rules.resize === "grows-with-content",
    });
  }

  /**
   * The height a block's content needs, as its card last drew it, for a kind whose stored height
   * is a minimum (ADR-0087); undefined for any other kind or a card never drawn.
   */
  contentHeight(id: string): number | undefined {
    const block = this.internalBlocks.get(id);
    if (block === undefined || block.collapsed) return undefined;
    if (this.rulesOf(id)?.resize !== "grows-with-content") return undefined;
    return this.measured.get(id);
  }

  /**
   * The height the card layer drew a card at, so the card is hit, outlined and joined where
   * it is seen. Only the drawing changes; the block keeps its own height.
   */
  setDrawnHeight(id: string, height: number): void {
    this.setDrawnSize(id, height);
  }

  /**
   * The height, and for a card as wide as its text the width, the card layer drew a card at, so
   * the card is hit, outlined and joined where it is seen. Only the drawing changes; the block
   * keeps its own size.
   */
  setDrawnSize(id: string, height: number, width?: number): void {
    const h = drawnHeight(height);
    const w = width === undefined ? undefined : drawnHeight(width);
    const block = this.internalBlocks.get(id);
    if (h === undefined || block === undefined) return;
    const sameWidth = this.measuredWidths.get(id) === w;
    if (this.measured.get(id) === h && sameWidth) return;
    this.measured.set(id, h);
    // A card that stops saying its width (a text block given a fixed width) is as wide as its
    // block again.
    if (w === undefined) this.measuredWidths.delete(id);
    else this.measuredWidths.set(id, w);
    // Typing grows the edited card line by line; the minimap hears of it when the edit ends.
    if (id !== this.internalEditing) this.heightsChanged = true;
    this.indexPut(id);
    this.farTouched.add(id);
    this.linesBlocks.add(id);
    // The card being edited is handed over every frame anyway, so a line typed into it culls
    // nothing again and draws no other card.
    if (id !== this.internalEditing) this.version++;
    this.schedule();
  }

  /**
   * The block edited where it sits, or null: the card layer is handed its card every frame at
   * any zoom, on screen or not, and the scene hides its own drawing of a card (a container's
   * stays, under the name its editor covers). The selection keeps its outline and loses its
   * handles while an edit is open.
   */
  setEditing(id: string | null): void {
    if (id === this.internalEditing) return;
    for (const changed of [this.internalEditing, id]) if (changed !== null) this.touch(changed);
    // The card that was edited may have grown while it was.
    if (this.internalEditing !== null) this.heightsChanged = true;
    this.internalEditing = id;
    this.editingCard = null;
    this.version++;
    this.schedule();
  }

  /**
   * The block edited where it sits, or null.
   */
  get editing(): string | null {
    return this.internalEditing;
  }

  /**
   * Replaces everything with the whole board.
   */
  load(
    blocks: readonly SceneBlock[],
    connectors: readonly SceneConnector[],
    layers: readonly SceneLayer[] = [],
  ): void {
    // A whole board replaces everything drawn ahead of the core and any gesture on the old one.
    this.input.cancel();
    this.staged.clear();
    this.waiting.clear();
    this.fades.clear();
    this.pending.clear();
    this.glides.clear();
    this.clearFades();
    this.cardFolds.clear();
    this.peek.close();
    this.unseen.clear();
    this.styled.clear();
    this.shownStyled.clear();
    this.preview = null;
    this.copyPreview = null;
    for (const sprite of this.sprites.values()) sprite.destroy();
    this.sprites.clear();
    this.farTiles.clear();
    this.farTouched.clear();
    this.measured.clear();
    this.measuredWidths.clear();
    this.handed.clear();
    this.index.clear();
    this.burial.clear();
    this.lineGrid.clear();
    this.widestLine = 0;
    this.summaries.clear();
    this.internalJumps.clear();
    this.internalBlocks.clear();
    this.routes.load(connectors);
    this.linePreviews.clear();
    this.flowing.clear();
    this.jumpers.clear();
    for (const connector of connectors) this.trackFlow(connector.id);
    this.thinnestStale = true;
    this.visible.clear();
    this.labeled.clear();
    this.children.clear();
    this.internalFrames.clear();
    this.marks.clear();
    this.reactionHover = null;
    this.hiddenFrames.clear();
    this.folds.clear();
    this.boardLayers.set(layers);
    this.internalConcealed = new Set();
    this.concealDirty = this.boardLayers.anyHidden;
    this.clipFrames.clear();
    this.clipDirty.clear();
    for (const block of blocks) this.putBlock(block);
    this.syncConcealed();
    this.syncClips();
    this.internalConnectorSelection = this.internalConnectorSelection.filter((id) =>
      this.routes.connectors.has(id)
    );
    this.linesDirty = true;
    this.version++;
    this.schedule();
  }

  /**
   * Loads a board for a view (#160, ADR-0253): the blocks that meet `view`, and the frames that
   * hold them, are drawn at once, and every other block follows a slice a frame, nearest the
   * middle of the view first. `listener` hears how many blocks are on the board out of how many
   * there are, and is let go of after the last. With no view the whole board loads at once. A
   * block that waits is not on the board: it cannot be hit, selected or edited until it arrives,
   * and a patch about it arrives in its place.
   */
  loadStaged(
    blocks: readonly SceneBlock[],
    connectors: readonly SceneConnector[],
    layers: readonly SceneLayer[],
    view: Rect | null,
    listener: StageListener,
  ): void {
    const { first, rest } = loadOrder(blocks, view);
    this.load(first, connectors, layers);
    this.staged.start(rest, blocks.length, listener);
    this.waiting.start(rest);
    if (rest.length > 0) this.schedule();
  }

  /**
   * Whether the reader asks for reduced motion, so nothing eases in.
   */
  /**
   * Works out the motion the frame loop runs on from the motion policy (ADR-0412).
   */
  protected override readMotion(): void {
    this.canvasMotion = sceneMotion();
  }

  protected still(): boolean {
    return this.canvasMotion.reduced;
  }

  /**
   * Draws each fading picture one frame further, and the picture that is whole once more; whether
   * any still fade (#160, ADR-0265).
   */
  protected stepFades(): boolean {
    const { fading, done } = this.fades.step(performance.now());
    for (const id of fading) this.touch(id);
    for (const id of done) this.touch(id);
    this.version++;
    return this.fades.size > 0;
  }

  /**
   * Puts the next slice of waiting blocks on the board, as a patch of new blocks would, and draws
   * the next chunks of tiles for the blocks still waiting.
   */
  protected stageNext(): void {
    if (this.waiting.step()) this.schedule();
    const slice = this.staged.take();
    if (slice.length === 0) return;
    this.apply({ blocks: slice, removed: [], connectors: [], disconnected: [] });
    this.staged.report();
  }

  protected putBlock(given: SceneBlock): void {
    // Equal styles share one object, so a block whose style did not change is not drawn again.
    const style = this.styles.intern(given.style);
    const block = style === given.style ? given : { ...given, style };
    // A sprite draws with the drawing of the kind it was made for; a block that comes back as
    // another kind gets a new sprite when it is next seen.
    const sprite = this.sprites.get(block.id);
    if (sprite !== undefined && this.internalBlocks.get(block.id)?.kind !== block.kind) {
      sprite.destroy();
      this.sprites.delete(block.id);
    }
    const before = this.internalBlocks.get(block.id);
    // A picture that arrives for an image on the board fades in over its placeholder (#160).
    if (before !== undefined && picturesFade(before.picture, block.picture) && !this.still()) {
      this.fades.start(block.id, performance.now());
    }
    // A turn shown ahead of the core ends when the block arrives turned to it (#97).
    const turning = this.turning.get(block.id);
    if (turning !== undefined && (block.rotation ?? 0) === turning && !this.turningNow()) {
      this.turning.delete(block.id);
    }
    this.adopt(block.id, before?.parent ?? null, block.parent);
    this.internalBlocks.set(block.id, block);
    if (this.rulesOf(block.id)?.canContain === true) this.internalFrames.add(block.id);
    else this.internalFrames.delete(block.id);
    this.noteHiding(block, before);
    if (this.folds.note(block, before)) this.concealDirty = true;
    this.noteClipping(block, before);
    // Marked labeled first, so the index puts the block in the labeled grid too (#1315).
    this.labeled.mark(block.id, this.moduleOf(block.kind).drawing.nameLabel !== null);
    this.indexPut(block.id);
    this.noteLayer(block, before);
    this.marks.note(block);
    this.touch(block.id);
  }

  /**
   * Follows a block that arrived onto another board layer (ADR-0134): named another layer, or put
   * in or taken out of a frame or a group, on a board with layers. What it holds is on its layer
   * too, so it all stacks again, and what is hidden is worked out again while a layer is hidden.
   */
  protected noteLayer(block: SceneBlock, before: SceneBlock | undefined): void {
    if (!this.boardLayers.layered) return;
    const moved = before === undefined || before.parent !== block.parent ||
      before.layer !== block.layer;
    if (!moved) return;
    if (this.boardLayers.anyHidden) this.concealDirty = true;
    if ((this.children.get(block.id)?.size ?? 0) === 0) return;
    for (const id of concealedBy([block.id], (one) => this.children.get(one))) {
      this.indexPut(id);
      this.touch(id);
      this.linesBlocks.add(id);
    }
  }

  /**
   * Takes the board's layers, bottom up (ADR-0134), when they change: every block stacks again
   * when their order did, and what is hidden is worked out again when which are hidden did.
   */
  setLayers(layers: readonly SceneLayer[]): void {
    const changes = this.boardLayers.set(layers);
    if (changes.order) {
      for (const id of this.internalBlocks.keys()) {
        this.indexPut(id);
        this.touch(id);
      }
      this.linesDirty = true;
      this.culled = null;
    }
    if (changes.hidden) this.concealDirty = true;
    this.syncConcealed();
    if (!changes.order && !changes.hidden && !changes.locked) return;
    this.version++;
    this.schedule();
  }

  /**
   * Notes whether a block that arrived hides what it holds, and whether what is hidden must be
   * worked out again: a frame hidden or shown, or a block moved between frames while some frame
   * hides its contents.
   */
  protected noteHiding(block: SceneBlock, before: SceneBlock | undefined): void {
    const hides = hidesContents(block, this.rulesOf(block.id)?.canContain === true);
    if (hides !== this.hiddenFrames.has(block.id)) {
      if (hides) this.hiddenFrames.add(block.id);
      else this.hiddenFrames.delete(block.id);
      this.concealDirty = true;
    }
    if (this.hiddenFrames.size > 0 && (before?.parent ?? null) !== block.parent) {
      this.concealDirty = true;
    }
  }

  /**
   * Works out again which blocks a hidden frame holds, at any depth, and which are on a hidden
   * layer (ADR-0134), when something changed what is hidden: a block hidden now leaves the spatial
   * index and the selection and is drawn again (as nothing), one shown again goes back in the
   * index, and the connectors are routed again.
   * A gesture moving a block that was just hidden stops, and the app is told.
   */
  protected syncConcealed(): void {
    if (!this.concealDirty) return;
    this.concealDirty = false;
    const next = concealedBy(this.hiddenFrames, (id) => this.children.get(id));
    const framed = new Set(next);
    const now = performance.now();
    // A block on a hidden layer is hidden with everything it holds, which is on its layer too.
    if (this.boardLayers.anyHidden) {
      for (const id of this.internalBlocks.keys()) {
        if (this.boardLayers.hides(id, this.blockOf)) next.add(id);
      }
    }
    // What the folds put away (ADR-0139), read from the flows, with what those blocks hold.
    this.foldedAway = this.folds.hidden(this.routes.connectors.values(), this.internalBlocks);
    for (const id of this.foldedAway) next.add(id);
    const before = this.internalConcealed;
    this.internalConcealed = next;
    let changed = false;
    // Blocks shown again go back in the index; blocks hidden now leave it and every layer.
    const framedBefore = this.framed;
    this.framed = framed;
    const shown: string[] = [];
    const hidden: string[] = [];
    for (const id of before) {
      if (next.has(id)) continue;
      changed = true;
      if (!this.internalBlocks.has(id)) continue; // removed, fading out or gone: never shown again
      this.indexPut(id);
      this.touch(id);
      // What a frame shows again fades in over it (#2478).
      if (framedBefore.has(id) || this.ghosts.has(id)) shown.push(id);
    }
    for (const id of next) {
      if (before.has(id)) continue;
      changed = true;
      // What a frame hides and had drawn fades out over its cover, drawn but no longer indexed;
      // a block never drawn (a board opening, one arriving in a hidden frame) is hidden at once.
      if (framed.has(id) && this.visible.has(id)) {
        this.ghosts.remember(id, this.index.stack(id));
        hidden.push(id);
      } else this.hideIfConcealed(id);
      this.index.delete(id);
      this.burial.cardChanged(id, undefined);
      this.visible.delete(id);
      this.touch(id);
    }
    this.ghosts.change(shown, hidden, now, this.canvasMotion, (id) => this.hideIfConcealed(id));
    // What is hidden changed: the lines are routed again and the selection and gesture checked.
    if (!changed) return;
    this.linesDirty = true;
    this.culled = null;
    this.version++;
    this.leaveHidden(next);
  }

  /**
   * Takes blocks just hidden out of the selection, telling the app, and stops a gesture moving
   * or resizing one of them, telling the app why (#128).
   */
  protected leaveHidden(hidden: ReadonlySet<string>): void {
    // A block the gesture carries inside a frame it moves goes on; one it drags itself stops it.
    const preview = this.preview;
    const dragged = preview !== null && [...preview.keys()].some((id) => {
      const parent = this.internalBlocks.get(id)?.parent ?? null;
      return hidden.has(id) && (parent === null || !preview.has(parent));
    });
    if (dragged && this.input.cancel()) this.events.contentHidden?.();
    if (!this.internalSelection.some((id) => hidden.has(id))) return;
    this.setSelection(this.internalSelection.filter((id) => !hidden.has(id)));
    this.events.select(this.internalSelection);
  }

  /**
   * Whether a block is inside a frame that hides what it holds (#128): it is drawn by nothing and
   * no press, marquee or Select all takes it, though it is still on the board for agents, search
   * and export.
   */
  concealed(id: string): boolean {
    return this.internalConcealed.has(id);
  }

  /**
   * What a marquee over the board rectangle `area` takes in `mode`, exactly as the pointer's
   * marquee does (#162): the blocks by their drawn boxes and kinds' rules, never one locked in
   * place or hidden by a frame, then the connectors. `board.selection.area` reads it on the page.
   */
  areaHits(area: Rect, mode: AreaMode): string[] {
    // A member taken selects its outermost group (ADR-0126), once.
    const taken = marqueeHits(area, this.candidates(area), mode).map((id) => this.selectableOf(id));
    const blocks = [...new Set(taken)].filter((id) => !this.locked(id));
    return [...blocks, ...this.connectorsIn(area, mode)];
  }

  /**
   * What a lasso's loop holds whole, exactly as the pointer's lasso takes it (#169): the blocks by
   * their drawn boxes, then the connectors. `board.selection.lasso` reads it on the page.
   */
  lassoHits(loop: LassoLoop): string[] {
    const { blocks, connectors } = this.lassoTaken(loop);
    return [...blocks, ...connectors];
  }

  /**
   * What a lasso's loop holds whole (#169): each block it holds by its drawn box, a turned one by
   * its turned corners, as the group it is in (ADR-0126), never one locked in place or hidden by
   * a frame; and each connector whose whole drawn path it holds.
   */
  protected lassoTaken(loop: LassoLoop): LassoTaken {
    const taken: string[] = [];
    for (const candidate of this.candidates(loop.bounds)) {
      if (loop.holds(candidate.rect)) taken.push(this.selectableOf(candidate.id));
    }
    const blocks = [...new Set(taken)].filter((id) => !this.locked(id));
    const connectors: string[] = [];
    for (const [id, path] of this.routes.paths) if (pathInLoop(path, loop)) connectors.push(id);
    return { blocks, connectors };
  }

  /**
   * Puts a block in the spatial index by the part of it that shows: none for a block a frame
   * hides (#128) or one wholly outside a frame clipping it (#134), the part inside the clipping
   * frames around it, or its whole rectangle.
   */
  protected indexPut(id: string): void {
    const block = this.internalBlocks.get(id);
    if (block === undefined) return;
    const drawn = this.rectOf(block);
    // A labeled block is found far out by where it is drawn, hidden or clipped or not (#1315).
    if (this.labeled.has(id)) this.labeled.place(id, drawn);
    // A group draws nothing and is never hit; its members are what show (ADR-0126).
    if (this.moduleOf(block.kind).rules.gathers) {
      this.index.delete(id);
      this.burial.cardChanged(id, undefined);
      return;
    }
    // A turned block (ADR-0104) is indexed by the upright box around it; a press checks its turn.
    const rect = turnedBounds(drawn, block.rotation);
    const clip = this.clipFrames.size === 0 ? null : this.clipOf(id, (frame) => {
      const held = this.internalBlocks.get(frame);
      return held === undefined ? undefined : this.rectOf(held);
    });
    const shown = clip === null ? rect : intersection(rect, clip);
    if (this.internalConcealed.has(id) || shown === null) this.index.delete(id);
    else {this.index.set(
        id,
        shown,
        this.internalLayerOf(block),
        stackingOf(block, this.levelOf(id)),
      );}
    this.burial.cardChanged(id, this.index.card(id)?.rect);
  }

  /**
   * The part of the board the frames clipping block `id` leave it, each frame's rectangle read
   * through `rectOf`: null when no frame around it clips, an empty rectangle when they leave it
   * nothing. A loop in the frames is walked once.
   */
  protected clipOf(id: string, rectOf: (frame: string) => Rect | undefined): Rect | null {
    let clip: Rect | null = null;
    const seen = new Set([id]);
    for (let at = this.internalBlocks.get(id)?.parent ?? null; at !== null && !seen.has(at);) {
      seen.add(at);
      if (this.clipFrames.has(at)) {
        const rect = rectOf(at);
        if (rect !== undefined) clip = clip === null ? rect : intersection(clip, rect) ?? NO_ROOM;
      }
      at = this.internalBlocks.get(at)?.parent ?? null;
    }
    return clip;
  }

  /**
   * Notes whether a block that arrived clips what it holds (#134), and whether the contents of
   * a clipping frame must be indexed again: it began or stopped clipping, moved, was resized or
   * changed frame. A frame inside a clipping one that moves takes its contents along too.
   */
  protected noteClipping(block: SceneBlock, before: SceneBlock | undefined): void {
    const clips = block.clip === true && this.rulesOf(block.id)?.canContain === true;
    const changed = before === undefined || before.x !== block.x || before.y !== block.y ||
      before.w !== block.w || before.h !== block.h || before.parent !== block.parent;
    if (clips !== this.clipFrames.has(block.id)) {
      if (clips) this.clipFrames.add(block.id);
      else this.clipFrames.delete(block.id);
      this.clipDirty.add(block.id);
    } else if (changed && this.clipFrames.size > 0 && this.holdsBlocks(block.id)) {
      this.clipDirty.add(block.id);
    }
  }

  /**
   * Indexes again everything inside the clipping frames that changed, at any depth, and draws it
   * again (#134).
   */
  protected syncClips(): void {
    if (this.clipDirty.size === 0) return;
    const inside = concealedBy(this.clipDirty, (id) => this.children.get(id));
    this.clipDirty.clear();
    for (const id of inside) {
      this.indexPut(id);
      this.touch(id);
      // The lines that end on what the frame holds are cut to it again (#1102).
      this.linesBlocks.add(id);
    }
    this.culled = null;
  }

  /**
   * Cuts connector `connector`'s path to what the clipping frames around its ends show (#1102,
   * ADR-0287): the path itself when no end sits in a clipping frame, null when none of it shows.
   * The frames are read as drawn now, a frame under a gesture where the gesture has it.
   */
  protected override clippedPath(
    connector: SceneConnector,
    path: ConnectorPath,
  ): ConnectorPath | null {
    if (this.clipFrames.size === 0) return path;
    const rects = clipRectsOf(
      [connector.from, connector.to],
      (block) => this.clipOf(block, (frame) => this.drawnRect(frame)),
    );
    return rects === null ? path : clipPath(path, rects);
  }

  /**
   * The blocks inside any clipping frame among `moved`, at any depth: their lines are cut to a
   * frame a gesture moves or resizes as it goes (#1102).
   */
  protected heldByClips(moved: Iterable<string>): string[] {
    const frames = [...moved].filter((id) => this.clipFrames.has(id));
    return frames.length === 0 ? [] : [...concealedBy(frames, (id) => this.children.get(id))];
  }

  /**
   * The part of block `id` the frames clipping it leave on screen now, frames where a gesture
   * has them (#134): null when it shows whole, an empty rectangle when nothing of it shows.
   */
  protected drawnClip(id: string): Rect | null {
    if (this.clipFrames.size === 0) return null;
    const clip = this.clipOf(id, (frame) => this.drawnRect(frame));
    const drawn = clip === null ? undefined : this.drawnRect(id);
    const rect = drawn === undefined ? undefined : turnedBounds(drawn, this.rotationOf(id));
    if (clip === null || rect === undefined || encloses(clip, rect)) return null;
    return intersection(rect, clip) ?? NO_ROOM;
  }

  /**
   * Marks a block to be drawn again: its sprite, and far out the square it is in.
   */
  protected override touch(id: string): void {
    this.dirty.add(id);
    this.farTouched.add(id);
  }

  /**
   * Moves a block from the frame that held it to the one that holds it now, in the map of what
   * each frame holds.
   */
  protected adopt(id: string, from: string | null, to: string | null): void {
    if (from === to) return;
    if (from !== null) this.children.get(from)?.delete(id);
    if (to === null) return;
    const held = this.children.get(to);
    if (held === undefined) this.children.set(to, new Set([id]));
    else held.add(id);
  }
}
