/**
 * @module
 * Other people's and agents' cursors over the kit's cards (#147, #621, ADR-0144). The scene works
 * out where each cursor is drawn every frame and hands the list to the card layer, which keeps it
 * here. React draws a cursor's element only when someone comes, goes, or their name, kind or color
 * changes; every frame in between, each element is moved, scaled and faded directly, so a gliding
 * cursor costs no React render. A cursor is the icon set's pointer in the person's color, filled for a person
 * and outlined for an agent, with the name on a pill of that color, hidden while idle, and the short message it says (#985)
 * in a bubble under the name.
 *
 * ```mermaid
 * flowchart LR
 *   SCENE["Scene: PeerCursors"] -->|"peers(drawn, zoom), every frame"| PLACES["CursorPlaces"]
 *   PLACES -->|"who, when it changes"| REACT["PeerCursorList (React)"]
 *   PLACES -->|"transform and opacity, every frame"| ELEMENTS["Each cursor's element"]
 * ```
 */
import { cssHex, type DrawnPeer, peerTextColor } from "@notorious/canvas";
import { CHAT_SHOW_MS } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import { motionPolicy } from "@notorious/ui/motion";
import { type ReactNode, useSyncExternalStore } from "react";

/**
 * How faint an idle cursor is drawn, as the scene draws it.
 */
const IDLE_OPACITY = "0.4";

/**
 * How far the icon set's pointer draws its tip in from the corner of its 18 px box (about 12% of
 * it), in pixels. The arrow sits that far out so the tip is on the cursor's place (ADR-0473).
 */
const CURSOR_TIP = 2;

/**
 * What the layer writes to a cursor's element: its style and an attribute. A page element has
 * both.
 */
export interface CursorElement {
  readonly style: { setProperty(name: string, value: string): void };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/**
 * Whether two lists hold the same people drawn alike: the same sessions in the same order, each
 * with the same name, kind, color and message. Where they are does not count.
 */
export function samePeople(one: readonly DrawnPeer[], other: readonly DrawnPeer[]): boolean {
  if (one.length !== other.length) return false;
  return one.every((peer, index) => {
    const next = other[index];
    return next !== undefined && next.session === peer.session && next.label === peer.label &&
      next.agent === peer.agent && next.color === peer.color && next.chat === peer.chat;
  });
}

/**
 * The transform that draws a cursor at its place, the same size on screen at any zoom.
 */
export function cursorTransform(peer: DrawnPeer, zoom: number): string {
  const scale = zoom > 0 && Number.isFinite(1 / zoom) ? 1 / zoom : 1;
  const x = Number.isFinite(peer.x) ? peer.x : 0;
  const y = Number.isFinite(peer.y) ? peer.y : 0;
  return `translate(${x}px, ${y}px) scale(${scale})`;
}

/**
 * Where each cursor over the cards is, and the elements that draw them.
 */
export class CursorPlaces {
  #list: readonly DrawnPeer[] = [];
  #places = new Map<string, DrawnPeer>();
  #zoom = 1;
  readonly #listeners = new Set<() => void>();
  readonly #elements = new Map<string, CursorElement>();
  /**
   * What each element was last given, so an unchanged cursor is not written again.
   */
  readonly #written = new WeakMap<CursorElement, string>();

  /**
   * Takes the cursors of this frame at `zoom`: tells React when the people changed, and moves
   * every element drawn.
   */
  update(peers: readonly DrawnPeer[], zoom: number): void {
    this.#zoom = zoom;
    this.#places = new Map(peers.map((peer) => [peer.session, peer]));
    if (!samePeople(this.#list, peers)) {
      this.#list = peers;
      for (const listener of [...this.#listeners]) listener();
    }
    for (const [session, element] of this.#elements) this.#place(session, element);
  }

  /**
   * The people with a cursor over the cards: the same list while nobody comes, goes or changes.
   */
  list = (): readonly DrawnPeer[] => this.#list;

  /**
   * Listens for a change in who has a cursor; answers how to stop.
   */
  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Keeps the element drawing a session's cursor, placing it at once, or forgets it for null.
   */
  element(session: string, element: CursorElement | null): void {
    if (element === null) {
      this.#elements.delete(session);
      return;
    }
    this.#elements.set(session, element);
    this.#place(session, element);
  }

  /**
   * Moves, scales and fades one element to its cursor's place, when that changed.
   */
  #place(session: string, element: CursorElement): void {
    const peer = this.#places.get(session);
    if (peer === undefined) return;
    const transform = cursorTransform(peer, this.#zoom);
    const faint = peer.idle || peer.dimmed === true;
    const written = `${transform}|${peer.idle}|${faint}`;
    if (this.#written.get(element) === written) return;
    this.#written.set(element, written);
    element.style.setProperty("transform", transform);
    element.style.setProperty("opacity", faint ? IDLE_OPACITY : "1");
    if (peer.idle) element.setAttribute("data-idle", "");
    else element.removeAttribute("data-idle");
  }
}

/**
 * What fades a bubble: an element that can animate. A page element can; a test's stand-in, or a
 * page without animations, may not.
 */
export interface Fadeable {
  animate?(keyframes: Keyframe[], options: KeyframeAnimationOptions): unknown;
}

/**
 * Fades a bubble over the last quarter of the time a message is shown (#985): it holds at full
 * strength, then goes. With reduced motion, or where the page cannot animate, it simply goes when
 * the message expires.
 */
export function fadeBubble(element: Fadeable | null): void {
  if (element === null || typeof element.animate !== "function") return;
  if (motionPolicy.reduced()) return;
  element.animate([{ opacity: 1, offset: 0.75 }, { opacity: 0 }], {
    duration: CHAT_SHOW_MS,
    fill: "forwards",
  });
}

/**
 * One cursor: the arrow, filled in the person's color or outlined for an agent, and the name on a
 * pill of that color in the text color that reads on it. The name hides while the cursor is idle.
 */
export function PeerCursor(
  props: {
    readonly label: string;
    readonly agent: boolean;
    readonly color: number;
    readonly chat?: string;
  },
): ReactNode {
  const color = cssHex(props.color);
  return (
    <>
      <span
        data-peer-arrow=""
        className="flex"
        style={{ color, margin: `-${CURSOR_TIP}px 0 0 -${CURSOR_TIP}px` }}
      >
        <Nui.Icon name="mouse-pointer-2" size="md" filled={!props.agent} />
      </span>
      <span
        data-peer-name=""
        className="absolute top-[var(--space-4)] left-[var(--space-3)] rounded-sm px-[var(--space-1-5)] py-[var(--space-0-5)] text-[length:var(--text-caption-size)] leading-[var(--text-caption-line)] font-semibold whitespace-nowrap group-data-[idle]:hidden"
        style={{ background: color, color: cssHex(peerTextColor(props.color)) }}
      >
        {props.label}
      </span>
      {props.chat === undefined ? null : (
        <span
          key={props.chat}
          ref={fadeBubble}
          data-peer-chat=""
          className="absolute top-[var(--space-10)] left-[var(--space-3)] max-w-[calc(var(--space-unit)*56)] rounded-lg px-[var(--space-2)] py-[var(--space-1)] text-body break-words whitespace-pre-wrap"
          style={{ background: color, color: cssHex(peerTextColor(props.color)) }}
        >
          {props.chat}
        </span>
      )}
    </>
  );
}

/**
 * The cursors over the cards, each in an element the places move directly.
 */
export function PeerCursorList(props: { readonly places: CursorPlaces }): ReactNode {
  const { places } = props;
  const peers = useSyncExternalStore(places.subscribe, places.list, places.list);
  return peers.map((peer) => (
    <div
      key={peer.session}
      ref={(element) => places.element(peer.session, element)}
      data-peer-cursor={peer.agent ? "agent" : "person"}
      className="group absolute top-0 left-0 origin-top-left"
    >
      <PeerCursor
        label={peer.label}
        agent={peer.agent}
        color={peer.color}
        {...(peer.chat === undefined ? {} : { chat: peer.chat })}
      />
    </div>
  ));
}
