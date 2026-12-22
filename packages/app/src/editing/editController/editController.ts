/**
 * @module
 *
 * The edit controller: opens, runs and closes the one edit a person has open, as a session of command calls.
 */
import { type BoardMessage, failure } from "../../boardMessage.ts";
import { isBlankText, type MarkdownFormat } from "@notorious/commands";
import { keepKeysFor, PendingKeys } from "../pendingKeys.ts";
import { foreignEvent } from "../../keyboard/eventOrigin.ts";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";
import {
  blockDefinition,
  type ConvertibleKind,
  type InlineMark,
  type ListStyle,
} from "@notorious/model/blocks";
import type { Point, Rect, SceneBlock } from "@notorious/canvas";
import type { CommandCall } from "../../edits.ts";
import { newItemId } from "../../edits.ts";
import type {
  BlockKindView,
  EditedText,
  EditRequest,
  EditSession,
  EditTarget,
  EditValues,
  LeaveReason,
  SlashMenuView,
} from "../../blocks/shared/contract.ts";
import { viewOf } from "../../blocks/registry.ts";
import { commandsFor, textOf } from "../fieldSync.ts";
import { changeBetween } from "../fieldSync.ts";
import { removalMessage, type Remover } from "../removalMessage.ts";
import { EditLease } from "../editLease.ts";
import { MAP_OF, NEXT_OF } from "../leaveKinds.ts";
import { SessionLink } from "../sessionLink.ts";
import { LinkFields } from "../linkFields.ts";
import { SlashMenus } from "../slashMenus.ts";
import { SessionSender } from "../sessionSender.ts";
import { lockedHint } from "../../lockSelection.ts";
import { translate } from "../../language.ts";
import { kindNoun } from "../../blocks/shared/kindNoun.ts";
import { BridgeError } from "../../bridge.ts";
import { currentPlatform } from "../../keyboard/keyPress.ts";
import type {
  EditHost,
  EditInstances,
  EditPatch,
  EditPhase,
  EditSurface,
  OpenEdit,
  Opening,
  Running,
} from "./editTypes.ts";

/**
 * How long an edit waits for a block on its way, in milliseconds: long, for a slow core.
 */
export const OPENING_MS = 10_000;

/**
 * How often, and for how long, the controller looks for the board to show a lock it broke
 * gone, in milliseconds.
 */
const BREAK_POLL_MS = 50;

/**
 * The buttons whose press only moves the view, or opens the menu once it turns out to be a
 * click: the middle button and the right one. Their press never ends an edit.
 */
const VIEW_BUTTONS: ReadonlySet<unknown> = new Set([1, 2]);

/**
 * Whether a press ends an edit: the main button, a pen or a touch, never a button that pans.
 */
export function pressLeaves(event: Event): boolean {
  // A press from a pen, a touch or an older webview may carry no button: it ends the edit.
  return !VIEW_BUTTONS.has(Reflect.get(event, "button"));
}

/**
 * What a press on an edit may land on that keeps its own press: a field, or a control the kind
 * draws in its editor.
 */
const OWN_PRESS = "[data-edit-field], button, input, textarea, select, a[href]";

/**
 * Whether an edit that ended left its block empty and the kind removes it then (#172): every
 * field the kind edits reads blank, as the edit left it or, for a field it never changed, as it
 * opened.
 */
export function leftEmpty(
  view: Pick<BlockKindView, "editing">,
  session: Pick<EditSession, "opened">,
  values: EditValues,
): boolean {
  const editing = view.editing;
  if (editing?.removesWhenEmpty !== true) return false;
  return editing.fields.every((field) => isBlankText(values[field] ?? session.opened[field] ?? ""));
}

/**
 * A new session id, which is also the group its changes carry: `e-` and twelve letters and
 * digits.
 */
export function newSessionId(random: () => number = Math.random): string {
  return `e-${newItemId("b", random).slice(1)}`;
}

/**
 * The one editing lifecycle of a board.
 */
export class EditController {
  readonly #host: EditHost;
  readonly #instances: EditInstances;
  readonly #views: (kind: unknown) => BlockKindView | undefined;
  readonly #listeners = new Set<() => void>();
  /**
   * Those who hear the formats where the person is change (#203): the context toolbar.
   */
  readonly #formatListeners = new Set<() => void>();
  #running: Running | null = null;
  #opening: Opening | null = null;
  #current: OpenEdit | null = null;
  #surface: { element: EditSurface; stop: () => void } | null = null;
  readonly #draining = new Set<Promise<boolean>>();
  /**
   * Text the board refused, by block, kept for the board's session and opened again by the next
   * edit of the block.
   */
  readonly #drafts = new Map<string, EditValues>();
  #closed = false;
  /**
   * The link field of the open edit (Ctrl+K, #170).
   */
  readonly links: LinkFields = new LinkFields(() => this.#running?.edit.link ?? null);
  /**
   * The slash menu of the open edit (`/` alone on a line, #489).
   */
  readonly slash: SlashMenus = new SlashMenus();

  constructor(
    host: EditHost,
    instances: EditInstances,
    views: (kind: unknown) => BlockKindView | undefined = viewOf,
  ) {
    this.#host = host;
    this.#instances = instances;
    this.#views = views;
  }

  get phase(): EditPhase {
    if (this.#running !== null) return "editing";
    return this.#opening === null ? "idle" : "opening";
  }

  /**
   * The edit on screen, the same object for as long as it lasts, for `useSyncExternalStore`.
   */
  current = (): OpenEdit | null => this.#current;

  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #notify(): void {
    this.links.follow();
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * What the text being edited holds where the person is (#203): each mark on, off or mixed over
   * the selection or at the caret, the list lines and a note's Markdown; null with no edit open.
   * The same object while nothing it holds changed, for the toolbar's composition.
   */
  formats = (): EditedText | null => this.#running?.edit.link.formats() ?? null;

  /**
   * Hears the formats change: the caret moved, text typed, a mark set, another field focused.
   */
  subscribeFormats = (listener: () => void): () => void => {
    this.#formatListeners.add(listener);
    return () => this.#formatListeners.delete(listener);
  };

  #formatsChanged(): void {
    for (const listener of [...this.#formatListeners]) listener();
  }

  /**
   * Opens an edit with `typed`, keys pressed as its block was made; false, saying why, if refused.
   */
  enter(target: EditTarget, request: EditRequest, typed = new PendingKeys()): boolean {
    if (this.#closed || target.item !== "block" || typeof target.id !== "string") return false;
    const id = target.id;
    const running = this.#running;
    if (running !== null && running.edit.session.target.id === id) return true;
    if (this.#host.busy()) return false;
    const holder = this.#host.lockedBy(id);
    const known = this.#host.block(id);
    if (holder !== undefined) {
      this.#refuseHeld(target, request, holder, this.#noun(known?.kind));
      return false;
    }
    // A block locked in place opens no editor; the status line says how to unlock it (#136).
    if (known?.locked === true) {
      this.#host.say(failure(lockedHint(currentPlatform())));
      return false;
    }
    this.leave("switch");
    if (known === undefined) return this.#wait(target, request, typed);
    return this.#open(known, request, typed);
  }

  /**
   * Says who holds the block. A lock an agent holds comes with **Break lock** (people outrank
   * agents), which breaks it and then opens the edit that was asked for; a person's lock is
   * theirs to let go of (#143, ADR-0187).
   */
  #refuseHeld(target: EditTarget, request: EditRequest, holder: string, noun: string): void {
    const message = translate("edit.heldBy", { holder, noun });
    const breakLock = this.#host.breakLock;
    const id = target.id;
    if (breakLock === undefined || this.#host.lockHolder?.(id)?.kind !== "agent") {
      this.#host.say(failure(message));
      return;
    }
    this.#host.say(failure(message), {
      label: translate("edit.breakLock"),
      run: () => void this.#breakThenEnter(target, request, breakLock, noun),
    });
  }

  /**
   * Breaks the agent's lock on the block and opens the edit once the board's lock table, which
   * arrives a moment after the answer, shows the block free; says why when it is refused or the
   * block is not free within a second.
   */
  async #breakThenEnter(
    target: EditTarget,
    request: EditRequest,
    breakLock: NonNullable<EditHost["breakLock"]>,
    noun: string,
  ): Promise<void> {
    const id = target.id;
    let outcome: Awaited<ReturnType<typeof breakLock>>;
    try {
      outcome = await breakLock(id);
    } catch (error) {
      // The board could not be reached to break the lock: the person is told so.
      ignoreExpected(error, BridgeError, FormatError);
      this.#host.say(failure(translate("edit.breakUnreachable", { noun })));
      return;
    }
    if (this.#closed) return;
    if (!outcome.ok) {
      this.#host.say(failure(outcome.message));
      return;
    }
    for (let waited = 0; this.#host.lockedBy(id) !== undefined; waited += BREAK_POLL_MS) {
      if (waited >= BREAK_WAIT_MS) {
        this.#host.say(failure(translate("edit.lockBrokenNotShown", { noun })));
        return;
      }
      await new Promise<void>((resolve) => this.#host.later(resolve, BREAK_POLL_MS));
      if (this.#closed) return;
    }
    this.enter(target, request);
  }

  /**
   * The noun of a kind for messages, "block" for a kind this build does not know.
   */
  #noun(kind: unknown): string {
    return kindNoun(kind);
  }

  /**
   * Waits up to OPENING_MS for a block on its way, keeping the keys typed meanwhile.
   */
  #wait(target: EditTarget, request: EditRequest, typed: PendingKeys): boolean {
    const onKey = (event: KeyboardEvent) => {
      const opening = this.#opening;
      if (opening === null || event.isComposing || foreignEvent(event)) return;
      // Escape drops the edit on its way, as it would end it open; the block stays selected.
      if (event.key === "Escape") {
        event.preventDefault();
        this.#endOpening();
        return;
      }
      // Every key the field answers waits for it, in order (#1862).
      if (opening.typed.add(event)) event.preventDefault();
    };
    // A press away drops it too, so it never opens over what the press went on to do.
    const onPress = (event: Event) => {
      if (pressLeaves(event)) this.#endOpening();
    };
    addEventListener("keydown", onKey, true);
    addEventListener("pointerdown", onPress, true);
    const cancel = this.#host.later(() => {
      if (this.#opening?.target !== target) return;
      this.#endOpening();
      this.#host.say(failure(translate("edit.newBlockMissing")));
    }, OPENING_MS);
    const stop = () => {
      cancel();
      removeEventListener("keydown", onKey, true);
      removeEventListener("pointerdown", onPress, true);
    };
    this.#opening = { target, request, stop, typed };
    this.#notify();
    return true;
  }

  #endOpening(): Opening | null {
    const opening = this.#opening;
    opening?.stop();
    this.#opening = null;
    if (opening !== null) this.#notify();
    return opening;
  }

  /**
   * Opens the edit of a block on the board, with `typed` waiting to be typed into it.
   */
  #open(block: SceneBlock, request: EditRequest, typed = new PendingKeys()): boolean {
    // The kind's view says which fields it edits; a kind with no editor opens nothing.
    const view = this.#views(block.kind);
    const editing = view?.editing ?? null;
    if (view === undefined || editing === null) {
      this.#host.say(failure(translate("edit.cannotEdit")));
      return false;
    }
    const field = request.field ?? editing.onEnter.field ?? editing.fields[0];
    if (field === undefined || !editing.fields.includes(field)) return false;
    const session: EditSession = {
      id: newSessionId(),
      target: { item: "block", id: block.id },
      kind: block.kind,
      field,
      entry: request.entry,
      caret: request.caret ?? null,
      seed: request.seed ?? null,
      opened: { title: block.title, text: block.text },
    };
    // The session, its sender and its link; then the block is pinned, selected and its kind told.
    const sender = this.#sender(session, editing.fields, block);
    const link = new SessionLink(session, sender, this.#linkHost(session, view), typed);
    const stopPresses = this.#listenForPresses();
    const stopKeys = keepKeysFor(link);
    const stop = () => {
      stopPresses();
      stopKeys();
    };
    const lease = this.#startLease(session, block.id);
    this.#running = { edit: { session, link }, sender, view, block, stop, lease };
    this.#current = this.#running.edit;
    const selection = this.#host.selection();
    if (selection.length !== 1 || selection[0] !== block.id) this.#host.select([block.id]);
    this.#host.pin(block.id);
    this.#instances.flush();
    this.#instances.editStart(session);
    this.#notify();
    return true;
  }

  /**
   * Begins the lease on the block being edited, when the host takes locks. A lease the board
   * refuses (someone began first) ends the edit with the text kept and says who holds the block.
   */
  #startLease(session: EditSession, id: string): EditLease | null {
    const lease = this.#host.lease;
    if (lease === undefined) return null;
    // The lease tells the editor when the board cannot be reached (it keeps the text and says so)
    // and when the board refuses (the edit closes as a draft).
    const started = new EditLease(
      id,
      {
        lease,
        later: (callback, ms) => this.#host.later(callback, ms),
        reconnecting: (on) => {
          if (this.#running?.edit.session !== session) return;
          const noun = this.#noun(session.kind);
          this.#host.say(translate(on ? "edit.reconnecting" : "edit.reconnected", { noun }));
        },
      },
      (message) => {
        if (this.#running?.edit.session !== session) return;
        this.leave("lock-lost");
        this.#host.say(failure(message));
      },
    );
    started.start();
    return started;
  }

  /**
   * The sender of a session, opened on a draft the board refused before, if one is kept.
   */
  #sender(session: EditSession, fields: readonly ("title" | "text")[], block: SceneBlock) {
    const id = block.id;
    // A kind's rich text rule says whether the text holds marks and whether its lines are lists.
    const rule = blockDefinition(block.kind)?.fields.richText;
    return new SessionSender(
      id,
      session.id,
      fields,
      block,
      this.#drafts.get(id) ?? {},
      {
        run: (calls, group) => this.#host.run(calls, group),
        later: (callback, ms) => this.#host.later(callback, ms),
        ...(this.#host.frame === undefined
          ? {}
          : { frame: (callback: () => void) => this.#host.frame?.(callback) ?? (() => {}) }),
        unsaved: (waiting) => this.#unsaved(session, waiting),
        // A composition under way holds the send until it ends (#212).
        composing: () =>
          this.#running?.edit.session === session && this.#running.edit.link.composing(),
        seq: () => this.#host.seq(),
        values: () => this.#host.block(id),
        remote: (field, changes, marks, lines) => {
          if (this.#running?.edit.session !== session) return;
          this.#running.edit.link.remote(field, changes, marks, lines);
        },
        refused: (outcome) => {
          if (this.#running?.edit.session !== session) return;
          const noun = this.#noun(session.kind);
          this.#host.say(failure(translate("edit.saveRefused", { noun, reason: outcome.message })));
        },
      },
      rule !== undefined,
      rule?.lists === true,
    );
  }

  /**
   * The board could not be reached for a session's typing (#119): "Not saved yet", once, while
   * it waits, and "Saved" once everything it kept reached the board.
   */
  #unsaved(session: EditSession, waiting: boolean): void {
    const noun = this.#noun(session.kind);
    this.#host.say(translate(waiting ? "edit.notSavedYet" : "edit.saved", { noun }));
  }

  /**
   * What a session's link may do.
   */
  #linkHost(session: EditSession, view: BlockKindView) {
    // Each callback answers only while the session runs: an ended edit's link changes nothing.
    return {
      later: (callback: () => void, ms: number) => this.#host.later(callback, ms),
      leave: (reason: LeaveReason) => {
        if (this.#running?.edit.session === session) this.leave(reason);
      },
      say: (message: BoardMessage) => this.#host.say(message),
      slashChanged: (menu: SlashMenuView | null) => {
        if (this.#running?.edit.session !== session) return;
        if (menu === null) this.slash.hide();
        else this.slash.show(menu);
      },
      convert: (kind: ConvertibleKind) => {
        if (this.#running?.edit.session === session) this.leave("convert", kind);
      },
      hasMapParent: () => (this.#host.mapParent?.(session.target.id) ?? null) !== null,
      toClient: (point: Point) => this.#host.toClient(point),
      reveal: (rect: Rect) => this.#host.reveal(rect),
      formatsChanged: () => {
        if (this.#running?.edit.session === session) this.#formatsChanged();
      },
      placed: () => {
        const block = this.#host.block(session.target.id);
        const size = block === undefined ? null : view.editing?.textSize(block) ?? null;
        if (block !== undefined && size !== null) this.#host.readable(block.id, size);
      },
    };
  }

  /**
   * Listens, in the capture phase, for a press outside the edit: it ends the edit and goes on to
   * do its own job (select another block, drag, draw a marquee, clear the selection). A middle
   * or right press only moves the view, or opens the menu, which ends the edit itself; the
   * browser would move the keyboard to the board meanwhile, so it is kept in the edit.
   */
  #listenForPresses(): () => void {
    const onPress = (event: Event) => {
      const target = event.target;
      if (this.#running === null || this.#inside(target)) return;
      if (pressLeaves(event)) this.leave("press-away");
      else event.preventDefault();
    };
    addEventListener("pointerdown", onPress, true);
    return () => removeEventListener("pointerdown", onPress, true);
  }

  /**
   * Whether a press is on the edit itself or on something that belongs to it (marked
   * `data-edit-keep`: the context toolbar, a color picker).
   */
  #inside(target: EventTarget | null): boolean {
    if (typeof Node === "undefined" || !(target instanceof Node)) return false;
    if (this.#surface?.element.contains(target) === true) return true;
    const element = target instanceof Element ? target : target.parentElement;
    return element !== null && element.closest("[data-edit-keep]") !== null;
  }

  /**
   * The element the edit draws in: presses inside it do not leave, and the wheel over it pans
   * and zooms the board. Null when it leaves the page.
   */
  surface = (element: EditSurface | null): void => {
    if (this.#surface?.element === element) return;
    this.#surface?.stop();
    if (element === null) {
      this.#surface = null;
      return;
    }
    const stopBoard = this.#host.listenToSurface(element);
    const onPress = (event: Event) => this.#pressOnSurface(event);
    element.addEventListener("pointerdown", onPress);
    const stop = () => {
      stopBoard();
      element.removeEventListener("pointerdown", onPress);
    };
    this.#surface = { element, stop };
  };

  /**
   * A press on the edit outside its fields (a sticky's empty space under its text, a note's
   * header): the browser would move the keyboard to the board, leaving an edit open that no
   * key reaches. The keyboard stays in the edit and the caret goes to the nearest place in the
   * nearest field, as in the reference whiteboard.
   */
  #pressOnSurface(event: Event): void {
    const running = this.#running;
    const button: unknown = Reflect.get(event, "button");
    if (running === null || (button !== undefined && button !== 0)) return;
    const target = event.target;
    const element = typeof Element !== "undefined" && target instanceof Element ? target : null;
    if (element !== null && element.closest(OWN_PRESS) !== null) return;
    event.preventDefault();
    const clientX: unknown = Reflect.get(event, "clientX");
    const clientY: unknown = Reflect.get(event, "clientY");
    if (typeof clientX !== "number" || typeof clientY !== "number") return;
    running.edit.link.pressAt({ x: clientX, y: clientY });
  }

  /**
   * Ends the edit open or opening; everything typed is sent, and kept when the board refuses it.
   * With the reason "convert" and a kind (the slash menu, #489), the block becomes that kind once
   * the typing has reached the board, in the edit's group; the conversion is its own undo step.
   */
  leave(reason: LeaveReason, convertTo?: ConvertibleKind): void {
    if (this.#endOpening() !== null) return;
    const running = this.#running;
    if (running === null) return;
    const { session, link } = running.edit;
    this.#running = null;
    this.#current = null;
    running.stop();
    running.lease?.stop();
    link.close();
    this.slash.hide();
    this.#host.pin(null);
    const next = NEXT_OF[reason];
    const node = MAP_OF[reason];
    if (
      reason === "escape" || reason === "commit-key" || reason === "convert" ||
      next !== undefined || node !== undefined
    ) {
      this.#host.select([session.target.id]);
      this.#host.focusBoard();
    }
    const values = running.sender.values();
    this.#instances.editEnd(session, { reason, values, committed: !running.sender.dirty });
    this.#notify();
    this.#drain(session, running, values, convertTo);
    // The next sticky after the typing, so the board has the text first (#205).
    if (next !== undefined) this.#host.addNext?.(session.target.id, next);
    // The mind map's next node after the typing, the same way (#166).
    if (node !== undefined) this.#host.addMapNode?.(session.target.id, node);
  }

  /**
   * Sends what the edit left waiting; text the board refuses becomes a draft, offered again.
   */
  #drain(
    session: EditSession,
    running: Running,
    values: EditValues,
    convertTo?: ConvertibleKind,
  ): void {
    const id = session.target.id;
    const drained = running.sender.settle().then(async (saved) => {
      running.sender.close();
      // The typing reached the board, so the block is let go for others.
      void running.lease?.end();
      if (saved) {
        this.#drafts.delete(id);
        // A block turned into another kind is not removed for being blank, nor sized to its text.
        if (convertTo !== undefined) await this.#convert(session, convertTo);
        // A text block left empty goes, in the edit's step; undo waits for it (#172).
        else if (leftEmpty(running.view, session, values)) await this.#removeEmpty(session);
        else this.#fitToText(session, running, values);
        return true;
      }
      this.#drafts.set(id, values);
      const noun = this.#noun(session.kind);
      this.#host.say(failure(translate("edit.saveFailed", { noun })), {
        label: translate("edit.editAgain"),
        run: () => void this.enter(session.target, { entry: "end" }),
      });
      return false;
    });
    this.#draining.add(drained);
    void drained.finally(() => this.#draining.delete(drained));
  }

  /**
   * Turns the block just edited into the kind with the Switch type command, in the edit's group,
   * as the typing was sent. The conversion is one undo step of its own. The board's refusal (a block locked meanwhile, or held by someone else) is said, and nothing typed is lost.
   */
  async #convert(session: EditSession, kind: ConvertibleKind): Promise<void> {
    const input = { ids: [session.target.id], kind };
    const outcome = await this.#host.run([{ command: "board.block.convert", input }], session.id);
    if (!outcome.ok) this.#host.say(failure(outcome.message));
  }

  /**
   * Removes a block its edit left empty, in the edit's group, so the board's undo puts it back
   * with its old text in one step, or leaves no step for a block added for this edit. The board
   * removes it only while it is still blank: text someone else typed into it meanwhile keeps it.
   */
  async #removeEmpty(session: EditSession): Promise<void> {
    const input = { id: session.target.id, onlyIfBlank: true };
    await this.#host.run([{ command: "board.block.remove", input }], session.id);
  }

  /**
   * For a kind whose stored size follows its text (a text block, ADR-0079), sends the size its
   * card was drawn at once the edit's text is saved, in the edit's group, so the board's undo
   * takes it back with the typing. Nothing when the text did not change or the size is the same.
   */
  #fitToText(session: EditSession, running: Running, values: EditValues): void {
    if (running.view.editing?.sizesToText !== true) return;
    if (values.text === undefined || values.text === session.opened.text) return;
    const id = session.target.id;
    const block = this.#host.block(id);
    const size = this.#host.drawnSize?.(id);
    if (block === undefined || size === undefined) return;
    const w = Math.round(size.w);
    const h = Math.round(size.h);
    if (!(w > 0 && h > 0) || (w === Math.round(block.w) && h === Math.round(block.h))) return;
    const input = { id, w, h };
    void this.#host.run([{ command: "board.block.resize", input }], session.id);
  }

  /**
   * Turns a mark on or off in the field of the open edit that has the keyboard (#170): over its
   * selection, or at its caret for the text typed next. False when no edit is open or its field
   * takes no such mark.
   */
  toggleMark(mark: InlineMark): boolean {
    return this.#running?.edit.link.toggleMark(mark) ?? false;
  }

  /**
   * Sets a color or a highlight to `value`, or takes it away with null, in the field of the open
   * edit that has the keyboard or had it last (#211): over its selection, or at its caret for
   * the text typed next. False when no edit is open or its field takes no such mark.
   */
  setMark(mark: InlineMark, value: string | null): boolean {
    return this.#running?.edit.link.setMark(mark, value) ?? false;
  }

  /**
   * Makes the lines of the open edit's field that has the keyboard list items, or plain lines
   * again (#170). False when no edit is open or its field takes no lists.
   */
  toggleList(list: ListStyle): boolean {
    return this.#running?.edit.link.toggleList(list) ?? false;
  }

  /**
   * Gives the keyboard back to the open edit's field that had it last, as it was (#203): after a
   * toolbar popup chosen with the pointer took it. False with no edit open.
   */
  refocus = (): boolean => this.#running?.edit.link.refocus() ?? false;

  /**
   * Writes Markdown into the open edit's field that has the keyboard (#203), as typing it would.
   * False when no edit is open or its field's text is not Markdown (anything but a note's text).
   */
  markdown(format: MarkdownFormat): boolean {
    return this.#running?.edit.link.markdown(format) ?? false;
  }

  /**
   * Ctrl+Shift+V was pressed (#204): the next paste event in the open edit's field that has the
   * keyboard takes plain text. False when no edit is open.
   */
  armPlainPaste(): boolean {
    return this.#running?.edit.link.armPlainPaste() ?? false;
  }

  /**
   * Pastes `text` as plain text into the open edit's field that has the keyboard (#204). False
   * when no edit is open or no field has the keyboard.
   */
  pastePlain(text: string): boolean {
    return this.#running?.edit.link.pastePlain(text) ?? false;
  }

  /**
   * Resolves once every ended edit has sent what it left waiting.
   */
  async settled(): Promise<void> {
    await Promise.all([...this.#draining]);
  }

  /**
   * A patch arrived: an edit waiting for one of its blocks opens in the same turn, the open
   * edit hears of its block changing, and an edit whose block someone removed ends.
   */
  patched(patch: EditPatch): void {
    const opening = this.#opening;
    if (opening !== null && patch.blocks.some((block) => block.id === opening.target.id)) {
      const block = this.#host.block(opening.target.id);
      this.#endOpening();
      if (block !== undefined) this.#open(block, opening.request, opening.typed);
    }
    const running = this.#running;
    if (running === null) return;
    const id = running.edit.session.target.id;
    if (patch.removed.includes(id)) {
      this.#removed(running, patch.removedBy?.find((remover) => remover.block === id));
      return;
    }
    if (!patch.blocks.some((block) => block.id === id)) return;
    running.block = this.#host.block(id) ?? running.block;
    const seq = patch.seq ?? this.#host.seq();
    if (patch.loaded === true) running.sender.loaded(seq);
    else running.sender.patched(seq);
  }

  /**
   * Someone else removed the block being edited: the edit ends with the text kept, the message
   * names who removed it, and Restore puts the block back with it.
   */
  #removed(running: Running, remover: Remover | undefined): void {
    const { session, link } = running.edit;
    const values = running.sender.values();
    this.#running = null;
    this.#current = null;
    running.stop();
    void running.lease?.end();
    link.close();
    running.sender.close();
    this.#host.pin(null);
    this.#instances.editEnd(session, { reason: "removed", values, committed: false });
    this.#notify();
    const block = running.block;
    this.#host.say(removalMessage(this.#noun(session.kind), remover), {
      label: translate("edit.restore"),
      run: () => void this.restore(block, values),
    });
  }

  /**
   * Puts a removed block back, as a new block with its place, size, kind and frame (when the
   * frame is still there) and the text typed into it, as one change, and selects it.
   */
  async restore(block: SceneBlock, values: EditValues): Promise<string | null> {
    const id = newItemId("b");
    const calls = restoreCalls(
      block,
      values,
      id,
      this.#host.block(block.parent ?? "") !== undefined,
    );
    const outcome = await this.#host.run(calls, null);
    if (!outcome.ok) {
      this.#host.say(failure(outcome.message));
      return null;
    }
    this.#host.select([id]);
    return id;
  }

  /**
   * The board closes: an open edit ends and sends what waits.
   */
  close(): void {
    this.leave("close");
    this.surface(null);
    this.#closed = true;
    this.#listeners.clear();
  }
}

/**
 * The commands that put a removed block back as block `id` with the text typed into it: the
 * block with its title, then its text in pieces the board takes.
 */
export function restoreCalls(
  block: SceneBlock,
  values: EditValues,
  id: string,
  parentKept: boolean,
): CommandCall[] {
  const restored = {
    id,
    kind: block.kind,
    x: block.x,
    y: block.y,
    w: block.w,
    h: block.h,
    title: values.title ?? block.title,
    ...(parentKept && block.parent !== null ? { parent: block.parent } : {}),
  };
  const text = values.text ?? block.text;
  return [
    { command: "board.block.add", input: { block: restored } },
    ...commandsFor("text", id, textOf(""), changeBetween("", text)),
  ];
}

const BREAK_WAIT_MS = 1_000;
