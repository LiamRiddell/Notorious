/**
 * @module
 *
 * The card layer: which cards are live, how lines slot between them and how the layer draws them as the camera moves.
 */
import { memo, type ReactNode, useCallback, useSyncExternalStore } from "react";
import {
  type CardFrame,
  type CardLayer,
  type DrawnCard,
  type DrawnLine,
  type DrawnPeek,
  type DrawnPeer,
  layerDraws,
  type LiveStyle,
  pinName,
  sameCards,
  sameContent,
} from "@notorious/canvas";
import { NAME_BAND_HEIGHT, NAME_FIELD_MINIMUM } from "../blocks/shared/nameBand.ts";
import { viewOf } from "../blocks/registry.ts";
import { CursorPlaces } from "../peerCursors.tsx";
import { cardOpacity, cardPlacement } from "../cardPlacement.ts";
import { CardSettle } from "../cardSettle.ts";
import { placeWriter } from "../cardWriter.ts";
import {
  cardClip,
  frameTime,
  KIT_CARD_ZOOM,
  looksSame,
  MOTION_MS,
  NEW_CARDS_IN_MOTION,
  NEW_CARDS_PER_FRAME,
  pinValues,
  ZOOM_PROPERTY,
} from "./kitCardParts.ts";
import { type CardElement, KitCard, sameDrawing, transformWriter } from "./kitCard.tsx";
import { BuriedLine } from "./kitCards.tsx";

/**
 * No buried connector drawn anywhere.
 */
const NO_SLOTS: ReadonlyMap<string, readonly DrawnLine[]> = new Map();

/**
 * Where each buried connector is drawn among the cards (ADR-0125), by the card it draws directly
 * after (the empty key: before every card). A line above a card not admitted yet is drawn above
 * the nearest admitted card under that one, so it is never drawn over a card that should cover
 * it; `cards` are every card handed over, in stacking order.
 */
export function lineSlots(
  lines: readonly DrawnLine[],
  cards: readonly DrawnCard[],
  admitted: { has(id: string): boolean },
): ReadonlyMap<string, readonly DrawnLine[]> {
  if (lines.length === 0) return NO_SLOTS;
  let positions: Map<string, number> | null = null;
  const slots = new Map<string, DrawnLine[]>();
  for (const line of lines) {
    let slot = line.above ?? "";
    if (slot !== "" && !admitted.has(slot)) {
      positions ??= new Map(cards.map((card, index) => [card.block.id, index]));
      slot = admittedUnder(cards, positions.get(slot) ?? 0, admitted);
    }
    const list = slots.get(slot);
    if (list === undefined) slots.set(slot, [line]);
    else list.push(line);
  }
  return slots;
}

/**
 * The nearest admitted card under the card at `position`, or the empty key for none.
 */
function admittedUnder(
  cards: readonly DrawnCard[],
  position: number,
  admitted: { has(id: string): boolean },
): string {
  for (let at = position - 1; at >= 0; at--) {
    const id = cards[at]?.block.id;
    if (id !== undefined && admitted.has(id)) return id;
  }
  return "";
}

/**
 * Whether two placements draw the same lines in the same places.
 */
export function sameSlots(
  one: ReadonlyMap<string, readonly DrawnLine[]>,
  other: ReadonlyMap<string, readonly DrawnLine[]>,
): boolean {
  if (one === other) return true;
  if (one.size !== other.size) return false;
  for (const [slot, lines] of one) {
    const others = other.get(slot);
    if (others === undefined || others.length !== lines.length) return false;
    if (lines.some((line, index) => line !== others[index])) return false;
  }
  return true;
}

/**
 * The card layer the scene draws through: it keeps the cards on screen for React, and moves
 * its element with the camera directly.
 */
export class KitCardLayer implements CardLayer {
  #cards: readonly DrawnCard[] = [];
  /**
   * The drawn cards' ids in drawing order, a new list only when a card came, went or moved in
   * the order; each card by id; and who listens to one card (#270). A patch to one note tells
   * that note's card and nothing else, so React draws one card, not the list.
   */
  #ids: readonly string[] = [];
  #byId = new Map<string, DrawnCard>();
  readonly #cardListeners = new Map<string, Set<() => void>>();
  /**
   * The card being edited, drawn in its own slot whatever the zoom.
   */
  #editing: DrawnCard | null = null;
  readonly #listeners = new Set<() => void>();
  #peek: DrawnPeek | null = null;
  readonly #peekListeners = new Set<() => void>();
  #element: CardElement | null = null;
  /**
   * Where the transform of the element last attached is written.
   */
  #moved: { readonly element: CardElement; readonly style: LiveStyle } | null = null;
  /**
   * Each drawn card's element, so a card that only moved is moved directly, without React,
   * with how far above its block its kind's card starts when the card said so.
   */
  readonly #elements = new Map<string, { element: CardElement; offsetTop?: number }>();
  /**
   * The card each element was last placed for.
   */
  readonly #placed = new WeakMap<CardElement, DrawnCard>();
  readonly #settling = new CardSettle();
  /**
   * Where each moved card's place is written, made when it first moves, until its element goes.
   */
  readonly #writers = new Map<CardElement, LiveStyle | null>();
  #transform = "";
  /**
   * The zoom the cards were last placed at, and the zoom each edited card was told.
   */
  #zoom = 1;
  readonly #marked = new WeakMap<CardElement, number>();
  /**
   * The canvas size the scene last gave, and the pin each edited card was last told.
   */
  #viewport: { readonly width: number; readonly height: number } | null = null;
  readonly #pinned = new WeakMap<CardElement, string>();
  /**
   * The cards the scene handed over last, of which `#cards` are the ones admitted so far.
   */
  #latest: CardFrame | null = null;
  /**
   * The cards admitted to be drawn, kept while they stay on screen so a card React is still
   * mounting is never taken away again.
   */
  #admitted = new Set<string>();
  /**
   * The frame cards were last admitted in, by its time, and how many new ones it took.
   */
  #admitFrame: number | null = null;
  #freshInFrame = 0;
  /**
   * When the camera last moved, by `performance.now()`.
   */
  #movedAt = Number.NEGATIVE_INFINITY;
  /**
   * Whether the layer drew the cards at the zoom of its last frame, so it keeps on just below
   * KIT_CARD_ZOOM.
   */
  #drawing = false;
  #later = 0;
  /**
   * The buried connectors handed over last (ADR-0125), and where each is drawn among the cards
   * admitted so far.
   */
  #lineInput: readonly DrawnLine[] = [];
  #slots: ReadonlyMap<string, readonly DrawnLine[]> = NO_SLOTS;
  /**
   * Where drawn heights go; the board controller points it at the scene.
   */
  onHeight: (id: string, height: number, width?: number) => void = () => {};
  /**
   * Called when a card has been drawn, so the scene stops drawing its own copy.
   */
  onDrawn: () => void = () => {};

  draws(zoom: number): boolean {
    return layerDraws((at) => at >= KIT_CARD_ZOOM, zoom, this.#drawing);
  }

  update(frame: CardFrame): void {
    const { x, y, zoom } = frame.camera;
    // A camera that changed from the last frame is moving; the first frame is not.
    const last = this.#latest?.camera;
    if (last !== undefined && (last.x !== x || last.y !== y || last.zoom !== zoom)) {
      this.#movedAt = performance.now();
    }
    this.#drawing = this.draws(zoom);
    this.#transform = `translate(${-x * zoom}px, ${-y * zoom}px) scale(${zoom})`;
    if (this.#element !== null) this.#moved?.style.style.setProperty("transform", this.#transform);
    this.#latest = frame;
    this.#zoom = zoom;
    const editingChanged = this.#updateEditing(frame.editing ?? null);
    this.#viewport = frame.viewport ?? null;
    this.#markZoom();
    this.#markPin();
    const cards = this.#admit(frame.cards);
    this.#placeLines();
    if (sameCards(this.#cards, cards)) {
      if (editingChanged) this.#tell(true, []);
      return;
    }
    // Cards that only moved (a drag) are moved where they are drawn; React draws again only
    // when a card changed, came into view or left it. Cards are placed directly either way,
    // so an element React does not redraw is never left where a direct move put it.
    const moved = sameContent(this.#cards, cards);
    const { listChanged, changed } = this.#keep(cards);
    const unplaced = this.#place(cards);
    this.#settling.note(changed, this.#byId);
    this.#settling.settle(this.#byId, this.#elements, (element) => this.#writerOf(element));
    if (moved && unplaced.length === 0 && !editingChanged) return;
    this.#tell(listChanged || editingChanged, new Set([...changed, ...unplaced]));
  }

  /**
   * Keeps `cards` as the ones drawn, and answers whether the list of ids changed and which
   * cards are not the very objects drawn before.
   */
  #keep(cards: readonly DrawnCard[]): { listChanged: boolean; changed: string[] } {
    const changed: string[] = [];
    const byId = new Map<string, DrawnCard>();
    for (const card of cards) {
      byId.set(card.block.id, card);
      // A card that only moved is placed directly (#place) and not drawn again by React.
      const before = this.#byId.get(card.block.id);
      if (before === undefined || !looksSame(before, card)) changed.push(card.block.id);
    }
    const ids = this.#ids;
    const listChanged = cards.length !== ids.length ||
      cards.some((card, index) => card.block.id !== ids[index]);
    this.#cards = cards;
    this.#byId = byId;
    if (listChanged) this.#ids = cards.map((card) => card.block.id);
    return { listChanged, changed };
  }

  /**
   * Tells React what changed: the list's listeners when cards came, went or the edited card
   * changed, and each changed card's own listeners.
   */
  #tell(list: boolean, changed: Iterable<string>): void {
    if (list) { for (const listener of [...this.#listeners]) listener(); }
    for (const id of changed) {
      for (const listener of [...this.#cardListeners.get(id) ?? []]) listener();
    }
  }

  /**
   * Lets go of every card, the edited one included, and of the cards still waiting to be
   * admitted, and tells React at once. The board controller calls it as its board closes, so
   * the one layer the board screen keeps never shows a card of the board left over the next
   * one while that board's scene starts (#472).
   */
  clear(): void {
    this.#drawing = false;
    if (this.#later !== 0) cancelAnimationFrame(this.#later);
    this.#later = 0;
    this.#latest = null;
    this.#admitted = new Set();
    this.#lineInput = [];
    const held = this.#cards.length > 0 || this.#editing !== null || this.#slots.size > 0;
    this.#slots = NO_SLOTS;
    this.#keep([]);
    this.#editing = null;
    this.cursors.update([], this.#zoom);
    if (held) this.#tell(true, []);
  }

  /**
   * Other people's and agents' cursors over the cards (#147), moved directly every frame.
   */
  readonly cursors = new CursorPlaces();

  peers(peers: readonly DrawnPeer[], zoom: number): void {
    this.cursors.update(peers, zoom);
  }

  lines(lines: readonly DrawnLine[]): void {
    this.#lineInput = lines;
    this.#placeLines();
  }

  /**
   * Places the buried connectors among the cards admitted now, and tells React when any moved.
   */
  #placeLines(): void {
    const slots = lineSlots(this.#lineInput, this.#latest?.cards ?? [], this.#admitted);
    if (sameSlots(this.#slots, slots)) return;
    this.#slots = slots;
    this.#tell(true, []);
  }

  /**
   * Where each buried connector is drawn: the same map while none moves.
   */
  lineSlots = (): ReadonlyMap<string, readonly DrawnLine[]> => this.#slots;

  /**
   * Takes the card being edited; true when React must draw it again. A card that only moved
   * (a pan, a zoom) is moved where it is drawn.
   */
  #updateEditing(next: DrawnCard | null): boolean {
    const previous = this.#editing;
    if (next === previous) return false;
    this.#editing = next;
    if (previous !== null && next !== null && sameDrawing(previous, next)) {
      return this.#place([next]).length > 0;
    }
    return true;
  }

  /**
   * The card being edited, or null.
   */
  editingCard = (): DrawnCard | null => this.#editing;

  /**
   * Tells the edited card the zoom, in its `--board-zoom` variable, for what it draws at one size
   * on screen (a frame's name band). Only that one element is written, and only when the zoom
   * or the element changed, so a zoom restyles nothing else.
   */
  #markZoom(): void {
    const id = this.#editing?.block.id;
    const element = id === undefined ? undefined : this.#elements.get(id)?.element;
    if (element === undefined || !Number.isFinite(this.#zoom) || this.#zoom <= 0) return;
    if (this.#marked.get(element) === this.#zoom) return;
    this.#marked.set(element, this.#zoom);
    element.style.setProperty(ZOOM_PROPERTY, String(this.#zoom));
  }

  /**
   * Tells the edited frame where its name field sits so it stays on screen (#1116), in the
   * variables the field's band reads. Worked out from the camera and the canvas size the scene
   * gave, with nothing read from the page, and written only when it changed.
   */
  #markPin(): void {
    const editing = this.#editing;
    const element = editing === null ? undefined : this.#elements.get(editing.block.id)?.element;
    const camera = this.#latest?.camera;
    const viewport = this.#viewport;
    if (editing === null || element === undefined || camera === undefined) return;
    if (viewport === null || editing.block.kind !== "frame") return;
    const found = pinName({
      rect: editing.rect,
      camera,
      viewport,
      band: NAME_BAND_HEIGHT,
      minimum: NAME_FIELD_MINIMUM,
      whole: true,
    });
    const pin = found;
    const key = pin === null ? "" : `${pin.dx} ${pin.dy} ${pin.width}`;
    if (this.#pinned.get(element) === key) return;
    this.#pinned.set(element, key);
    for (const [name, value] of pinValues(pin)) {
      element.style.setProperty(name, value);
    }
  }

  /**
   * The cards to draw this frame: every card already admitted, and at most
   * NEW_CARDS_PER_FRAME new ones; the rest follow on later frames. While the camera moves, the
   * scene's frame and the layer's own next frame share one frame's NEW_CARDS_IN_MOTION, counted
   * by the frame's time (#159).
   */
  #admit(cards: readonly DrawnCard[]): readonly DrawnCard[] {
    const admitted = new Set<string>();
    const frame = frameTime();
    const moving = performance.now() - this.#movedAt < MOTION_MS;
    if (!moving || frame === null || frame !== this.#admitFrame) {
      this.#admitFrame = frame;
      this.#freshInFrame = 0;
    }
    const limit = moving ? NEW_CARDS_IN_MOTION : NEW_CARDS_PER_FRAME;
    const drawn = cards.filter((card) => {
      const id = card.block.id;
      if (!this.#admitted.has(id)) {
        if (this.#freshInFrame >= limit) return false;
        this.#freshInFrame++;
      }
      admitted.add(id);
      return true;
    });
    this.#admitted = admitted;
    if (drawn.length < cards.length) this.#continue();
    return drawn.length === cards.length ? cards : drawn;
  }

  /**
   * Admits more cards on the next frame.
   */
  #continue(): void {
    if (this.#later !== 0) return;
    this.#later = requestAnimationFrame(() => {
      this.#later = 0;
      if (this.#latest !== null) this.update(this.#latest);
    });
  }

  shows(id: string): boolean {
    // A container being renamed draws only its name band, so the scene keeps drawing the rest.
    const editing = this.#editing;
    if (editing !== null && editing.block.id === id) {
      return viewOf(editing.block.kind)?.definition.layer !== "container" && this.#elements.has(id);
    }
    return this.#elements.has(id);
  }

  /**
   * Moves each drawn card's element to its place if the card changed since it was placed, and
   * answers the cards with no element yet, which React must draw.
   */
  #place(cards: readonly DrawnCard[]): string[] {
    const unplaced: string[] = [];
    for (const card of cards) {
      const entry = this.#elements.get(card.block.id);
      if (entry === undefined) {
        unplaced.push(card.block.id);
        continue;
      }
      const element = entry.element;
      const was = this.#placed.get(element);
      if (was === card) continue;
      this.#placed.set(element, card);
      const transform = cardPlacement(card, entry.offsetTop);
      // A card moved inside a clipping frame is cut off where it now crosses the edge (#134).
      const clip = cardClip(card, entry.offsetTop);
      const writer = this.#writerOf(element);
      // A card whose block enters fades in with its scale (rule P4); the empty string gives the
      // element its own opacity back once it is whole.
      const opacity = cardOpacity(card);
      if (writer === null) {
        element.style.transform = transform;
        element.style.setProperty("clip-path", clip ?? "");
        if (opacity !== "" || was?.enter !== undefined) {
          element.style.setProperty("opacity", opacity);
        }
      } else {
        writer.style.setProperty("transform", transform);
        writer.style.setProperty("clip-path", clip ?? "none");
        if (opacity !== "" || was?.enter !== undefined) {
          writer.style.setProperty("opacity", opacity);
        }
      }
    }
    return unplaced;
  }

  /**
   * Where `element`'s place is written, made on first use; null to write its own style.
   */
  #writerOf(element: CardElement): LiveStyle | null {
    const held = this.#writers.get(element);
    if (held !== undefined) return held;
    const made = placeWriter(element);
    this.#writers.set(element, made);
    return made;
  }

  /**
   * Gives up the rule that moved a card's element, which has gone.
   */
  #forget(element: CardElement | undefined): void {
    if (element === undefined) return;
    this.#writers.get(element)?.release();
    this.#writers.delete(element);
    this.#placed.delete(element);
  }

  /**
   * Where each card's element is, kept by the cards as they mount and unmount.
   */
  element = (id: string, element: CardElement | null, offsetTop?: number): void => {
    const held = this.#elements.get(id)?.element;
    if (held !== undefined && held !== element) this.#forget(held);
    if (element === null) this.#elements.delete(id);
    else this.#elements.set(id, offsetTop === undefined ? { element } : { element, offsetTop });
    if (element !== null) {
      this.#settling.settle(this.#byId, this.#elements, (one) => this.#writerOf(one), id);
    }
    if (element !== null && id === this.#editing?.block.id) {
      this.#markZoom();
      this.#markPin();
    }
    this.onDrawn();
  };

  /**
   * The element the cards are drawn in, moved with the camera.
   */
  attach(element: CardElement | null): void {
    this.#element = element;
    if (element === null) return;
    // React hands the same element again on every draw; a new one takes a new rule.
    if (this.#moved?.element !== element) {
      this.#moved?.style.release();
      this.#moved = { element, style: transformWriter(element) };
    }
    this.#moved.style.style.setProperty("transform", this.#transform);
  }

  /**
   * The peek of a collapsed card, handed over by the scene after the pointer has rested on it, or
   * null. Kept apart from the cards so opening one draws nothing else (#771).
   */
  peek(peek: DrawnPeek | null): void {
    if (this.#peek === peek) return;
    this.#peek = peek;
    for (const listener of this.#peekListeners) listener();
  }

  /**
   * The peek open now, or null.
   */
  currentPeek = (): DrawnPeek | null => this.#peek;

  /**
   * Listens to the peek opening, changing and closing.
   */
  subscribePeek = (listener: () => void): () => void => {
    this.#peekListeners.add(listener);
    return () => this.#peekListeners.delete(listener);
  };

  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  cards = (): readonly DrawnCard[] => this.#cards;

  /**
   * The drawn cards' ids in drawing order: the same list while no card comes, goes or moves in
   * the order.
   */
  ids = (): readonly string[] => this.#ids;

  /**
   * One drawn card by id, or undefined when it is not drawn.
   */
  card = (id: string): DrawnCard | undefined => this.#byId.get(id);

  /**
   * Listens to one card: told when that card changes, never for another.
   */
  subscribeCard = (id: string, listener: () => void): () => void => {
    let listeners = this.#cardListeners.get(id);
    if (listeners === undefined) this.#cardListeners.set(id, listeners = new Set());
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && this.#cardListeners.get(id) === listeners) {
        this.#cardListeners.delete(id);
      }
    };
  };
}

/**
 * One drawn card, listening to its own block (#270): drawn again only when its card changes.
 */
export const LiveCard = memo(function LiveCard(props: {
  readonly id: string;
  readonly layer: KitCardLayer;
  readonly onHeight: (id: string, height: number, width?: number) => void;
  readonly onRender?: ((id: string) => void) | undefined;
}): ReactNode {
  const { id, layer } = props;
  const subscribe = useCallback((listener: () => void) => layer.subscribeCard(id, listener), [
    layer,
    id,
  ]);
  const read = useCallback(() => layer.card(id), [layer, id]);
  const card = useSyncExternalStore(subscribe, read, read);
  props.onRender?.(id);
  return card === undefined
    ? null
    : <KitCard card={card} onHeight={props.onHeight} onElement={layer.element} />;
});

/**
 * The cards in drawing order with each buried connector after the card it draws above, in one
 * flat list, so a card never moves to another list (and mounts again) when a line comes or goes.
 */
export function cardsAndLines(
  ids: readonly string[],
  slots: ReadonlyMap<string, readonly DrawnLine[]>,
  cardOf: (id: string) => ReactNode,
): ReactNode[] {
  const drawn: ReactNode[] = [];
  const addLines = (slot: string) => {
    for (const line of slots.get(slot) ?? []) {
      drawn.push(<BuriedLine key={`line:${line.id}`} id={line.id} marks={line.marks} />);
    }
  };
  addLines("");
  for (const id of ids) {
    drawn.push(cardOf(id));
    if (slots.size > 0) addLines(id);
  }
  return drawn;
}
