/// <reference lib="dom" />
/**
 * @module
 * Design mode in the page (ADR-0639, ADR-0646). The owner picks an element, writes an optional brief
 * and asks for variations in the feedback panel's design view; nothing floats over the page. The dev
 * loop answers through the server, and this controller wears them on the element: it adds one stylesheet that holds every variation's rules, each scoped to a
 * value of the element's `data-nv` attribute, and switching a variation is changing that attribute.
 * No build runs, no page reloads and no agent is asked, so a switch is as fast as the browser's
 * style recalculation, and the transition between two looks is timed by the page's own motion
 * tokens (or by a morph the page provides, through `DesignMotion`). Pick, revise and discard go to
 * the server; nothing is written to the source here.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> brief: pick in design mode
 *   brief --> generating: propose
 *   generating --> ready: round arrives, first variation worn
 *   generating --> refused: reply refused
 *   ready --> ready: 0 to 5, arrows: attribute swap
 *   ready --> picking: Enter, Pick
 *   picking --> applied: source change built
 *   ready --> [*]: Esc, discard
 * ```
 */
import { FEEDBACK_MARKER } from "../marker.ts";
import { RATIONALE_WORDS } from "../variations.ts";
import type { FeedbackCapture, FeedbackView } from "../schema.ts";
import { isSafeSheet, isScopeValue, scopeValue, VARIATION_LIMITS } from "../variations.ts";
import { type VariationSet } from "../variationSet.ts";
import type { FeedbackTransport } from "./client.ts";
import { canvasKindOf } from "../canvasKinds.ts";
import { aboutWordsOf, inspectItem } from "./canvasItems.ts";
import { confirmsCapture } from "./anchor.ts";
import { isTypingIn } from "./overlayHelpers.ts";
import { planPropPreview, previewNote, type PreviewProp, PropPreview } from "./propPreview.ts";
import type { DesignMark, DesignVariationView, DesignViewState } from "./designState.ts";
import { openThumbnails, type ThumbnailLook, type ThumbnailSet } from "./thumbnails.ts";
import {
  briefComment,
  DESIGN_COUNTS,
  type DesignIntent,
  designIntent,
  tagWords,
  transitionSheet,
} from "./designModel.ts";

/**
 * How the page wears a change of variation. The default changes the attribute and lets the
 * transition sheet time it; a page that has a morph (view transitions, captured styles) provides
 * its own, which calls `apply` when the old look has been captured.
 */
export interface DesignMotion {
  /**
   * Changes `target` to the look `apply` gives it, moving there however the page moves.
   */
  switchLook(target: Element, apply: () => void): void;
}

/**
 * What the card calls.
 */
export interface DesignActions {
  readonly brief: (text: string) => void;
  readonly count: (count: number) => void;
  readonly propose: () => void;
  readonly select: (place: number) => void;
  readonly pick: () => void;
  readonly discard: () => void;
  /**
   * Opens the note of a revise from the look shown (R).
   */
  readonly revise: () => void;
  readonly note: (text: string) => void;
  /**
   * Sends the note: a new round is made from the look shown.
   */
  readonly sendRevise: () => void;
  /**
   * Shows an earlier or later round again.
   */
  readonly round: (round: number) => void;
  /**
   * Draws the element wearing place `place` into `host` (a row's thumbnail cell) and answers the
   * function that stops drawing there. Answers a function that does nothing when there are none.
   */
  readonly thumbnail: (host: HTMLElement, place: number) => () => void;
  /**
   * From a refused round, back to the brief with the owner's words kept (R); the empty thread is
   * discarded.
   */
  readonly reviseBrief: () => void;
  /**
   * From a refused round, asks again with the same brief and count at once; the empty thread is
   * discarded.
   */
  readonly tryAgain: () => void;
}

/**
 * The card's actions for a controller that does not exist yet, as a field of the overlay is
 * built before its constructor ran: each call reaches the controller when it is made.
 *
 * @param controller Answers the overlay's design mode.
 */
export function forwardDesignActions(controller: () => DesignMode): DesignActions {
  return {
    brief: (text) => controller().actions.brief(text),
    count: (count) => controller().actions.count(count),
    propose: () => controller().actions.propose(),
    select: (place) => controller().actions.select(place),
    pick: () => controller().actions.pick(),
    discard: () => controller().actions.discard(),
    revise: () => controller().actions.revise(),
    note: (text) => controller().actions.note(text),
    sendRevise: () => controller().actions.sendRevise(),
    round: (round) => controller().actions.round(round),
    thumbnail: (host, place) => controller().actions.thumbnail(host, place),
    reviseBrief: () => controller().actions.reviseBrief(),
    tryAgain: () => controller().actions.tryAgain(),
  };
}

/**
 * What design mode needs from the page and the overlay around it.
 */
export interface DesignEnvironment {
  readonly document: Document;
  readonly transport: FeedbackTransport;
  /**
   * Called whenever the card's state changed, so the views draw it.
   */
  readonly changed: () => void;
  /**
   * Tells the owner something in the overlay's calm note.
   */
  readonly say: (text: string) => void;
  /**
   * Reads the list again after design mode created or ended a thread.
   */
  readonly refresh: () => Promise<void>;
  /**
   * True under reduced motion, when a switch jumps.
   */
  readonly reduced: () => boolean;
  readonly motion?: DesignMotion | undefined;
}

/**
 * The cadence of the safeguard poll while a request waits, in milliseconds. The server's signals
 * normally arrive first.
 */
const WAIT_POLL_MS = 1_500;

/**
 * The most the thread's latest words are cut to.
 */
const WORKING_WORDS = 140;

/**
 * What a set draws: each variation's id and its stylesheet. When this changes, rows were added or
 * replaced and the round is drawn again.
 */
function looksOf(set: VariationSet): string {
  return set.variations.map((variation) => `${variation.scope}|${variation.css}`).join("\n");
}

/**
 * What a set says: each rationale, the number of rows still on the way and the round's note. When
 * this changes and the looks did not, only the words are drawn again.
 */
function wordsOf(set: VariationSet): string {
  return JSON.stringify([
    set.variations.map((variation) => [variation.reason, variation.rationale]),
    set.arriving ?? null,
    set.reason ?? null,
    set.refused,
  ]);
}

/**
 * What the panel says where a row's picture would be, for a block the canvas draws.
 */
const CANVAS_THUMBNAIL_NOTE =
  "A block on the canvas has no picture here: the board shows the look.";

/**
 * Design mode's controller.
 */
export class DesignMode {
  readonly #env: DesignEnvironment;
  #state: DesignViewState | null = null;
  #count = 0;
  #capture: FeedbackCapture | null = null;
  #target: Element | null = null;
  #threadId: string | null = null;
  /**
   * The thread's number, which gives its color (ADR-0640), read from the list.
   */
  #number = 1;
  #set: VariationSet | null = null;
  #sheet: CSSStyleSheet | null = null;
  /**
   * True after one Esc over a typed brief: the card keeps the words and asks for a second.
   */
  #armed = false;
  #poll: ReturnType<typeof setInterval> | undefined;
  #worn = "";
  #thumbs: ThumbnailSet | null = null;
  /**
   * What each place wears in a thumbnail: place 0 is the original.
   */
  #looks: ReadonlyMap<string, ThumbnailLook> = new Map();
  #epoch = 0;
  /**
   * The kit data attributes worn for the variation shown, so they can be put back exactly.
   */
  #preview: PropPreview | null = null;
  /**
   * Changes whenever a look is worn or taken away, so a switch still on its way (a morph) finds
   * itself out of date and does nothing.
   */
  #generation = 0;

  constructor(environment: DesignEnvironment) {
    this.#env = environment;
  }

  /**
   * The card's state, or null while design mode is closed.
   */
  get state(): DesignViewState | null {
    return this.#state;
  }

  /**
   * The id of the thread the open design view belongs to, or null before the request is sent.
   */
  get threadId(): string | null {
    return this.#state === null ? null : this.#threadId;
  }

  /**
   * The scope on the element now, or empty when none is worn.
   */
  get worn(): string {
    return this.#worn;
  }

  /**
   * The ring and name tag of the picked element, from where it is on the page now; null while design
   * mode is closed or the element has left the page.
   */
  mark(): DesignMark | null {
    const state = this.#state;
    const target = this.#currentTarget();
    if (state === null || target === null) return null;
    // A block the canvas draws is outlined where the board draws it now, never as the whole canvas.
    const itemId = this.#capture?.item?.id;
    const placed = itemId === undefined ? null : inspectItem(this.#env.document, itemId);
    if (itemId !== undefined && placed === null) return null;
    const box = placed?.screen ?? target.getBoundingClientRect();
    const shown = state.phase === "ready" ? state.variations[state.current - 1] : undefined;
    const words = state.phase === "ready"
      ? tagWords(state.about, shown ?? null)
      : state.about.split(" \u00b7 ")[0] ?? state.about;
    return {
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      label: words,
    };
  }

  /**
   * Opens the design view for an element the owner picked.
   */
  begin(capture: FeedbackCapture, target: Element): void {
    // A new card replaces any open one; the view places it beside the element inside the window.
    this.close();
    this.#count += 1;
    this.#capture = capture;
    // A block the canvas draws is worn on the page's root, which the scene reads its tokens from.
    const onCanvas = canvasKindOf(capture) !== undefined;
    this.#target = onCanvas ? this.#env.document.documentElement : target;
    // The element stays in view: a page that scrolls brings it into the part the panel leaves.
    if (!onCanvas) target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    const words = aboutWordsOf(capture);
    // Every field starts at its resting value; the card opens on the brief, with 3 variations asked.
    this.#state = {
      id: this.#count,
      phase: "brief",
      about: words.label,
      detail: words.detail,
      box: capture.element.box,
      brief: "",
      count: 3,
      current: 0,
      round: 0,
      latest: 0,
      rounds: [],
      note: "",
      reviseFocus: 0,
      thumbnails: "on",
      thumbnailNote: "",
      epoch: 0,
      variations: [],
      reason: null,
      refused: [],
      working: "",
      focus: 1,
    };
    this.#env.changed();
  }

  /**
   * What the card calls.
   */
  readonly actions: DesignActions = {
    brief: (text) => {
      this.#armed = false;
      this.#patch({ brief: text.slice(0, 1_000) });
    },
    count: (count) => {
      if (DESIGN_COUNTS.includes(count)) this.#patch({ count });
    },
    propose: () => void this.#propose(),
    select: (place) => this.select(place),
    pick: () => void this.#pick(),
    discard: () => this.#escape(),
    revise: () => this.#focusRevise(),
    note: (text) => this.#patch({ note: text.slice(0, VARIATION_LIMITS.note) }),
    sendRevise: () => void this.#sendRevise(),
    round: (round) => void this.#showRound(round),
    thumbnail: (host, place) => this.#mountThumbnail(host, place),
    reviseBrief: () => this.#backToBrief(),
    tryAgain: () => {
      if (this.#backToBrief()) void this.#propose();
    },
  };

  /**
   * Reads a key while a card is open and acts on it. Answers whether the key was taken, so the
   * overlay keeps it from the page.
   */
  keydown(event: KeyboardEvent, source: Element | null): boolean {
    const state = this.#state;
    if (state === null) return false;
    // A key typed into the app's own field is the app's, whatever the card is doing.
    const inOverlay = source?.getRootNode() instanceof ShadowRoot;
    if (!inOverlay && isTypingIn(source)) return false;
    if (this.#layered(event, source)) return true;
    const intent = designIntent(event, {
      ready: state.phase === "ready",
      refused: state.phase === "refused",
      count: state.variations.length,
      current: state.current,
      typing: isTypingIn(source) || (source?.closest("textarea, input") ?? null) !== null,
      onControl:
        (source?.closest("button, [role='radiogroup'], [role='tablist']") ?? null) !== null,
    });
    if (intent === null) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.#act(intent);
    return true;
  }

  #act(intent: DesignIntent): void {
    if (intent.kind === "select") this.select(intent.place);
    else if (intent.kind === "pick") void this.#pick();
    else if (intent.kind === "discard") this.#escape();
    else if (intent.kind === "revise") {
      if (this.#state?.phase === "refused") this.#backToBrief();
      else this.#focusRevise();
    }
  }

  /**
   * Esc: a brief that was typed is kept and the owner is asked; a second Esc discards. Anywhere
   * else Esc discards at once.
   */
  #escape(): void {
    const state = this.#state;
    if (state !== null && state.phase === "brief" && state.brief.trim() !== "" && !this.#armed) {
      this.#armed = true;
      return this.#env.say("Your brief is kept. Press Esc again to discard it.");
    }
    void this.#discard();
  }

  /**
   * Keys in the footer's revise field: Esc clears the words first (a second Esc closes the design),
   * and Enter sends them, or picks the look shown when the field is empty. Answers whether the key was taken.
   */
  #layered(event: KeyboardEvent, source: Element | null): boolean {
    const state = this.#state;
    if (state === null || event.altKey || event.ctrlKey || event.metaKey) return false;
    if (state.phase !== "ready" || (source?.closest("[data-design-note]") ?? null) === null) {
      return false;
    }
    const clear = event.key === "Escape" && state.note !== "";
    const enter = event.key === "Enter" && !event.shiftKey && !event.isComposing;
    const send = enter && state.note.trim() !== "";
    // With no words in the field, Enter does what the footer's button says: it picks the look shown.
    const pick = enter && !send;
    if (!clear && !send && !pick) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (send) void this.#sendRevise();
    else if (pick) void this.#pick();
    else this.#patch({ note: "" });
    return true;
  }

  /**
   * Wears place `place` on the element: 0 is the original, 1 and up the variations. No build, no
   * request and no reload: one attribute changes. `byOwner` is false for the opening wear of A.
   */
  select(place: number, byOwner = true): void {
    const state = this.#state;
    const target = this.#currentTarget();
    if (state === null || state.phase !== "ready" || target === null) return;
    if (place < 0 || place > state.variations.length || place === state.current) return;
    // A variation is worn by its own id, not by its position, so a left out one shifts nothing.
    const scope = place === 0
      ? scopeValue(this.#threadId ?? "", state.round, 0)
      : state.variations[place - 1]?.id ?? "";
    // The place is set first: the look is worn when a morph lets it, and side by side follows it.
    this.#patch(byOwner ? { current: place, chosen: (state.chosen ?? 0) + 1 } : { current: place });
    this.#wear(target, scope, place === 0 ? [] : this.#propsOf(scope));
  }

  /**
   * The kit prop changes of the variation named `scope` in the round shown.
   */
  #propsOf(scope: string): readonly PreviewProp[] {
    return this.#set?.variations.find((variation) => variation.scope === scope)?.props ?? [];
  }

  /**
   * Called after the list was read: follows the thread of the open card, and reads its variations
   * when the thread says something changed.
   */
  async threadsChanged(items: readonly FeedbackView[]): Promise<void> {
    const state = this.#state;
    const id = this.#threadId;
    if (state === null || id === null) return;
    const view = items.find((item) => item.id === id);
    if (view === undefined) return this.close();
    this.#number = view.number;
    const last = view.history.filter((entry) => entry.kind === "step" || entry.kind === "progress")
      .at(-1);
    this.#patch({ working: (last?.text ?? "").slice(0, WORKING_WORDS) });
    if (state.phase === "generating" || state.phase === "picking" || state.arriving !== undefined) {
      await this.#read(id);
    }
  }

  /**
   * Takes the preview away and closes the card; the server is not told (a discard does that).
   */
  close(): void {
    clearInterval(this.#poll);
    this.#closeThumbnails();
    this.#unwear();
    this.#state = null;
    this.#threadId = null;
    this.#set = null;
    this.#capture = null;
    this.#target = null;
    this.#env.changed();
  }

  async #propose(): Promise<void> {
    const state = this.#state;
    const capture = this.#capture;
    if (state === null || capture === null || state.phase !== "brief") return;
    this.#patch({ phase: "generating", working: "" });
    const comment = briefComment(state.brief, state.count);
    const sent = await this.#env.transport.submit({
      ...capture,
      comment,
      design: { count: state.count },
    });
    if (!sent.ok) {
      this.#env.say(`The request was not sent, and your brief is kept. ${sent.reason}.`);
      return this.#patch({ phase: "brief" });
    }
    this.#threadId = sent.value;
    await this.#env.refresh();
    this.#startPolling(sent.value);
  }

  #startPolling(id: string): void {
    clearInterval(this.#poll);
    this.#poll = setInterval(() => void this.#read(id), WAIT_POLL_MS);
    void this.#read(id);
  }

  /**
   * Reads the thread's variations and moves the card to what they say.
   */
  async #read(id: string, round?: number): Promise<void> {
    const read = this.#env.transport.variations;
    if (read === undefined || this.#threadId !== id) return;
    const answer = await read.call(this.#env.transport, id, round);
    if (!answer.ok || this.#threadId !== id || this.#state === null) return;
    this.#follow(answer.value);
  }

  #follow(set: VariationSet): void {
    const state = this.#state;
    if (state === null) return;
    const earlier = this.#set;
    this.#set = set;
    if (set.phase === "ready") {
      if (earlier?.round !== set.round || earlier.phase !== "ready") this.#show(set);
      // A round still being written grows row by row, and its rationales fill in after the rows.
      else if (looksOf(earlier) !== looksOf(set)) this.#show(set, state.current);
      else if (wordsOf(earlier) !== wordsOf(set)) this.#refreshWords(set, earlier);
      return;
    }
    if (set.phase === "refused") {
      clearInterval(this.#poll);
      this.#unwear();
      return this.#patch({
        phase: "refused",
        reason: set.reason ?? "Claude's reply could not be used. Nothing was changed.",
        refused: [],
        focus: state.focus + 1,
      });
    }
    if (set.phase === "applied") return this.#applied();
    if (set.phase === "discarded") return this.close();
    if (set.phase === "picked") this.#patch({ phase: "picking" });
  }

  /**
   * Draws a round: installs the stylesheet, draws the thumbnails, leaves out a variation that looks
   * like another, and wears the first variation so the owner sees the change at once.
   */
  #show(set: VariationSet, keep = 0): void {
    // A round that is still being written is read again until it is whole.
    if (set.arriving === undefined) clearInterval(this.#poll);
    const target = this.#currentTarget();
    // An element that left the page has nothing to wear, so no sheet is put in for it.
    const refusal = target === null ? null : this.#install(set);
    if (refusal !== null) return this.#patch({ phase: "refused", reason: refusal, refused: [] });
    if (target === null) {
      return this.#patch({
        phase: "detached",
        variations: set.variations.map((variation) => this.#viewOf(variation, null)),
        round: set.round,
      });
    }
    const opened = this.#openThumbnails(set, target);
    if (opened.kept.length === 0) {
      return this.#patch({
        phase: "refused",
        reason:
          "None of the variations looked different from the element as it is, so nothing is " +
          "shown. Revise the brief or try again.",
        refused: [],
        variations: [],
      });
    }
    // A round that grew keeps the look the owner is on; any other starts on the original, so the
    // switch to the first variation is seen as a change.
    const kept = keep > 0 && keep <= opened.kept.length ? keep : 0;
    const worn = kept === 0
      ? scopeValue(this.#threadId ?? "", set.round, 0)
      : opened.kept[kept - 1]?.scope ?? "";
    this.#wear(target, worn, kept === 0 ? [] : this.#propsOf(worn), false);
    this.#patch({
      phase: "ready",
      arriving: set.arriving,
      variations: opened.kept.map((variation) => this.#viewOf(variation, target)),
      round: set.round,
      latest: set.latest,
      rounds: set.rounds.map((each) => ({
        round: each.round,
        note: each.note ?? null,
        fromLabel: each.fromLabel ?? null,
      })),
      note: "",
      thumbnails: opened.on ? "on" : "unavailable",
      thumbnailNote: opened.note,
      epoch: this.#epoch,
      current: kept,
      refused: [...set.refused, ...opened.left],
      reason: set.reason ?? null,
      focus: (this.#state?.focus ?? 0) + (kept === 0 ? 1 : 0),
    });
    // The opening wear of A is not a choice, so the list stays at the top.
    if (kept === 0) requestAnimationFrame(() => this.select(1, false));
  }

  /**
   * Fills in the words of the rows that are in (their rationales arrived, or the round failed
   * partway) without drawing anything again: the thumbnails and the look worn stay as they are.
   */
  #refreshWords(set: VariationSet, earlier: VariationSet): void {
    const state = this.#state;
    if (state === null) return;
    if (set.arriving === undefined) clearInterval(this.#poll);
    const target = this.#currentTarget();
    const byId = new Map(set.variations.map((variation) => [variation.scope, variation]));
    // The notes about looks left out by the thumbnails stay; the round's own notes are the new ones.
    const left = state.refused.filter((note) => !earlier.refused.includes(note));
    this.#patch({
      variations: state.variations.map((view) => {
        const fresh = byId.get(view.id);
        return fresh === undefined ? view : this.#viewOf(fresh, target);
      }),
      arriving: set.arriving,
      refused: [...set.refused, ...left],
      reason: set.reason ?? null,
    });
  }

  /**
   * One variation as the view lists it.
   */
  #viewOf(
    variation: VariationSet["variations"][number],
    target: Element | null,
  ): DesignVariationView {
    return {
      id: variation.scope,
      label: variation.label,
      title: variation.title,
      reason: variation.reason,
      rationalePending: variation.rationale.why === RATIONALE_WORDS.pending,
      changed: variation.rationale.changed,
      why: variation.rationale.why,
      accessibility: variation.rationale.accessibility,
      tokens: variation.tokens,
      props: variation.props.map((prop) => `${prop.component} ${prop.prop}: ${prop.value}`),
      previewNote: target === null
        ? ""
        : previewNote(planPropPreview(target, variation.props).unshown),
    };
  }

  /**
   * Draws the thumbnails of a round and compares the looks: a variation that looks the same as the
   * original or as an earlier variation is left out and named in plain words. When thumbnails cannot
   * be drawn every variation is kept, since nothing can be compared.
   */
  #openThumbnails(set: VariationSet, target: Element): {
    readonly kept: VariationSet["variations"];
    readonly left: string[];
    readonly on: boolean;
    readonly note: string;
  } {
    this.#closeThumbnails();
    // A thumbnail copies an element's subtree; a block the canvas draws has none, so every look is kept.
    if (this.#capture !== null && canvasKindOf(this.#capture) !== undefined) {
      return { kept: set.variations, left: [], on: false, note: CANVAS_THUMBNAIL_NOTE };
    }
    const mount = this.#env.document.getElementById(FEEDBACK_MARKER)?.shadowRoot ?? null;
    const plans = set.variations.map((variation) => planPropPreview(target, variation.props).shown);
    const original = new Map<string, string>();
    for (const plan of plans) {
      for (const name of plan.keys()) {
        const value = target.getAttribute(name);
        if (value !== null) original.set(name, value);
      }
    }
    const looks = new Map<string, ThumbnailLook>([[
      scopeValue(this.#threadId ?? "", set.round, 0),
      { scope: null, original, worn: new Map() },
    ]]);
    for (const [index, variation] of set.variations.entries()) {
      looks.set(variation.scope, {
        scope: variation.scope,
        original,
        worn: plans[index] ?? new Map(),
      });
    }
    const opening = mount === null
      ? { ok: false as const, reason: "The thumbnails are not available now." }
      : openThumbnails({
        document: this.#env.document,
        mount,
        target,
        css: set.variations.map((variation) => variation.css).join("\n"),
        exclude: this.#sheet,
        ownAttributes: () => new Set(original.keys()),
        lost: (reason) => {
          this.#thumbs = null;
          this.#patch({ thumbnails: "unavailable", thumbnailNote: reason });
        },
      });
    if (!opening.ok) {
      return { kept: set.variations, left: [], on: false, note: opening.reason };
    }
    this.#thumbs = opening.set;
    this.#looks = looks;
    this.#epoch += 1;
    return { ...this.#distinct(set, looks, opening.set), on: true, note: "" };
  }

  /**
   * The variations whose look differs from the original and from every one before them.
   */
  #distinct(
    set: VariationSet,
    looks: ReadonlyMap<string, ThumbnailLook>,
    thumbs: ThumbnailSet,
  ): { readonly kept: VariationSet["variations"]; readonly left: string[] } {
    const first = looks.get(scopeValue(this.#threadId ?? "", set.round, 0));
    const seen = new Map<string, string>();
    const original = first === undefined ? "" : thumbs.appearance(first);
    if (original !== "") seen.set(original, "the original");
    const kept: VariationSet["variations"][number][] = [];
    const left: string[] = [];
    for (const variation of set.variations) {
      const look = looks.get(variation.scope);
      const sign = look === undefined ? "" : thumbs.appearance(look);
      const same = sign === "" ? undefined : seen.get(sign);
      if (same === undefined) {
        kept.push(variation);
        if (sign !== "") seen.set(sign, `variation ${variation.label}`);
      } else {
        left.push(`Variation ${variation.label} was left out: it looks the same as ${same}.`);
      }
    }
    return { kept, left };
  }

  #closeThumbnails(): void {
    this.#thumbs?.close();
    this.#thumbs = null;
    this.#looks = new Map();
  }

  /**
   * Draws the element wearing place `place` into a row's thumbnail cell.
   */
  #mountThumbnail(host: HTMLElement, place: number): () => void {
    const state = this.#state;
    const set = this.#thumbs;
    if (state === null || set === null) return () => {};
    const scope = place === 0
      ? scopeValue(this.#threadId ?? "", state.round, 0)
      : state.variations[place - 1]?.id ?? "";
    const look = this.#looks.get(scope);
    return look === undefined ? () => {} : set.mount(host, look);
  }

  #applied(): void {
    clearInterval(this.#poll);
    this.#closeThumbnails();
    this.#unwear();
    this.#patch({ phase: "applied" });
  }

  async #pick(): Promise<void> {
    const state = this.#state;
    const id = this.#threadId;
    const pick = this.#env.transport.pickVariation;
    if (state === null || id === null || pick === undefined || state.phase !== "ready") return;
    if (state.current === 0) {
      return this.#env.say("Choose a variation first; the original is not one.");
    }
    const chosen = state.variations[state.current - 1];
    if (chosen === undefined) return;
    // The phase changes before the request goes, so a second Enter finds a pick already on its way.
    this.#patch({ phase: "picking", working: "" });
    const answer = await pick.call(this.#env.transport, id, chosen.id);
    if (!answer.ok) {
      this.#patch({ phase: "ready" });
      return this.#env.say(`The pick did not go through. ${answer.reason}.`);
    }
    this.#startPolling(id);
    await this.#env.refresh();
  }

  /**
   * Leaves a refused round for the brief, keeping the owner's words and count. The thread that held
   * nothing is discarded on the server so it does not stay in the list. Answers whether it did.
   */
  #backToBrief(): boolean {
    const state = this.#state;
    const id = this.#threadId;
    if (state === null || state.phase !== "refused") return false;
    clearInterval(this.#poll);
    this.#unwear();
    this.#set = null;
    this.#threadId = null;
    this.#armed = false;
    this.#patch({
      phase: "brief",
      reason: null,
      refused: [],
      variations: [],
      rounds: [],
      round: 0,
      latest: 0,
      current: 0,
      working: "",
      focus: state.focus + 1,
    });
    if (id !== null) void this.#dropThread(id);
    return true;
  }

  /**
   * Discards the thread of a refused round on the server and reads the list again.
   */
  async #dropThread(id: string): Promise<void> {
    const discard = this.#env.transport.discardVariations;
    if (discard === undefined) return;
    const answer = await discard.call(this.#env.transport, id);
    if (!answer.ok) {
      this.#env.say(`The empty request was not cleared on the server. ${answer.reason}.`);
    }
    await this.#env.refresh();
  }

  /**
   * Moves to the revise field in the footer (R); the look shown is the one a revise starts from.
   */
  #focusRevise(): void {
    const state = this.#state;
    if (state === null || state.phase !== "ready" || (state.arriving ?? 0) > 0) return;
    this.#patch({ reviseFocus: state.reviseFocus + 1 });
  }

  /**
   * Sends the note: the server records it, the loop makes the next round from the look shown, and
   * the rounds so far are kept. The look stays worn while the agent works.
   */
  async #sendRevise(): Promise<void> {
    const state = this.#state;
    const id = this.#threadId;
    const send = this.#env.transport.reviseVariations;
    if (state === null || id === null || send === undefined || state.phase !== "ready") return;
    // A round whose rows are still on the way is revised when they are all in.
    if ((state.arriving ?? 0) > 0) return;
    const note = state.note.trim();
    if (note === "") return this.#env.say("Write what to change first, then send it.");
    // The look shown is named by its own id; the original of this round has an id too (place 0).
    const variation = state.current === 0
      ? scopeValue(id, state.round, 0)
      : state.variations[state.current - 1]?.id ?? "";
    // The phase changes before the request goes, so a second Enter finds the note already sent.
    this.#patch({ phase: "generating", note: "", working: "" });
    const answer = await send.call(this.#env.transport, id, { variation, note });
    if (!answer.ok) {
      this.#patch({ phase: "ready", note });
      return this.#env.say(`The note did not go through, and it is kept. ${answer.reason}.`);
    }
    this.#startPolling(id);
    await this.#env.refresh();
  }

  /**
   * Shows round `round` again: its variations are read and worn as a new round is.
   */
  async #showRound(round: number): Promise<void> {
    const state = this.#state;
    const id = this.#threadId;
    if (state === null || id === null || state.phase !== "ready" || round === state.round) return;
    if (!state.rounds.some((each) => each.round === round)) return;
    await this.#read(id, round);
  }

  async #discard(): Promise<void> {
    const state = this.#state;
    const id = this.#threadId;
    if (state === null) return;
    // While the pick is being written the card only hides: the work goes on and Done and Revert
    // are in the thread.
    if (state.phase === "picking" || id === null) return this.close();
    const discard = this.#env.transport.discardVariations;
    this.close();
    if (discard === undefined) return;
    const answer = await discard.call(this.#env.transport, id);
    if (!answer.ok) this.#env.say(`The design was not discarded on the server. ${answer.reason}.`);
    await this.#env.refresh();
  }

  #patch(change: Partial<DesignViewState>): void {
    if (this.#state === null) return;
    this.#state = { ...this.#state, ...change };
    this.#env.changed();
  }

  /**
   * The element design mode is on, found again by its selector when the page drew it anew.
   */
  #currentTarget(): Element | null {
    const target = this.#target;
    if (target !== null && target.isConnected) return target;
    const capture = this.#capture;
    if (capture === null) return null;
    try {
      // A loose selector can select a stranger after the page redrew: only an element that is
      // confirmed as the picked one is worn.
      const found = [...this.#env.document.querySelectorAll(capture.element.selector)]
        .find((each) => confirmsCapture(each, capture)) ?? null;
      this.#target = found;
      return found;
    } catch (error) {
      // A selector the browser cannot read names no element.
      if (!(error instanceof DOMException)) throw error;
      return null;
    }
  }

  /**
   * Wears `scope` and the kit attributes of `props` on `target`, moving there as the page's motion
   * does. The attributes change inside the same step as `data-nv`, so a morph covers them.
   */
  #wear(
    target: Element,
    scope: string,
    props: readonly PreviewProp[],
    animate = true,
  ): void {
    if (!isScopeValue(scope)) return;
    const generation = ++this.#generation;
    const apply = () => {
      // A close, a discard or a newer switch came first: this look is out of date.
      if (generation !== this.#generation || this.#state === null) return;
      target.setAttribute("data-nv", scope);
      this.#previewFor(target).wear(planPropPreview(target, props));
      this.#worn = scope;
    };
    const motion = this.#env.motion;
    // The canvas draws the tokens itself; there is no element to move between looks.
    const onCanvas = this.#capture !== null && canvasKindOf(this.#capture) !== undefined;
    if (animate && !onCanvas && motion !== undefined && !this.#env.reduced()) {
      motion.switchLook(target, apply);
    } else apply();
  }

  /**
   * The preview of `target`; one made for an element the page has since redrawn is put back first.
   */
  #previewFor(target: Element): PropPreview {
    const held = this.#preview;
    if (held !== null && held.element === target) return held;
    held?.restore();
    this.#preview = new PropPreview(target);
    return this.#preview;
  }

  #unwear(): void {
    this.#generation += 1;
    this.#preview?.restore();
    this.#preview = null;
    this.#target?.removeAttribute("data-nv");
    const found = this.#currentTarget();
    found?.removeAttribute("data-nv");
    this.#worn = "";
    const document = this.#env.document;
    if (this.#sheet !== null) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) =>
        sheet !== this.#sheet
      );
      this.#sheet = null;
    }
  }

  /**
   * Adds the page-wide stylesheet of the round: the transition rules and every variation's rules.
   * The page checks the text again first (every line must be a rule of the shape the server writes),
   * and only a constructable stylesheet is used, which ignores an `@import`; a browser without one
   * gets an honest refusal rather than a `style` element. Answers the reason it did not, or null.
   */
  #install(set: VariationSet): string | null {
    this.#unwear();
    const variations = set.variations.map((variation) => variation.css).join("\n");
    if (!isSafeSheet(variations)) {
      return "The style rules did not pass the page's own check, so nothing is shown. Your files are as they were.";
    }
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync([transitionSheet(variations), variations].join("\n"));
      const document = this.#env.document;
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      this.#sheet = sheet;
      return null;
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof DOMException)) throw error;
      return "This browser cannot show a preview without a stylesheet of its own, so nothing is shown. Your files are as they were.";
    }
  }
}
