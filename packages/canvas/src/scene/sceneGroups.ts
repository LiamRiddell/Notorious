/**
 * @module
 *
 * The board scene's groups, patches, peeks and folds.
 */
import {
  CONNECTOR_WIDTH,
  type ConnectorStylePatch,
  LINE_WIDTH_LIMITS,
  patchedStyle,
  resolveConnectorStyle,
  type ResolvedConnectorStyle,
  type StylePatch,
  turnedBounds,
} from "@notorious/model/blocks";
import { lineTokensOf } from "../lineTokens.ts";
import { type SceneBlock } from "../blockSprite/spriteTypes.ts";
import { type FoldBlock, foldersOf, type FoldHeights } from "../cardFolds.ts";
import { boxOf, type GlidePoint } from "../blockGlides.ts";
import { type SceneConnector } from "../sceneConnector.ts";
import { type Rect } from "../camera.ts";
import { flows, MAX_FLOWING } from "../connectorFlow.ts";
import { editedWhileCollapsed } from "../unseenChanges.ts";
import { type SceneLayer } from "../sceneLayers.ts";
import { cssLineColor, previewedStyle } from "../lineLooks.ts";
import { type Decorations } from "../sceneInput.ts";
import { boundsOf } from "../selectionGeometry.ts";
import { MAX_GROUP_WALK, NOTHING, PLAIN_LINE } from "./sceneConstants.ts";
import { BoardSceneLoading } from "./sceneLoading.ts";

/**
 * The board scene's groups, patches, peeks, folds and glides.
 */
export abstract class BoardSceneGroups extends BoardSceneLoading {
  protected abstract clearBend(): void;
  protected abstract totalOf(id: string): { total?: string };
  protected abstract view(): Rect;

  /**
   * Whether a frame holds any block on the board now.
   */
  override holdsBlocks(id: string): boolean {
    return (this.children.get(id)?.size ?? 0) > 0;
  }

  /**
   * What a press on block `id` selects (ADR-0126): the outermost group it sits in, one group
   * inside the next, or the block itself when it sits in none. A group in a frame stops at the
   * frame, so a frame is never what a press on its contents selects. Inside group `within` (the
   * group the selection has entered, #189) the walk stops one level below it, so a press there
   * takes the member or inner group directly in it; a block outside `within` walks as before.
   */
  override selectableOf(id: string, within: string | null = null): string {
    let at = id;
    for (let steps = 0; steps < MAX_GROUP_WALK; steps++) {
      const parent = this.internalBlocks.get(at)?.parent ?? null;
      if (parent === null || parent === within || this.rulesOf(parent)?.gathers !== true) {
        return at;
      }
      at = parent;
    }
    return at;
  }

  /**
   * The group the selection has entered (#189, ADR-0133), or null. Its one slot is kept by the
   * selection and `#version`, so every change of a block's parent must bump the version first.
   */
  enteredGroup(): string | null {
    return this.summaries.entered(
      this.internalSelection,
      this.version,
      (id) => this.internalBlocks.get(id)?.parent ?? null,
      (id) => this.rulesOf(id)?.gathers === true,
    );
  }

  /**
   * The blocks group `id` holds at any depth that draw, which a gesture on the group moves and
   * scales; empty for a block that is no group.
   */
  membersOf(id: string): string[] {
    if (this.rulesOf(id)?.gathers !== true) return [];
    const members: string[] = [];
    const pending = [...(this.children.get(id) ?? [])];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (this.rulesOf(next)?.gathers === true) pending.push(...(this.children.get(next) ?? []));
      else members.push(next);
    }
    return members;
  }

  /**
   * The box group `id` covers while a gesture moves or scales its members: the upright box round
   * them as drawn; its stored box at rest, which the board keeps true (ADR-0126).
   */
  protected groupRect(id: string): Rect | undefined {
    if (this.rulesOf(id)?.gathers !== true) return undefined;
    if (this.preview === null && this.pending.size === 0) return this.drawnRect(id);
    const boxes = this.membersOf(id).flatMap((member) => {
      const rect = this.drawnRect(member);
      return rect === undefined ? [] : [turnedBounds(rect, this.rotationOf(member))];
    });
    return boundsOf(boxes) ?? this.drawnRect(id);
  }

  /**
   * Takes in what changed.
   */
  override apply(patch: {
    readonly blocks: readonly SceneBlock[];
    readonly removed: readonly string[];
    readonly connectors: readonly SceneConnector[];
    readonly disconnected: readonly string[];
    readonly layers?: readonly SceneLayer[] | undefined;
    /**
     * The blocks someone else changed (ADR-0166): a collapsed one shows the activity dot.
     */
    readonly changedByOthers?: readonly string[] | undefined;
  }): void {
    // New layers land first, so a block the patch puts on a new layer finds it.
    if (patch.layers !== undefined) this.setLayers(patch.layers);
    const gliding = this.glides.glidersOf(patch.blocks, this.canvasMotion, (id) => ({
      before: this.internalBlocks.get(id),
      shownAhead: this.preview?.has(id) === true ||
        (this.pending.has(id) && !this.glides.has(id)),
    }));
    const folding = this.foldersOf(patch.blocks, gliding);
    const arriving = patch.blocks.map(({ id }) => id).filter((id) =>
      !this.internalBlocks.has(id) && this.departed.get(id) === undefined
    );
    const edited = editedWhileCollapsed(
      (id) => this.internalBlocks.get(id),
      patch.blocks,
      patch.changedByOthers ?? [],
    );
    const now = performance.now();
    const motion = this.canvasMotion;
    for (const block of patch.blocks) {
      this.staged.settle(block.id);
      this.waiting.settle(block.id);
      this.pending.delete(block.id);
      this.glides.drop(block.id);
      this.cardFolds.drop(block.id);
      this.styled.delete(block.id);
      if (this.departed.size > 0) this.departed.returns(block.id, this.ghosts, motion, now);
      this.putBlock(block);
    }
    this.startGlides(gliding);
    this.startFolds(folding);
    this.enters.arrive(arriving, now);
    this.unseen.heard(
      patch.blocks,
      edited,
      (id) => this.selected.has(id) || this.peek.open === id,
    );
    this.peekPatched(patch.blocks);
    this.removeBlocks(patch.removed);
    this.applyLines(patch);
    for (const block of patch.blocks) this.linesBlocks.add(block.id);
    for (const id of patch.removed) this.linesBlocks.add(id);
    this.settleDrops(patch.connectors);
    // A connector someone else removed, or that went with its block, leaves the selection.
    if (this.internalConnectorSelection.some((id) => !this.routes.connectors.has(id))) {
      this.internalConnectorSelection = this.internalConnectorSelection.filter((id) =>
        this.routes.connectors.has(id)
      );
    }
    if (patch.removed.length > 0) {
      this.internalSelection = this.internalSelection.filter((id) => this.internalBlocks.has(id));
      this.selected = new Set(this.internalSelection);
    }
    this.syncConcealed();
    this.syncClips();
    this.version++;
    this.schedule();
  }

  /**
   * Forgets a dropped end or a dropped bend once the patch carries its connector, or the connector
   * is gone: until then each is shown ahead of the board.
   */
  protected settleDrops(patched: readonly SceneConnector[]): void {
    const answered = (id: string | undefined) =>
      id !== undefined && this.input.gesture === null &&
      (patched.some((each) => each.id === id) || !this.routes.connectors.has(id));
    if (answered(this.reconnecting?.connector)) this.reconnecting = null;
    if (answered(this.bending?.connector)) this.clearBend();
  }

  /**
   * Lets go of the blocks the board removed. Those drawn on screen fade out, all of them or none
   * (`DepartedBlocks`, #3031); the rest go at once.
   */
  protected removeBlocks(removed: readonly string[]): void {
    // A block a frame is hiding is drawn while its ghost fades, and goes on fading when removed.
    const drawn = (id: string) =>
      this.visible.has(id) && (!this.internalConcealed.has(id) || this.ghosts.has(id));
    const motion = this.canvasMotion;
    const near = !this.farMode;
    const leaving = this.departed.choose(
      removed,
      drawn,
      this.ghosts,
      motion,
      performance.now(),
      near,
    );
    for (const id of removed) {
      this.staged.settle(id);
      this.waiting.settle(id);
      this.fades.drop(id);
      this.dropBlock(id, leaving.has(id));
    }
  }

  /**
   * Ends every block's enter and fade, and lets go of what the blocks that were leaving kept.
   */
  protected override clearFades(): void {
    this.enters.clear();
    this.ghosts.clear();
    for (const id of this.departed.clear()) this.release(id);
  }

  /**
   * Lets go of a block the board removed: its drawing, its place in the index and every note the
   * scene kept of it.
   */
  protected dropBlock(id: string, leaves = false): void {
    const last = leaves ? this.internalBlocks.get(id) : undefined;
    this.glides.drop(id);
    this.enters.drop(id);
    // A block that leaves keeps the fade it is in, so a removal mid-fade goes on from its share.
    if (last === undefined) this.ghosts.drop(id);
    this.unseen.looked([id]);
    // A removed block leaves its frame, so a frame emptied by the removal reads as empty.
    this.adopt(id, this.internalBlocks.get(id)?.parent ?? null, null);
    this.farTouched.add(id);
    this.pending.delete(id);
    this.measured.delete(id);
    this.measuredWidths.delete(id);
    const stack = last === undefined ? undefined : this.index.stack(id);
    this.internalBlocks.delete(id);
    this.internalFrames.delete(id);
    this.index.delete(id);
    this.burial.cardChanged(id, undefined);
    // A block that leaves keeps its sprite and card, drawn fading, until the fade lets them go.
    if (
      last === undefined ||
      !this.departed.depart(last, stack, this.ghosts, this.canvasMotion, performance.now())
    ) {
      this.release(id);
    }
    this.labeled.delete(id);
    this.marks.drop(id);
    if (this.hiddenFrames.delete(id) || this.internalConcealed.has(id)) this.concealDirty = true;
    if (this.folds.drop(id)) this.concealDirty = true;
    if (this.clipFrames.delete(id)) this.clipDirty.delete(id);
  }

  /**
   * Lets go of what is drawn of block `id`: its sprite and the card handed to the layer.
   */
  protected release(id: string): void {
    this.handed.delete(id);
    this.sprites.get(id)?.destroy();
    this.sprites.delete(id);
    this.visible.delete(id);
    // A finished fade touched its block; nothing is left to draw it, so it must not hold the
    // cull open (`cullUnlessCovered` needs no dirty block).
    this.dirty.delete(id);
    this.culled = null;
  }

  /**
   * Takes in a patch's connectors: each changed one routed again, each removed one let go of, and
   * a connector's own change replacing a style shown ahead of it (#62).
   */
  protected applyLines(patch: {
    readonly connectors: readonly SceneConnector[];
    readonly disconnected: readonly string[];
  }): void {
    for (const connector of patch.connectors) {
      this.routes.put(connector);
      this.linesConnectors.add(connector.id);
      this.linePreviews.delete(connector.id);
      this.trackFlow(connector.id);
    }
    for (const id of patch.disconnected) {
      this.routes.remove(id);
      this.linesConnectors.add(id);
      this.linePreviews.delete(id);
      this.trackFlow(id);
    }
    if (patch.connectors.length === 0 && patch.disconnected.length === 0) return;
    this.thinnestStale = true;
    // A flow drawn or taken away changes what a fold puts away (ADR-0139).
    if (this.folds.folding) this.concealDirty = true;
  }

  /**
   * Tells the peek's intent what the pointer rests on: a collapsed card that is not a container,
   * with no gesture under way, may peek; anything else may not. Only the select tool peeks: the
   * Line tool hovers a card to show where a line starts, not to read it.
   */
  protected peekHover(decorations: Decorations): void {
    const looking = decorations.gesture === null && this.internalTool === "select";
    const id = looking ? decorations.hover : null;
    this.peek.hover(id !== null && this.peeks(id) ? id : null);
  }

  /**
   * Whether block `id` is a collapsed card, which hides a body a peek can show; a frame hides its
   * children rather than a body, so it has none.
   */
  protected peeks(id: string): boolean {
    return this.internalBlocks.get(id)?.collapsed === true && this.rulesOf(id)?.layer !== 0;
  }

  /**
   * Opens the peek of card `id`: its body drawn read-only over the board. Looking at a card in a
   * peek clears its activity dot, as selecting it does (ADR-0166).
   */
  protected override openPeek(id: string): void {
    if (!this.peeks(id)) {
      this.peek.close();
      return;
    }
    this.peekAt = this.internalCamera;
    if (this.unseen.looked([id])) {
      this.version++;
      this.touch(id);
      this.schedule();
    }
    this.showPeek(id);
  }

  /**
   * Hands the card layer the peek of card `id` as the board holds it now.
   */
  protected showPeek(id: string): void {
    const block = this.internalBlocks.get(id);
    if (block === undefined) return;
    const { x, y, zoom } = this.internalCamera;
    this.cards?.peek?.({
      card: {
        block: { ...block, collapsed: false },
        rect: { x: block.x, y: block.y, w: block.w, h: block.h },
        results: this.results.get(id) ?? NOTHING,
        ...this.totalOf(id),
        selected: false,
      },
      screen: {
        x: (block.x - x) * zoom,
        y: (block.y - y) * zoom,
        w: block.w * zoom,
        h: block.h * zoom,
      },
      zoom,
    });
  }

  /**
   * Keeps the peek true to a patch: it closes when its card is gone or open, and shows the card
   * as the patch left it otherwise.
   */
  protected peekPatched(blocks: readonly SceneBlock[]): void {
    const open = this.peek.open;
    if (open === null) return;
    if (!this.peeks(open)) this.peek.close();
    else if (blocks.some((block) => block.id === open)) this.showPeek(open);
  }

  /**
   * Closes the peek, as Escape does; whether one was showing.
   */
  closePeek(): boolean {
    return this.peek.close();
  }

  /**
   * The card whose peek shows now, or null: for tests and the story harness.
   */
  get peeking(): string | null {
    return this.peek.open;
  }

  /**
   * The cards of a patch that fold with motion (#771, ADR-0189): those it collapses or expands
   * on screen, from the height each is drawn at, unless the card layer draws the card (it plays
   * the same motion on the page) or a glide or a gesture already moves it. None when the reader
   * asks for reduced motion or more than `MOST_FOLDING` fold.
   */
  protected foldersOf(
    blocks: readonly SceneBlock[],
    gliding: ReadonlyMap<string, GlidePoint>,
  ): Map<string, FoldHeights> {
    const now = performance.now();
    const still = this.canvasMotion.reduced;
    const byPage = this.cards?.draws(this.internalCamera.zoom) === true;
    return foldersOf(blocks, (id) => this.internalBlocks.get(id), {
      still,
      view: this.view(),
      drawnHeight: (before: FoldBlock) => {
        const block = this.internalBlocks.get(before.id);
        if (byPage || block === undefined) return undefined;
        return this.cardFolds.at(before.id, now) ?? this.rectOf(block).h;
      },
      busy: (id) =>
        gliding.has(id) || this.preview?.has(id) === true ||
        (this.pending.has(id) && !this.cardFolds.has(id)),
    });
  }

  /**
   * Starts each card of `from` changing height from the height it is drawn at.
   */
  protected startFolds(from: ReadonlyMap<string, FoldHeights>): void {
    const now = performance.now();
    for (const [id, heights] of from) {
      const block = this.internalBlocks.get(id);
      if (block === undefined) continue;
      this.cardFolds.start(id, heights.from, heights.to, now);
      this.pending.set(id, { x: block.x, y: block.y, w: block.w, h: heights.from });
    }
  }

  /**
   * Draws each folding card one frame further along; a card that landed is drawn as the board has
   * it again, its connectors routed there. Answers whether any still fold.
   */
  protected stepFolds(): boolean {
    const { heights, landed } = this.cardFolds.step(performance.now());
    for (const [id, height] of heights) {
      const block = this.internalBlocks.get(id);
      if (block === undefined) {
        this.cardFolds.drop(id);
        continue;
      }
      this.pending.set(id, { x: block.x, y: block.y, w: block.w, h: height });
      this.touch(id);
    }
    this.landFolded(landed);
    this.version++;
    return this.cardFolds.size > 0;
  }

  /**
   * Draws the cards that stopped folding as the board has them.
   */
  protected landFolded(ids: readonly string[]): void {
    for (const id of ids) {
      this.pending.delete(id);
      this.linesBlocks.add(id);
      this.touch(id);
    }
  }

  /**
   * Starts each of `from`'s blocks gliding from where it is drawn to where the board now has it.
   */
  protected startGlides(from: ReadonlyMap<string, GlidePoint>): void {
    const now = performance.now();
    for (const [id, drawn] of from) {
      const block = this.internalBlocks.get(id);
      if (block === undefined) continue;
      this.glides.start(id, drawn, block, now);
      this.pending.set(id, boxOf(drawn, block));
    }
  }

  /**
   * Draws each gliding block one frame further along; a block that landed is drawn where the
   * board has it again, its connectors routed there. Answers whether any still glide.
   */
  protected stepGlides(): boolean {
    const { places, landed } = this.glides.step(performance.now(), this.canvasMotion);
    for (const [id, place] of places) {
      const block = this.internalBlocks.get(id);
      if (block === undefined) {
        this.glides.drop(id);
        continue;
      }
      this.pending.set(id, boxOf(place, block));
      this.touch(id);
    }
    for (const id of landed) {
      this.pending.delete(id);
      this.linesBlocks.add(id);
      this.touch(id);
    }
    this.version++;
    return this.glides.size > 0;
  }

  /**
   * Ends every glide at once, each block drawn where the board has it: before a press hits a
   * block, and before the view moves to show one.
   */
  protected override landGlides(): void {
    if (this.cardFolds.size > 0) {
      this.landFolded(this.cardFolds.step(Number.POSITIVE_INFINITY).landed);
      this.version++;
      this.schedule();
    }
    if (this.glides.size === 0) return;
    for (const id of this.glides.step(Number.POSITIVE_INFINITY, this.canvasMotion).landed) {
      this.pending.delete(id);
      this.linesBlocks.add(id);
      this.touch(id);
    }
    this.version++;
    this.schedule();
  }

  /**
   * Takes in blocks whose look changed outside the board, as the page resolves them again (a
   * board link's linked board renamed, moved, deleted or restored, ADR-0072): each is drawn
   * again as it now is, keeping whatever a gesture shows ahead of the core. A block the scene
   * does not hold is left out, so a late answer never adds back a block someone removed.
   */
  refreshBlocks(blocks: readonly SceneBlock[]): void {
    let changed = false;
    for (const block of blocks) {
      if (!this.internalBlocks.has(block.id)) continue;
      this.putBlock(block);
      changed = true;
    }
    if (!changed) return;
    this.version++;
    this.schedule();
  }

  /**
   * How many board link previews are painted now, for tests and the story harness.
   */
  get picturesPainted(): number {
    return this.pictures.painted;
  }

  /**
   * Drops the positions and styles shown ahead of changes the core refused.
   */
  clearPending(): void {
    for (const id of this.pending.keys()) this.touch(id);
    this.pending.clear();
    this.glides.clear();
    this.clearFades();
    this.cardFolds.clear();
    // An end dropped ahead of a change the core refused goes back too.
    if (this.input.gesture === null) this.reconnecting = null;
    // A bend dropped ahead of a change the core refused goes back too.
    if (this.input.gesture === null) this.clearBend();
    // A style shown ahead of a change the core refused goes back too.
    for (const id of this.styled.keys()) this.touch(id);
    this.styled.clear();
    // A turn released ahead of a change the core refused goes back too (#97).
    for (const id of this.turning.keys()) {
      if (this.turningNow()) continue;
      this.turning.delete(id);
      this.touch(id);
    }
    this.linesDirty = true;
    this.version++;
    this.schedule();
  }

  /**
   * Shows `patch` on blocks `ids` ahead of the core, as a color tried under the pointer or one
   * chosen and on its way (#202); null ends their previews. A block's own patch ends its preview
   * too, so the core's answer replaces it. Nothing is sent anywhere.
   */
  previewStyle(ids: readonly string[], patch: StylePatch | null): void {
    for (const id of ids) {
      const block = this.internalBlocks.get(id);
      if (block === undefined) continue;
      if (patch === null) this.styled.delete(id);
      else this.styled.set(id, this.styles.intern(patchedStyle(block.style, patch)));
      this.touch(id);
    }
    this.version++;
    this.schedule();
  }

  /**
   * Shows `patch` on connectors `ids` ahead of the core (#62), as a cap, a line style or a color
   * tried under the pointer or one chosen and on its way; null ends their previews. A connector's
   * own patch ends its preview too, so the core's answer replaces it. Nothing is sent anywhere.
   */
  previewLineStyle(ids: readonly string[], patch: ConnectorStylePatch | null): void {
    for (const id of ids) {
      const connector = this.routes.connectors.get(id);
      if (connector === undefined) continue;
      if (patch === null) this.linePreviews.delete(id);
      else this.linePreviews.set(id, previewedStyle(connector.style, patch));
      this.linesConnectors.add(id);
      this.trackFlow(id);
    }
    this.thinnestStale = true;
    this.version++;
    this.schedule();
  }

  /**
   * Notes whether connector `id` jumps over the lines below it now (#165, ADR-0224): jumps on, on
   * a straight or elbowed line drawn solid.
   */
  protected trackJumps(id: string, connector: SceneConnector | undefined): void {
    const style = connector === undefined ? undefined : this.lineStyleOf(connector);
    if (style?.jumps === "on" && style.shape !== "curved" && style.stroke === "solid") {
      this.jumpers.add(id);
    } else this.jumpers.delete(id);
  }

  /**
   * Notes whether connector `id` flows now (#514), in its drawn style, so a frame with no flowing
   * connector walks none.
   */
  protected override trackFlow(id: string): void {
    const connector = this.routes.connectors.get(id);
    this.trackJumps(id, connector);
    const on = connector !== undefined && flows(this.lineStyleOf(connector).flow);
    this.flowing.set(id, on);
    if (on) this.schedule("tick");
  }

  /**
   * How many line jump arcs are drawn now (#165), at most MAX_JUMPS.
   */
  get jumps(): number {
    return this.internalJumps.jumps;
  }

  /**
   * How many connectors flowed in the last frame, and how many more were on screen and left still
   * because MAX_FLOWING already flowed (#514). Both are 0 while the reader asks for reduced
   * motion, which shows no flow.
   */
  get flow(): { readonly shown: number; readonly refused: number } {
    return { shown: this.flowing.shown, refused: this.flowing.refused };
  }

  /**
   * Draws one frame of the flow along connectors (#514) and asks for the next while any flows: the
   * first MAX_FLOWING flowing connectors that meet the view, in the order they were set, move;
   * the others on screen are counted as refused and stay still. A frame with none flowing, or with
   * reduced motion asked for, clears the layer once and asks for nothing. Allocates nothing.
   */
  protected flowStep(time: number): void {
    const roster = this.flowing;
    if (roster.size === 0 || this.canvasMotion.reduced) {
      roster.shown = 0;
      roster.refused = 0;
      this.flowLayer.rest();
      return;
    }
    const { width: screenWidth, height } = this.app.screen;
    // Two scratch objects, written over each frame, so the frame allocates none.
    const size = this.flowSize;
    size.width = screenWidth;
    size.height = height;
    size.resolution = this.app.renderer.resolution;
    if (!this.flowLayer.begin(this.internalCamera, size, lineTokensOf(this.internalTheme))) return;
    const zoom = this.internalCamera.zoom;
    const view = this.flowView;
    view.x = this.internalCamera.x;
    view.y = this.internalCamera.y;
    view.w = screenWidth / zoom;
    view.h = height / zoom;
    this.flowTime = time;
    this.flowZoom = zoom;
    roster.visit(this.routes.paths, view, MAX_FLOWING, this.flowOne);
    this.flowLayer.end();
    this.schedule("tick");
  }

  /**
   * The board's color as CSS, which the light is drawn in; worked out again when the theme changes.
   */
  protected override flowColor(): string {
    if (this.flowTint.number !== this.internalTheme.canvas) {
      this.flowTint = {
        number: this.internalTheme.canvas,
        css: cssLineColor(this.internalTheme.canvas),
      };
    }
    return this.flowTint.css;
  }

  /**
   * A connector's style as it is drawn now: its preview, or its own read whole.
   */
  protected lineStyleOf(connector: SceneConnector): ResolvedConnectorStyle {
    const preview = this.linePreviews.get(connector.id);
    if (preview !== undefined) return preview;
    if (connector.style === undefined) return PLAIN_LINE;
    const known = this.lineStyles.get(connector);
    if (known !== undefined) return known;
    const style = resolveConnectorStyle(connector.style);
    this.lineStyles.set(connector, style);
    return style;
  }

  /**
   * The style connector `id` is drawn in now, the default's for the connector tool's line.
   */
  protected override lineStyleById(id: string | undefined): ResolvedConnectorStyle {
    const connector = id === undefined ? undefined : this.routes.connectors.get(id);
    return connector === undefined ? PLAIN_LINE : this.lineStyleOf(connector);
  }

  /**
   * The narrowest line on the board now, in board units: the zoom the widths are worked out at
   * follows it, so no line is drawn thinner than a pixel.
   */
  protected thinnestLine(): number {
    if (!this.thinnestStale) return this.thinnest;
    let thinnest: number = CONNECTOR_WIDTH;
    for (const connector of this.routes.connectors.values()) {
      thinnest = Math.min(thinnest, this.lineStyleOf(connector).width);
      if (thinnest <= LINE_WIDTH_LIMITS.min) break;
    }
    this.thinnest = thinnest;
    this.thinnestStale = false;
    return thinnest;
  }
}
