/// <reference lib="dom" />
/**
 * @module
 * The overlay (ADR-0562, ADR-0566, ADR-0618): a pick mode that outlines the element under the
 * pointer, numbered pins, and the surfaces a person talks to Claude on (a docked inbox and thread,
 * a floating thread beside a pin, a comment box), drawn with the kit's own components. It lives in a
 * shadow tree on one host element, takes no focus while idle, and routes every event that starts
 * inside it through one capture handler that keeps it from the app (a dialog's focus trap, a
 * canvas shortcut) and hands React a copy.
 */
import { COMPOSER_KEY, DRAFT_KEY } from "./draftStorage.ts";
import { listenHotNotes } from "./hotNote.ts";
import { ownField } from "@notorious/validation";
import type { FeedbackCapture, FeedbackView } from "../schema.ts";
import { RUN_ANYWAY_REPLY, UNDO_MESSAGE } from "../schema.ts";
import { FEEDBACK_MARKER } from "../marker.ts";
import { drawOutline, followBoard, outlineOf, placeOfItem } from "./canvasItems.ts";
import type { FeedbackTransport, Signal } from "./client.ts";
import { ChangeTracker } from "./changeTracker.ts";
import { type DesignEnvironment, DesignMode, forwardDesignActions } from "./design.ts";
import { type DockLayout, dockLayout, type DockSide, NARROW_WINDOW } from "./designDock.ts";
import { boxStateOf } from "./boxState.ts";
import { blockedMark } from "./markBlocked.ts";
import { ISOLATED_EVENTS, PICKED_EVENTS } from "./overlayEvents.ts";
import {
  clampWidth,
  DOCK_KEY,
  DOCK_WIDTH,
  pushPage,
  readDockState,
  rememberSafely,
} from "./dock.ts";
import {
  describeFailure,
  flashOutline,
  isCapture,
  isReducedMotion,
  isTypingIn,
  readStored,
} from "./overlayHelpers.ts";
import { make, waitingCount } from "./parts.ts";
import { PinLayer } from "./pins.ts";
import { ExtraPicks } from "./multiPick.ts";
import { StyleDiffStore } from "./styleDiff.ts";
import { pickableOf } from "./pick.ts";
import { keepOpenThread, savedOpenThread } from "./openThread.ts";
import { OVERLAY_CSS } from "./styles.ts";
import { mountTitleToggle } from "./titleToggle.ts";
import type { InboxFilter } from "./kit/inboxModel.ts";
import { relayEvent } from "./kit/eventRelay.ts";
import {
  mountViews,
  type NoteState,
  type OverlayActions,
  type OverlayViewState,
  type PopoverState,
  ViewStore,
} from "./kit/overlayView.tsx";
import { PageStyles } from "./kit/pageStyles.ts";
import { PictureCache } from "./kit/pictureCache.ts";
import { popoverStateFor } from "./kit/popoverPlace.ts";
import { tokenDuration } from "./kit/primitives.tsx";

/**
 * The key of the auto reload choice in local storage.
 */
export const AUTO_RELOAD_KEY = "notorious.feedback.autoReload";

/**
 * What the overlay needs from the page, so a story can run it on a stand-in.
 */
export interface OverlayEnvironment extends Pick<DesignEnvironment, "motion"> {
  readonly document: Document;
  readonly transport: FeedbackTransport;
  readonly session: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly local: Pick<Storage, "getItem" | "setItem">;
  readonly reload: () => void;
}

/**
 * A comment being written: what was captured at the click, and the words so far.
 */
interface Draft {
  capture: FeedbackCapture;
  target: Element | null;
}

/**
 * The overlay's controller.
 */
export class FeedbackOverlay {
  readonly #env: OverlayEnvironment;
  readonly #changes: ChangeTracker;
  readonly #host: HTMLElement;
  readonly #root: ShadowRoot;
  readonly #layer: HTMLElement;
  readonly #views: HTMLElement;
  readonly #styles: PageStyles;
  readonly #store: ViewStore;
  readonly #highlight: HTMLElement;
  readonly #extras: ExtraPicks;
  readonly #tag: HTMLElement;
  readonly #pins: HTMLElement;
  readonly #pinLayer: PinLayer;
  /**
   * The button this overlay puts in the app's title bar slot, or null while the page has none.
   */
  #titleToggle: HTMLButtonElement | null = null;
  #unmountViews: (() => void) | null = null;
  #items: FeedbackView[] = [];
  #filter: InboxFilter = "all";
  /**
   * The thread opened from the list, or null while the list shows.
   */
  #openId: string | null = null;
  /**
   * The thread whose floating card is open beside its pin, or null.
   */
  #popoverId: string | null = null;
  #dockOpen = false;
  #dockWidth: number = DOCK_WIDTH.initial;
  #dockOverlay = false;
  #dockSide: DockSide = "end";
  #resizing = false;
  #sending = false;
  #picking = false;
  /**
   * True while the next pick opens the design view instead of a comment box (ADR-0639).
   */
  #designing = false;
  readonly #design: DesignMode;
  #online = true;
  #draft: Draft | null = null;
  #boxText = "";
  #boxCount = 0;
  #note: NoteState | null = null;
  #composerText = "";
  #composerFocus = 0;
  #popoverFocus = 0;
  #stops: (() => void)[] = [];
  #frame = 0;
  #pointer: { x: number; y: number } | null = null;
  #pinFrame = 0;
  #listRequest = 0;
  #drawnRequest = 0;
  // True once a list was read; until then nothing is drawn (no empty flash after a reload).
  #listed = false;
  #restored = false;
  #pinObserver: MutationObserver | null = null;
  #stopBoard: (() => void) | null = null;
  readonly #styleDiffs = new StyleDiffStore(() => this.#env.session);
  #reloadTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * How long a surface stays drawn for its exit, read from the kit's token once the overlay is in the page.
   */
  #exitToken = 160;

  constructor(environment: OverlayEnvironment) {
    this.#env = environment;
    this.#changes = new ChangeTracker(environment.transport);
    const document = environment.document;
    // Each part is made here once; the tree is put together and listened to when the overlay starts.
    this.#host = make(document, "div", "");
    this.#host.id = FEEDBACK_MARKER;
    this.#host.setAttribute(`data-${FEEDBACK_MARKER}`, "host");
    this.#root = this.#host.attachShadow({ mode: "open" });
    this.#styles = new PageStyles(document, this.#root, OVERLAY_CSS);
    this.#design = new DesignMode({
      document,
      transport: environment.transport,
      changed: () => this.#push(),
      say: (text) => this.#say(text, false),
      refresh: () => this.refresh(),
      reduced: () => this.#reduced(),
      motion: environment.motion,
    });
    this.#layer = make(document, "div", "layer");
    this.#views = make(document, "div", "views");
    this.#highlight = make(document, "div", "highlight");
    this.#extras = new ExtraPicks(document, this.#layer);
    this.#tag = make(document, "div", "tag");
    this.#pins = make(document, "div", "");
    this.#pinLayer = new PinLayer(document, this.#pins, {
      reduced: () => this.#reduced(),
      diffs: this.#styleDiffs,
    });
    this.#store = new ViewStore(this.#viewState());
    this.#assemble();
  }

  /**
   * The items shown now.
   */
  get items(): readonly FeedbackView[] {
    return this.#items;
  }

  /**
   * True while pick mode is on.
   */
  get picking(): boolean {
    return this.#picking;
  }

  /**
   * The words in the comment box, or null when it is closed.
   */
  get draftText(): string | null {
    return this.#draft === null ? null : this.#boxText;
  }

  /**
   * Puts the overlay in the page and starts listening for the server's signals.
   */
  start(): void {
    // The host sits on the root element, not the body, so the body can be made narrower for the dock.
    const root = this.#env.document.documentElement;
    if (root.contains(this.#host)) return;
    root.append(this.#host);
    this.#styles.start();
    this.#exitToken = tokenDuration(this.#layer, "--duration-swap", 160);
    this.#unmountViews = mountViews(this.#views, this.#store, this.#actions);
    const view = this.#env.document.defaultView;
    for (const type of ISOLATED_EVENTS) view?.addEventListener(type, this.#inside, true);
    // A wheel listener is passive, so the board's scrolling and zooming never wait on the overlay.
    view?.addEventListener("wheel", this.#inside, { capture: true, passive: true });
    this.#stops.push(
      this.#env.transport.listen(this.#signal, this.#state),
      // What hot apply did to the page (ADR-0641): a component updated in place, or why it reloaded.
      listenHotNotes(this.#env.document, this.#env.session, (text) => this.#say(text, false)),
    );
    // A tab hidden or restored from the cache may have missed signals: it reads the list when shown.
    this.#env.document.addEventListener("visibilitychange", this.#shown);
    this.#env.document.defaultView?.addEventListener("pageshow", this.#shown);
    this.#watchPins(true);
    this.#mountTitleToggle();
    this.#restoreDraft();
    this.#restoreComposer();
    const saved = readDockState(this.#env.local.getItem(DOCK_KEY));
    this.#dockWidth = saved.width;
    if (saved.open) this.#setDock(true, false);
    this.#push();
    void this.refresh();
  }

  /**
   * Takes the overlay out of the page and stops every listener and timer.
   */
  stop(): void {
    this.#design.close();
    this.#setPicking(false);
    if (this.#dockOpen) pushPage(this.#env.document, false, 0);
    this.#watchPins(false);
    clearTimeout(this.#reloadTimer);
    for (const stop of this.#stops.splice(0)) stop();
    this.#env.document.removeEventListener("visibilitychange", this.#shown);
    this.#env.document.defaultView?.removeEventListener("pageshow", this.#shown);
    const view = this.#env.document.defaultView;
    for (const type of ISOLATED_EVENTS) view?.removeEventListener(type, this.#inside, true);
    view?.removeEventListener("wheel", this.#inside, true);
    this.#unmountViews?.();
    this.#unmountViews = null;
    this.#styles.stop();
    this.#host.remove();
  }

  /**
   * Reads the list again and draws it.
   */
  async refresh(): Promise<void> {
    // Answers can come back in any order: one is drawn only if newer than the last, never a late one.
    const request = ++this.#listRequest;
    const answer = await this.#env.transport.list();
    if (request < this.#drawnRequest) return;
    this.#drawnRequest = request;
    if (!answer.ok) {
      // A server that cannot be reached shows the empty list and its note, as before.
      this.#listed = true;
      this.#render();
      return this.#say(
        `Feedback is waiting for its server. Your comments and drafts are safe. ${answer.reason}.`,
        false,
      );
    }
    this.#items = answer.value;
    if (!this.#restored && this.#openId === null) {
      // The first list after a reload opens the thread the owner was reading, without scrolling.
      this.#openId = savedOpenThread(this.#env.session, this.#items);
    }
    this.#restored = true;
    this.#listed = true;
    if (this.#openId !== null && !this.#items.some((view) => view.id === this.#openId)) {
      this.#openId = null;
      keepOpenThread(this.#env.session, null);
    }
    if (this.#popoverId !== null && !this.#items.some((view) => view.id === this.#popoverId)) {
      this.#popoverId = null;
    }
    this.#hideNote();
    await this.#changes.load([this.#openId, this.#popoverId]);
    this.#render();
    await this.#design.threadsChanged(this.#items);
  }

  // Done or Revert on a thread; a refusal is told in the server's plain words.
  async #conclude(id: string, action: "done" | "revert"): Promise<void> {
    const answer = await this.#changes.conclude(id, action, () => this.#push());
    if (answer === null) return;
    await this.refresh();
    if (!answer.ok) this.#say(answer.reason, false);
  }

  /**
   * Turns design mode's pick on or off: the next click opens the design view in the panel.
   */
  toggleDesigning(): void {
    if (this.#picking && this.#designing) return this.#setPicking(false);
    this.#designing = true;
    if (this.#narrow() && this.#dockOpen) this.#setDock(false, false);
    if (this.#picking) return this.#push();
    this.#setPicking(true);
  }

  /**
   * Turns pick mode on or off from the keyboard or the panel.
   */
  togglePicking(): void {
    this.#setPicking(!this.#picking);
  }

  #assemble(): void {
    // The tree is built once: the pick outline and its tag, the pins and the kit's surfaces.
    this.#highlight.hidden = true;
    this.#tag.hidden = true;
    this.#layer.append(this.#pins, this.#highlight, this.#tag, this.#views);
    this.#root.append(this.#layer);
  }

  /**
   * What the actions of the surfaces do. Each is one short call below.
   */
  readonly #actions: OverlayActions = {
    open: (id) => this.#openThread(id),
    back: () => this.#openThread(null),
    close: () => this.#hidePopover(),
    filter: (filter) => {
      this.#filter = filter;
      this.#push();
    },
    pick: () => this.togglePicking(),
    design: () => this.toggleDesigning(),
    designView: forwardDesignActions(() => this.#design),
    undo: () => void this.#env.transport.message(UNDO_MESSAGE),
    collapse: () => this.#setDock(false, true),
    toggleDock: () => this.#setDock(!this.#dockOpen, true),
    locate: (id) => this.#locate(id),
    stop: (id) => void this.#stop(id),
    reopen: (id) => void this.#act(id, "reopen"),
    dismiss: (id) => void this.#act(id, "dismiss"),
    runAnyway: (id) => void this.#runAnyway(id),
    changeOf: (id) => this.#changes.states.get(id),
    conclude: (id, action) => void this.#conclude(id, action),
    send: (id, text) => this.#sendWords(id, text),
    draft: (id, text) => this.#keepComposer(id, text),
    pictures: new PictureCache((id, imageId) => this.#readPicture(id, imageId)),
    styleDiffs: this.#styleDiffs,
    reload: () => this.#env.reload(),
    dismissNote: () => this.#hideNote(true),
    sendBox: (text) => this.#send(text),
    draftBox: (text) => {
      this.#boxText = text;
      this.#saveDraft();
    },
    cancelBox: () => this.#closeBox(),
  };

  readonly #reduced = (): boolean => isReducedMotion(this.#env.document);

  /**
   * The state the surfaces draw, from what the controller holds.
   */
  #viewState(): OverlayViewState {
    // Everything the surfaces draw, in one plain object.
    const spot = this.#popoverId === null ? null : this.#popoverSpot(this.#popoverId);
    return {
      listed: this.#listed,
      dockOpen: this.#dockOpen,
      dockWidth: this.#dockLayout().width,
      dockSide: this.#dockSide,
      views: this.#items,
      filter: this.#filter,
      openId: this.#openId,
      picking: this.#picking,
      designing: this.#designing,
      online: this.#online,
      waiting: waitingCount(this.#items),
      note: this.#note,
      handleVisible: !this.#dockOpen && this.#titleToggle === null && !this.#picking,
      exitMs: this.#reduced() ? 0 : this.#exitToken,
      composerText: this.#composerText,
      composerFocus: this.#composerFocus,
      popoverFocus: this.#popoverFocus,
      popover: spot,
      box: this.#draft === null
        ? null
        : boxStateOf(this.#draft.capture, this.#windowSize(), this.#boxCount, this.#boxText),
      design: this.#design.state,
      designMark: blockedMark(this.#design.mark(), this.#root, this.#env.document),
      area: this.#dockLayout().area,
    };
  }

  #push(): void {
    const layout = this.#dockLayout();
    this.#dockSide = layout.side;
    if (layout.overlay !== this.#dockOverlay) {
      this.#dockOverlay = layout.overlay;
      pushPage(this.#env.document, this.#dockOpen && !layout.overlay, this.#dockWidth);
    }
    this.#layer.dataset["reduced"] = String(this.#reduced());
    this.#store.set(this.#viewState());
  }

  // The one handler for every event that starts inside the overlay: it acts on the event, hands the
  // kit a copy, then keeps the event from the page, so the app's shortcuts and dialog focus traps
  // never see it.
  readonly #inside = (event: Event): void => {
    try {
      this.#route(event);
    } catch (error) {
      this.#say(`The feedback tool hit a problem and carries on: ${describeFailure(error)}`, false);
    }
  };

  #route(event: Event): void {
    const path = event.composedPath();
    const source = path[0];
    if (event.type === "keydown" && this.#shortcut(event)) return;
    if (!path.includes(this.#host)) return this.#outside(event);
    const element = source instanceof Element ? source : null;
    if (event.type === "pointerdown" && element?.closest("[data-resizer]")) {
      this.#startResize(event);
    }
    if (event.type === "pointerup" || event.type === "pointercancel") this.#resizing = false;
    if (event.type === "click" && element !== null) this.#click(element);
    if (event.type === "keydown" && event instanceof KeyboardEvent) this.#key(event, element);
    // Text in a field or in a conversation can be selected; everything else keeps the page's focus.
    const field = element !== null && element.closest("textarea, input, .log") !== null;
    if (!field && (event.type === "mousedown" || event.type === "pointerdown")) {
      event.preventDefault();
    }
    // The kit's components hear a copy that cannot leave the overlay; a handler that cancels it
    // cancels the event.
    relayEvent(event);
    // Immediate, so a listener the app put on the window before this one hears nothing more of it.
    event.stopImmediatePropagation();
  }

  #outside(event: Event): void {
    if (!this.#picking) return;
    if (event.type === "keydown" && event instanceof KeyboardEvent && event.key === "Escape") {
      if (this.#draft === null) this.#setPicking(false);
      return;
    }
    const keyed = event instanceof KeyboardEvent ? this.#extras.keyClick(event) : null;
    const clicked = event.type === "click" && event instanceof MouseEvent ? event : null;
    if (keyed === null && clicked === null && !PICKED_EVENTS.includes(event.type)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (keyed !== null) this.#pick(keyed.click, keyed.target);
    else if (clicked !== null) this.#pick(clicked);
  }

  #shortcut(event: Event): boolean {
    if (!(event instanceof KeyboardEvent)) return false;
    const source = event.composedPath()[0];
    if (this.#design.keydown(event, source instanceof Element ? source : null)) return true;
    if (!(event.altKey && event.shiftKey)) return false;
    // Alt+Shift+F picks an element, Alt+Shift+D picks one for design variations; Alt+Shift+P opens
    // or collapses the panel.
    if (!["KeyF", "KeyP", "KeyD"].includes(event.code)) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.code === "KeyF") this.togglePicking();
    else if (event.code === "KeyD") this.toggleDesigning();
    else this.#setDock(!this.#dockOpen, true);
    return true;
  }

  #click(source: Element): void {
    // A pin names its action; everything else the kit's components handle themselves.
    const button = source.closest("[data-action]");
    if (!(button instanceof HTMLElement)) return;
    if (button.dataset["action"] === "show-thread") this.#showPopover(button.dataset["id"] ?? "");
  }

  #key(event: KeyboardEvent, source: Element | null): void {
    if (source?.closest("[data-resizer]")) return this.#resizeKey(event);
    // Escape closes the thread from anywhere inside it but its own field, which decides for itself
    // (it leaves, and never stops a run); focus goes back to its pin.
    if (
      event.key === "Escape" && source?.closest(".popover") &&
      source.closest("textarea") === null
    ) {
      return this.#hidePopover();
    }
    // Tab from the open thread's pin goes into the thread, which is not next to it in the tree.
    if (event.key === "Tab" && !event.shiftKey && source instanceof HTMLElement) {
      const id = source.dataset["id"];
      if (
        id !== undefined && id === this.#popoverId && source.dataset["action"] === "show-thread"
      ) {
        event.preventDefault();
        this.#popoverFocus += 1;
        this.#push();
      }
    }
  }

  /**
   * One picture's bytes from the server, or null when the transport cannot give it (ADR-0621).
   */
  async #readPicture(id: string, imageId: string): Promise<Blob | null> {
    const answer = await this.#env.transport.loadPicture?.(id, imageId);
    return answer !== undefined && answer.ok ? answer.value : null;
  }

  /**
   * Stops the run on a thread: the loop hears the owner's note and ends the run.
   */
  async #stop(id: string): Promise<void> {
    const answer = await this.#env.transport.act(id, "stop");
    if (!answer.ok) return this.#say(`The run was not stopped. ${answer.reason}.`, false);
    await this.refresh();
  }

  #resizeKey(event: KeyboardEvent): void {
    // The panel sits at the end side: the edge moves toward the start to grow it.
    const grow = event.key === "ArrowLeft" ? 1 : event.key === "ArrowRight" ? -1 : 0;
    if (grow === 0) return;
    event.preventDefault();
    this.#resizeTo(this.#dockWidth + grow * DOCK_WIDTH.step * (event.shiftKey ? 4 : 1), true);
  }

  #startResize(event: Event): void {
    if (!(event instanceof PointerEvent)) return;
    this.#resizing = true;
    const target = event.composedPath()[0];
    if (target instanceof Element) target.setPointerCapture(event.pointerId);
    const view = this.#env.document.defaultView;
    const follow = (move: Event): void => {
      if (!this.#resizing || !(move instanceof PointerEvent)) {
        view?.removeEventListener("pointermove", follow, true);
        if (this.#dockOpen) this.#resizeTo(this.#dockWidth, true);
        return;
      }
      this.#resizeTo((view?.innerWidth ?? 0) - move.clientX, false);
    };
    view?.addEventListener("pointermove", follow, true);
  }

  #resizeTo(width: number, notify: boolean): void {
    const view = this.#env.document.defaultView;
    this.#dockWidth = clampWidth(width, view?.innerWidth ?? 1_200);
    pushPage(this.#env.document, this.#dockOpen && !this.#dockOverlay, this.#dockWidth, notify);
    if (notify) this.#saveDock();
    this.#push();
  }

  #saveDock(): void {
    rememberSafely(
      this.#env.local,
      DOCK_KEY,
      JSON.stringify({ open: this.#dockOpen, width: this.#dockWidth }),
    );
  }

  /**
   * Opens a thread from the list, or goes back to the list with null. An open thread owns the
   * composer: what is sent goes to that thread, so the agent keeps its context. Opening a thread
   * also shows its element on the page.
   */
  #openThread(id: string | null): void {
    const found = id !== null && this.#items.some((view) => view.id === id);
    this.#openId = found ? id : null;
    this.#composerText = "";
    this.#env.session.removeItem(COMPOSER_KEY);
    keepOpenThread(this.#env.session, this.#openId);
    void this.#changes.load([this.#openId, this.#popoverId]).then(() => this.#push());
    if (this.#openId !== null) {
      this.#composerFocus += 1;
      this.#locate(this.#openId);
    }
    this.#push();
  }

  #setDock(open: boolean, byPerson: boolean): void {
    this.#dockOpen = open;
    this.#titleToggle?.setAttribute("aria-pressed", String(open));
    pushPage(this.#env.document, open && !this.#dockOverlay, this.#dockWidth);
    this.#saveDock();
    // Focus moves only when the person asked (byPerson): into the field on open, back to the
    // inbox button on close.
    if (byPerson && open) this.#composerFocus += 1;
    this.#push();
    if (byPerson && !open) this.#focusToggle();
  }

  /**
   * Gives focus back to the control that opens the inbox: the title bar button, else the handle.
   */
  #focusToggle(): void {
    if (this.#titleToggle !== null) return this.#titleToggle.focus();
    requestAnimationFrame(() => {
      this.#root.querySelector<HTMLElement>(".handle button")?.focus();
    });
  }

  #setPicking(on: boolean): void {
    if (!on) this.#designing = false;
    if (this.#picking === on) return this.#push();
    this.#picking = on;
    const view = this.#env.document.defaultView;
    if (on) {
      view?.addEventListener("pointermove", this.#move, { capture: true, passive: true });
      for (const type of [...PICKED_EVENTS, "click", "keydown"]) {
        view?.addEventListener(type, this.#inside, true);
      }
      if (!(this.#designing && this.#narrow())) this.#setDock(true, false);
    } else {
      view?.removeEventListener("pointermove", this.#move, true);
      this.#highlight.hidden = true;
      this.#tag.hidden = true;
      this.#extras.clear();
    }
    this.#push();
  }

  readonly #move = (event: Event): void => {
    if (!(event instanceof PointerEvent)) return;
    this.#pointer = { x: event.clientX, y: event.clientY };
    if (this.#frame !== 0) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      const at = this.#pointer;
      // A frame still waiting when the pick ends draws nothing.
      if (at !== null && this.#picking) this.#outline(this.#under(at.x, at.y), at);
    });
  };

  #under(x: number, y: number): Element | null {
    const found = this.#env.document.elementFromPoint(x, y);
    // The label or icon inside a control means the control, for the outline and for the pick alike.
    return found === null || found === this.#host ? null : pickableOf(found);
  }

  #outline(element: Element | null, pointer?: { x: number; y: number }): void {
    // Over the board's canvas the outline is the item the board draws there, not the whole canvas.
    const outline = element === null ? null : outlineOf(this.#env.document, element, pointer);
    drawOutline(this.#highlight, this.#tag, outline);
  }

  #pick(event: MouseEvent, found?: Element): void {
    const target = found ?? this.#under(event.clientX, event.clientY);
    if (target === null) return;
    const capture = this.#extras.pick(target, event);
    if (capture === null) return;
    if (!this.#designing) return this.#openBox({ capture, target }, "");
    // A pick for design variations opens the design view in the panel, and pick mode ends.
    this.#setPicking(false);
    this.#design.begin(capture, target);
    if (!this.#dockOpen) this.#setDock(true, false);
  }

  #narrow(): boolean {
    return (this.#env.document.defaultView?.innerWidth ?? NARROW_WINDOW) < NARROW_WINDOW;
  }

  #openBox(draft: Draft, text: string): void {
    this.#draft = draft;
    this.#boxText = text;
    this.#boxCount += 1;
    this.#saveDraft();
    this.#push();
  }

  #closeBox(): void {
    this.#draft = null;
    this.#boxText = "";
    this.#env.session.removeItem(DRAFT_KEY);
    this.#push();
  }

  /**
   * Sends the comment in the box; answers whether it went, so the field is emptied only then.
   */
  async #send(words: string): Promise<boolean> {
    const draft = this.#draft;
    const comment = words.trim();
    if (draft === null || comment === "" || this.#sending) return false;
    // One send at a time: a second Enter while the first is on its way would post the comment twice.
    this.#sending = true;
    const answer = await this.#env.transport.submit({ ...draft.capture, comment }).finally(() => {
      this.#sending = false;
    });
    if (!answer.ok) {
      this.#say(`Your comment was not sent, and your words are kept. ${answer.reason}.`, false);
      return false;
    }
    this.#closeBox();
    await this.refresh();
    return true;
  }

  async #act(id: string, action: "reopen" | "dismiss"): Promise<void> {
    const answer = await this.#env.transport.act(id, action);
    if (!answer.ok) this.#say(`That did not go through. ${answer.reason}.`, false);
    await this.refresh();
  }

  async #runAnyway(id: string): Promise<void> {
    const answer = await this.#env.transport.reply(id, RUN_ANYWAY_REPLY);
    if (!answer.ok) this.#say(`That did not go through. ${answer.reason}.`, false);
    await this.refresh();
  }

  /**
   * Sends words on a thread, or to Claude with no thread; answers whether they went.
   */
  async #sendWords(id: string | null, words: string): Promise<boolean> {
    const text = words.trim();
    if (text === "" || this.#sending) return false;
    // One send at a time, so a double Enter sends the words once.
    this.#sending = true;
    const sent = id === null
      ? this.#env.transport.message(text)
      : this.#env.transport.reply(id, text);
    const answer = await sent.finally(() => {
      this.#sending = false;
    });
    if (!answer.ok) {
      this.#say(`Your message was not sent, and your words are kept. ${answer.reason}.`, false);
      return false;
    }
    this.#keepComposer(id, "");
    await this.refresh();
    return true;
  }

  /**
   * Remembers the unsent words of a composer, so a reload loses nothing and the page is not
   * reloaded under them.
   */
  #keepComposer(id: string | null, text: string): void {
    if (id === this.#openId) this.#composerText = text.slice(0, 4_000);
    this.#unsent.set(id, text);
    if (id !== this.#openId) return;
    if (text === "") return this.#env.session.removeItem(COMPOSER_KEY);
    rememberSafely(
      this.#env.session,
      COMPOSER_KEY,
      JSON.stringify({ text: text.slice(0, 4_000), replyTo: id }),
    );
  }

  /**
   * The unsent words of each composer, by the thread it replies on (null for a message to Claude).
   */
  readonly #unsent = new Map<string | null, string>();

  #locate(id: string): void {
    const view = this.#items.find((item) => item.id === id);
    if (view === undefined) return;
    const found = this.#resolve(view);
    const box = view.capture?.element.box;
    if (found === null && box === undefined) return;
    const reduced = this.#env.document.defaultView?.matchMedia("(prefers-reduced-motion: reduce)");
    found?.scrollIntoView({ block: "center", behavior: reduced?.matches ? "auto" : "smooth" });
    flashOutline(
      this.#highlight,
      () => placeOfItem(this.#env.document, view)?.screen ?? found?.getBoundingClientRect() ?? box,
      reduced?.matches === true,
      () => this.#picking,
    );
  }

  #resolve(view: FeedbackView): Element | null {
    return this.#pinLayer.resolve(view);
  }

  readonly #signal = (signal: Signal): void => {
    if (signal.type === "hello" || signal.type === "changed") void this.refresh();
    if (signal.type === "fixed") void this.#fixed();
  };

  readonly #shown = (): void => {
    if (this.#env.document.visibilityState !== "hidden") void this.refresh();
  };

  readonly #state = (online: boolean): void => {
    // Undo is a message to the agent, so it waits for the server.
    this.#online = online;
    this.#push();
    if (online) {
      void this.refresh();
    } else {
      this.#say("Feedback is waiting for its server. Your comments and drafts are safe.", false);
    }
  };

  async #fixed(): Promise<void> {
    await this.refresh();
    // A page the live channel keeps current has already updated itself; reloading again would
    // only throw its view state away.
    if (Reflect.get(globalThis, "notoriousDevLive") === true) return;
    if (this.#env.local.getItem(AUTO_RELOAD_KEY) === "off") {
      return this.#say("A fix is ready.", true);
    }
    this.#reloadWhenIdle();
  }

  // The page reloads only when nobody is working in it: while the owner picks, writes a comment
  // or types in the app, a visible note says a fix is ready and the check is retried each second.
  #reloadWhenIdle(): void {
    if (this.#reloadTimer !== undefined) return;
    const attempt = () => {
      if (this.#busy()) {
        this.#say("A fix is ready. The page reloads when you stop typing or picking.", true);
        this.#reloadTimer = setTimeout(attempt, 1_000);
      } else {
        this.#reloadTimer = undefined;
        this.#env.reload();
      }
    };
    this.#reloadTimer = setTimeout(attempt, 400);
  }

  /**
   * True while the owner is working: picking, writing a comment or a reply, or typing in the app (a
   * text field, an editable block, or the code editor).
   */
  #busy(): boolean {
    if (this.#picking || this.#draft !== null || this.#design.state !== null) return true;
    if ([...this.#unsent.values()].some((text) => text !== "")) return true;
    const document = this.#env.document;
    const active = document.activeElement;
    return isTypingIn(active) ||
      document.querySelector(".cm-focused, [contenteditable='true']:focus-within") !== null;
  }

  #say(text: string, withReload: boolean): void {
    this.#note = { text, reload: withReload };
    this.#push();
  }

  #hideNote(force = false): void {
    if (this.#note === null || (this.#note.reload && !force)) return;
    this.#note = null;
    this.#push();
  }

  #saveDraft(): void {
    if (this.#draft === null) return;
    rememberSafely(
      this.#env.session,
      DRAFT_KEY,
      JSON.stringify({ capture: this.#draft.capture, text: this.#boxText.slice(0, 4_000) }),
    );
  }

  #restoreComposer(): void {
    const stored = readStored(this.#env.session, COMPOSER_KEY);
    const text = ownField(stored, "text");
    const replyTo = ownField(stored, "replyTo");
    if (typeof text !== "string") return;
    this.#composerText = text.slice(0, 4_000);
    this.#openId = typeof replyTo === "string" ? replyTo : null;
    this.#unsent.set(this.#openId, this.#composerText);
  }

  #restoreDraft(): void {
    const stored = readStored(this.#env.session, DRAFT_KEY);
    const text = ownField(stored, "text");
    const capture = ownField(stored, "capture");
    if (typeof text === "string" && isCapture(capture)) {
      this.#openBox({ capture, target: null }, text);
    }
  }

  #render(): void {
    this.#push();
    this.#renderPins();
  }

  /**
   * Keeps the pins on their elements without a timer: a scroll, a resize or a change of the page
   * schedules one redraw on the next frame, and nothing runs while the page is still.
   */
  #watchPins(on: boolean): void {
    const view = this.#env.document.defaultView;
    const body = this.#env.document.body;
    view?.removeEventListener("scroll", this.#schedulePins, true);
    view?.removeEventListener("resize", this.#schedulePins);
    this.#stopBoard?.();
    this.#stopBoard = null;
    this.#pinLayer.watchStyleSwaps(on && view !== undefined ? view : null);
    this.#pinObserver?.disconnect();
    this.#pinObserver = null;
    if (!on || view === null || view === undefined) return;
    view.addEventListener("scroll", this.#schedulePins, { capture: true, passive: true });
    view.addEventListener("resize", this.#schedulePins, { passive: true });
    this.#stopBoard = followBoard(this.#env.document, () => this.#items, this.#schedulePins);
    if (body === null) return;
    this.#pinObserver = new MutationObserver(() => {
      this.#pinLayer.invalidate();
      this.#schedulePins();
    });
    this.#pinObserver.observe(body, { childList: true, subtree: true, attributes: true });
  }

  /**
   * Puts the inbox toggle in the title bar's slot (`[data-title-items]`) when the page has one, and
   * takes the floating handle away while the toggle is there; the handle returns if the slot goes.
   * A page with no title bar, or none yet, keeps the handle.
   */
  #mountTitleToggle(): void {
    const dockOpen = this.#dockOpen;
    const mounted = mountTitleToggle(this.#env.document, this.#titleToggle, dockOpen, () => {
      this.#setDock(!this.#dockOpen, false);
    });
    this.#titleToggle = mounted.toggle;
    if (mounted.changed) this.#push();
  }

  readonly #schedulePins = (): void => {
    if (this.#pinFrame !== 0) return;
    this.#pinFrame = requestAnimationFrame(() => {
      this.#pinFrame = 0;
      this.#mountTitleToggle();
      this.#renderPins();
    });
  };

  #renderPins(): void {
    const designId = this.#design.threadId;
    this.#pinLayer.render(this.#items.filter((view) => view.id !== designId), this.#windowSize());
    const placed = this.#popoverId !== null || this.#draft !== null;
    if (placed || this.#design.state !== null) this.#push();
  }

  #windowSize(): { width: number; height: number } {
    return this.#dockLayout().area;
  }

  #dockLayout(): DockLayout {
    const view = this.#env.document.defaultView;
    const box = this.#design.mark()?.box;
    return dockLayout({
      viewport: { width: view?.innerWidth ?? 800, height: view?.innerHeight ?? 600 },
      open: this.#dockOpen,
      width: this.#dockWidth,
      designing: this.#designing || this.#design.state !== null,
      center: box === undefined ? null : box.x + box.width / 2,
      side: this.#dockSide,
    });
  }

  /**
   * Where the floating thread of `id` sits beside its pin, or null when it has no item to show.
   */
  #popoverSpot(id: string): PopoverState | null {
    const view = this.#items.find((item) => item.id === id);
    if (view === undefined) return null;
    const size = this.#windowSize();
    const spot = this.#pinLayer.spot(view, size);
    return popoverStateFor(id, spot.pin, size, spot.missing, this.#pinLayer.groupOf(id));
  }

  /**
   * Opens the floating thread beside the pin of `id`, or closes it when it is already open there.
   */
  #showPopover(id: string): void {
    if (this.#popoverId === id) return this.#hidePopover();
    if (!this.#items.some((item) => item.id === id)) return;
    this.#popoverId = id;
    this.#popoverFocus += 1;
    this.#push();
  }

  #hidePopover(): void {
    const id = this.#popoverId;
    if (id === null) return;
    const active = this.#root.activeElement;
    const hadFocus = (active?.closest(".popover") ?? null) !== null;
    this.#popoverId = null;
    this.#push();
    // Focus the person had in the thread goes back to its pin, never to the page's top.
    if (hadFocus) this.#pinLayer.pinOf(id)?.focus();
  }
}
