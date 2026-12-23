/**
 * @module
 *
 * The board controller's camera, background, loading, peers, settings and event handlers.
 */
import { failure } from "../boardMessage.ts";
import { keptSelection } from "../pageWatch.ts";
import {
  BoardScene,
  type Camera,
  type NavigationMode,
  pageContrast,
  pageSceneTheme,
  type SceneBlock,
  type SceneLock,
  type SceneTheme,
  type WheelChoice,
} from "@notorious/canvas";
import { type ShownPeer, shownPeers } from "../shownPeers.ts";
import { showHere } from "../blockLinks.ts";
import { heldChanges } from "../heldBlocks.ts";
import { fitRooms } from "../canvasInsets.ts";
import { BridgeError, type PageEvent, readEventData } from "../bridge.ts";
import { mergePatches } from "../eventFrames.ts";
import {
  BOARD_LOCKS,
  BOARD_PATCH,
  BOARD_PRESENCE,
  BOARD_RESULTS,
  type BoardBackgroundName,
  type BoardPatchView,
  IMAGE_REQUEST,
  type Layer,
  type StartView,
} from "@notorious/protocol";
import { DEFAULT_LAYERS } from "../boardLayers.ts";
import { cameraFor } from "../cameraKeeper.ts";
import { markFirstFrame, markOpen } from "../openMarks.ts";
import { boardPartsEvent, eachBoardPart } from "../plugins/pageComposition.ts";
import { cameraForStartView, visibleRect } from "../startView.ts";
import { groundLook, paintGround, sceneWithGround } from "../boardBackground.ts";
import { pageTheme } from "../screenTheme.ts";
import type { BoardSnapshot, PresenceEntry } from "../types.ts";
import { samePresence } from "../samePresence.ts";
import { BoardControllerParts } from "./boardControllerParts.ts";

/**
 * The board controller's camera, background, loading, peers, settings and event handlers.
 */
export abstract class BoardControllerLoading extends BoardControllerParts {
  protected abstract decorate<Block extends SceneBlock>(blocks: readonly Block[]): readonly Block[];
  abstract goToBlocks(ids: readonly string[]): void;
  protected abstract heard(depth: unknown): void;
  protected abstract onPatch(scene: BoardScene, patch: BoardPatchView): void;
  protected abstract onSnapshot(event: PageEvent): void;
  protected abstract reload(): void;
  protected abstract selectStepped(scene: BoardScene): void;
  protected abstract takeLayers(layers: readonly Layer[]): void;

  /**
   * The board's start view (ADR-0088), or null for none.
   */
  get startView(): StartView | null {
    return this.internalStartView;
  }

  /**
   * The board's background (#222, ADR-0254): a name, or null for the theme's own ground.
   */
  get background(): BoardBackgroundName | null {
    return this.internalBackground;
  }

  /**
   * Gives the board a background or takes it away, and draws it: the host's ground and grid dots,
   * the scene's colors, and the pictures of frames, which are painted again. Nothing changes when
   * the name is the one drawn, and none is drawn in Windows' high contrast, which owns the colors.
   */
  protected setBackground(name: BoardBackgroundName | null): void {
    if (name === this.internalBackground) return;
    this.internalBackground = name;
    this.chrome.background?.(name);
    this.redrawTheme();
  }

  // The scene's theme: the page's tokens, in the board's background when it has one.
  protected override sceneTheme(): SceneTheme {
    const theme = pageSceneTheme(this.readToken);
    const look = pageContrast().forced ? null : groundLook(this.internalBackground, pageTheme());
    if (this.host !== null) {
      paintGround(this.host, look, look === null ? null : this.internalBackground);
    }
    return sceneWithGround(theme, look);
  }

  /**
   * Draws the scene in the theme on screen and the board's background.
   */
  protected redrawTheme(): void {
    this.scene?.setTheme(this.sceneTheme());
    // Each diagram is drawn again in the theme on screen (#1263).
    for (const source of this.diagrams.sources()) this.rediagrammed.note(source);
    // The frames' pictures are painted in the theme on screen.
    this.framePictures.stale();
    // So is the board's preview, in the look of the theme.
    this.previewKeeper.changed();
  }

  /**
   * The board rectangle on screen now, as "Set start view" saves it; null before the board is
   * drawn.
   */
  visibleRect(): StartView | null {
    const scene = this.scene;
    return scene === null ? null : visibleRect(scene.camera, scene.viewport);
  }

  /**
   * Glides to the start view, fitted to this window ("Go to start view"); nothing without one.
   */
  goToStartView(): void {
    const scene = this.scene;
    if (scene === null || this.internalStartView === null) return;
    const camera = cameraForStartView(this.internalStartView, scene.viewport);
    if (camera !== null) scene.glideTo(camera);
  }

  /**
   * Saves where the board is viewed now, not half a second later: the page is going.
   */
  keepCamera(): void {
    this.cameraKeeper.flush();
  }

  /**
   * Opens at this view instead of fitting the board, with `block` selected when it is still on
   * the board: how Back returns to a board as it was left (wayBack.ts). Called before the board
   * has loaded.
   */
  arriveAt(
    view: {
      readonly camera: Camera | null;
      readonly block: string | null;
      readonly blocks?: readonly string[];
    },
  ): void {
    this.arrival = view;
  }

  /**
   * Shows the board once loaded: at the arrival's view, else where this device last showed it
   * (`kept`), else at the board's start view, else fitted, and selects the arrival's block when the board still has it. From
   * then on, where the board is viewed is kept.
   */
  protected override arrive(scene: BoardScene, kept: Camera | null): void {
    const arrival = this.arrival;
    this.arrival = null;
    // An arrival's own camera is its own; any other opening view follows the canvas's size.
    this.opening.hold(() => {
      const camera = this.openingCamera(scene, arrival, kept);
      if (camera === null) scene.fit(false, fitRooms(scene, this.insets));
      else scene.setCamera(camera);
    }, (arrival?.camera ?? null) === null);
    // The blocks of the first view are on the canvas: the cached preview fades out (#160).
    markOpen("first.blocks");
    // The frame that draws them ends a switch as the person sees it (#1443).
    markFirstFrame({
      board: this.board,
      frames: () => scene.boardFrames,
      gone: () => this.closed,
    });
    this.openPreview.hide(scene.camera);
    this.cameraKept = true;
    this.viewGate.open(scene.camera);
    const block = arrival?.block ?? null;
    if (block !== null && scene.block(block) !== undefined) this.select([block]);
    // A page reloaded to recover it opens with the selection and panel it had (#1275).
    const held = arrival === null ? keptSelection(this.board) : null;
    if (held !== null) this.select(held.filter((id) => scene.block(id) !== undefined));
    // A block link (#225) arrives at its blocks: fitted, selected and ringed.
    const linked = arrival?.blocks;
    if (linked !== undefined) {
      showHere({
        has: (id) => scene.block(id) !== undefined,
        show: (ids) => this.goToBlocks(ids),
        say: (message) => this.say(message),
      }, linked);
    }
  }

  /**
   * The camera a board opens at: the arrival's, else the kept one, else the start view's; null to
   * fit the board.
   */
  protected override openingCamera(
    scene: BoardScene,
    arrival: { readonly camera: Camera | null } | null,
    kept: Camera | null,
  ): Camera | null {
    const start = this.internalStartView === null
      ? null
      : cameraForStartView(this.internalStartView, scene.viewport);
    return arrival?.camera ?? (kept === null ? null : cameraFor(kept, scene.viewport)) ?? start;
  }

  /**
   * The board rectangle the first load draws first (#160, ADR-0253): where the board will open,
   * or null to load it whole. A board that opens on a block loads whole.
   */
  protected firstView(scene: BoardScene, startView: StartView | null): StartView | null {
    const arrival = this.arrival;
    if (arrival !== null && (arrival.block !== null || arrival.blocks !== undefined)) return null;
    this.internalStartView = startView;
    const camera = this.openingCamera(scene, arrival, this.keptAtOpen);
    return camera === null ? null : visibleRect(camera, scene.viewport);
  }

  /**
   * The topic the board's snapshot and changes come on.
   */
  protected override get topic(): string {
    return `board/${this.board}`;
  }

  /**
   * Loads the whole board, at the start, after the page missed events, or after the board's
   * worker was restarted.
   */
  protected load(snapshot: BoardSnapshot): void {
    const scene = this.scene;
    if (scene === null || this.closed) return;
    if (!this.internalLoaded) markOpen("snapshot");
    this.session = snapshot.session;
    this.others = null;
    this.seq = snapshot.seq;
    this.changes.loaded(snapshot.seq);
    // The tags first, so the blocks are drawn with their chips.
    this.tags.set(snapshot.tags ?? []);
    this.putOnScene(scene, snapshot);
    this.takeLayers(snapshot.layers ?? DEFAULT_LAYERS);
    this.pictureThreads.load(snapshot.comments ?? []);
    this.keepPresentSelection(scene);
    this.selectStepped(scene);
    // An edit open across a reload hears of its block like any patch, or that it is gone.
    const edited = this.internalEdits.current()?.session.target.id;
    const gone = edited !== undefined && scene.block(edited) === undefined;
    this.internalEdits.patched({
      seq: snapshot.seq,
      blocks: snapshot.blocks,
      removed: gone ? [edited] : [],
      loaded: true,
    });
    for (const note of snapshot.results ?? []) scene.setResults(note.block, note.lines, note.total);
    this.heard(snapshot.history);
    this.setLocks(snapshot.locks);
    this.setPresence(snapshot.presence);
    eachBoardPart(this.parts, (part) => part.loaded?.(snapshot));
    this.internalStartView = snapshot.startView ?? null;
    this.setBackground(snapshot.background ?? null);
    this.internalLoaded = true;
    this.chrome.changed?.();
    this.find.changed();
    this.chrome.frames?.();
    eachBoardPart(this.parts, (part) => part.framesChanged?.());
    this.firstLoad();
  }

  /**
   * Puts the snapshot's board on the scene. The first load draws what is on screen at the view
   * the board opens at first, and the rest a slice a frame, nearest first, with the Loading pill
   * counting the blocks (#160); a board loaded again is put on whole.
   */
  protected putOnScene(scene: BoardScene, snapshot: BoardSnapshot): void {
    const blocks = this.decorate(snapshot.blocks);
    const layers = snapshot.layers ?? [];
    const view = this.internalLoaded ? null : this.firstView(scene, snapshot.startView ?? null);
    this.fullyLoaded = false;
    if (view === null) {
      this.loading.finish();
      scene.load(blocks, snapshot.connectors, layers);
      this.loadedInFull();
      return;
    }
    this.loading.begin(blocks.length);
    scene.loadStaged(blocks, snapshot.connectors, layers, view, (loaded) => {
      this.loading.advance(loaded);
      if (loaded >= blocks.length) this.loadedInFull();
    });
  }

  /**
   * Every block of a load is on the board: its preview is painted once the board is quiet.
   */
  protected loadedInFull(): void {
    this.fullyLoaded = true;
    markOpen("loaded");
    // The blocks off screen arrived after the first view was drawn: the chrome counts them now, so
    // the empty board's card is not left over a board scrolled away from its blocks.
    this.chrome.changed?.();
    this.wakeLoadWaiters();
    this.previewKeeper.changed();
  }

  /**
   * A load that failed: a board stopped after failing too often is offered to reopen;
   * anything else is said as it is.
   */
  protected override failed(error: unknown): void {
    if (error instanceof BridgeError && error.problem === "unavailable") {
      this.chrome.unavailable?.();
      return;
    }
    // A board made by a newer Notorious opens read-only and empty, saying so (#237).
    if (error instanceof BridgeError && error.problem === "newer_format") {
      this.chrome.newerFormat?.();
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    // A board that never opened says so in the Loading pill, with Retry (#160).
    if (this.internalLoaded) this.chrome.message(failure(message));
    else this.loading.fail(message);
  }

  /**
   * A board loaded again after missed events may lack selected blocks someone removed
   * meanwhile: they leave the selection, and the chrome hears of it, as after a removing patch.
   */
  protected keepPresentSelection(scene: BoardScene): void {
    const selected = scene.selection;
    const present = selected.filter((id) => scene.block(id) !== undefined);
    if (present.length !== selected.length) this.select(present);
  }

  /**
   * Who holds which blocks now. When someone takes or lets go of a selected block, the kind
   * instances bring a new version, so the toolbar and an open menu dim or wake their controls.
   */
  protected setLocks(locks: readonly SceneLock[]): void {
    const next = Array.isArray(locks) ? locks : [];
    const changed = heldChanges(this.locks, next);
    this.locks = next;
    this.scene?.setLocks(next, this.session);
    if (changed.size > 0) this.internalInstances.locksChanged(changed);
  }

  protected setPresence(presence: readonly PresenceEntry[]): void {
    this.showOwn(presence.find((entry) => entry.session === this.session));
    const others = presence.filter((entry) => entry.session !== this.session);
    // The plugins' parts hear it before anything else: a running timer's presence comes every
    // second and redraws nothing on the board (samePresence leaves it out).
    eachBoardPart(this.parts, (part) => part.hear?.(others));
    // The core echoes the person's own pointer many times a second; when nobody else moved,
    // nothing is drawn again.
    if (this.others !== null && samePresence(this.others, others)) return;
    this.others = others;
    this.showPeers();
    this.chrome.peers(others);
    eachBoardPart(this.parts, (part) => part.changed?.(others));
  }

  /**
   * Draws the other people's cursors as the plugins' parts leave them, such as the presence
   * plugin's chat messages still within their time (#985).
   */
  protected override showPeers(): void {
    const others = this.others;
    if (others === null) return;
    const now = performance.now();
    let drawn = others;
    eachBoardPart(this.parts, (part) => {
      drawn = part.cursors?.(drawn, now) ?? drawn;
    });
    this.scene?.setPeers(this.drawnPeers(drawn), this.session);
  }

  /**
   * Tells the chrome who the person is on this board when their name or kind first shows or
   * changes (#151).
   */
  protected showOwn(entry: PresenceEntry | undefined): void {
    if (entry === undefined) return;
    const shown = this.ownShown;
    if (shown !== null && shown.name === entry.name && shown.kind === entry.kind) return;
    this.ownShown = { session: entry.session, name: entry.name, kind: entry.kind };
    this.scene?.setSelf(this.self());
    this.chrome.own?.(this.ownShown);
  }

  /**
   * The others as the scene draws them: with their cursors, unless cursors are hidden, when an
   * agent's cursor stays dimmed and a person's goes (#154).
   */
  protected drawnPeers(others: readonly PresenceEntry[]): readonly ShownPeer[] {
    return shownPeers(others, this.internalCursorsShown);
  }

  /**
   * Shows or hides other people's cursors on the board (View, Collaborators' cursors); an agent's
   * stays, dimmed, and who is here still shows in the board bar.
   */
  setCursorsShown(shown: boolean): void {
    if (this.internalCursorsShown === shown) return;
    this.internalCursorsShown = shown;
    this.showPeers();
  }

  get cursorsShown(): boolean {
    return this.internalCursorsShown;
  }

  /**
   * Reads the wheel as the person's device says: "auto", "mouse" or "trackpad", and as their
   * wheel choice says: a mouse wheel pans the board or zooms it.
   */
  setNavigationMode(mode: NavigationMode, wheel: WheelChoice): void {
    this.navigation = mode;
    this.wheel = wheel;
    this.scene?.setNavigationMode(mode, wheel);
  }

  /**
   * Whether another person bringing this one to their view moves it (#184).
   */
  setBringing(allowed: boolean): void {
    this.bringing = allowed;
  }

  /**
   * Shows the selection toolbar on every selection, or only once the keyboard goes to it (#101).
   */
  setToolbarKeyboardOnly(only: boolean): void {
    this.toolbar.keyboardOnly(only);
  }

  /**
   * Joins a released block to the block near it, or leaves blocks as they were dropped (#508).
   */
  setProximityConnect(on: boolean): void {
    this.proximity = on;
  }

  /**
   * Turns smart drawing on or off for this device (#168): with it on, a pen stroke that is clearly
   * a shape, a line between blocks or a scribble over blocks becomes that on release.
   */
  setSmartDrawing(on: boolean): void {
    this.smartDrawing = on;
  }

  /**
   * Turns the pen's pressure on or off for this device (#1100): off, a stylus's pressure is
   * ignored and a line is drawn as a mouse's is.
   */
  setPenPressure(on: boolean): void {
    this.penPressure = on;
    this.scene?.setPenPressure(on);
  }

  /**
   * Turns lining blocks up with each other, with guides, on or off.
   */
  setAlignment(enabled: boolean): void {
    this.alignment = enabled;
    this.scene?.setAlignment(enabled);
  }

  /**
   * Turns Precise selection on or off: every marquee takes only what it covers at least 90 percent
   * (#2965).
   */
  setPreciseSelection(on: boolean): void {
    this.preciseSelection = on;
    this.scene?.setPreciseSelection(on);
  }

  /**
   * One frame's events on the board's topic (#270), in the order they came: every patch merged
   * into one and applied once, then the latest locks and who is here, then each note's latest
   * results. A snapshot comes alone. A patch or results that do not fit their schema ask for a
   * fresh snapshot instead, so the board is never drawn from something it cannot read.
   */
  protected override onEvents(events: readonly PageEvent[]): void {
    const scene = this.scene;
    if (scene === null || this.closed) return;
    // A past moment stays on screen; the live board is read again when it is left.
    if (this.past) return;
    const patches: BoardPatchView[] = [];
    // The latest of each kind of event, in the order of their latest: the locks, who is here,
    // and each note's results.
    const latest = new Map<string, PageEvent>();
    const keep = (key: string, event: PageEvent) => {
      latest.delete(key);
      latest.set(key, event);
    };
    for (const event of events) {
      if (event.name === "board.patch") {
        const patch = readEventData(BOARD_PATCH, event);
        if (patch === null) return this.reload();
        patches.push(patch);
      } else if (event.name === "board.results") {
        const read = readEventData(BOARD_RESULTS, event);
        if (read === null) return this.reload();
        keep(`results ${read.results.block}`, event);
      } else if (event.name === "board.locks" || event.name === "board.presence") {
        keep(event.name, event);
      } else {
        this.onEvent(event);
      }
    }
    const merged = mergePatches(patches);
    if (merged !== null) this.onPatch(scene, merged);
    for (const event of latest.values()) this.onEvent(event);
  }

  /**
   * An event on the board's topic: its snapshot, a patch, the locks, who is here, or a note's
   * results. Each is read against its schema; one that does not fit asks for a fresh snapshot,
   * so the board is never drawn from something it cannot read.
   */
  protected onEvent(event: PageEvent): void {
    const scene = this.scene;
    if (scene === null || this.closed) return;
    if (this.past) return;
    switch (event.name) {
      case "board.snapshot":
        return this.onSnapshot(event);
      case "board.reloaded":
        // The board's worker was restarted: read it again, as after missed events.
        return this.reload();
      case "board.patch": {
        const patch = readEventData(BOARD_PATCH, event);
        return patch === null ? this.reload() : this.onPatch(scene, patch);
      }
      case "board.locks": {
        const locks = readEventData(BOARD_LOCKS, event);
        return locks === null ? this.reload() : this.setLocks(locks.locks);
      }
      case "board.presence": {
        const presence = readEventData(BOARD_PRESENCE, event);
        return presence === null ? this.reload() : this.setPresence(presence.presence);
      }
      case "board.results": {
        const results = readEventData(BOARD_RESULTS, event);
        if (results === null) return this.reload();
        return scene.setResults(
          results.results.block,
          results.results.lines,
          results.results.total,
        );
      }
      case "board.content.window":
        // A window's message goes to its block's view; one that does not read is dropped.
        return this.contentWindows.receive(event.data);
      case "board.image.request": {
        // A request that does not read is left; the agent is told when it times out.
        const request = readEventData(IMAGE_REQUEST, event);
        if (request !== null) void this.agentPictures.answer(request);
        return;
      }
      default:
        // An event a plugin's part reads, such as the voting plugin's `board.votes` (#1010).
        if (!boardPartsEvent(this.parts, event)) this.reload();
    }
  }
}
