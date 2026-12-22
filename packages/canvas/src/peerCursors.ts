/**
 * @module
 * Other people's and agents' cursors on the board (#147, #621, ADR-0144): each in the color
 * `peerColor` gives their session, the same as their locks, as an arrow with their name on a pill
 * of that color. A person's arrow is filled; an agent's is an outline, so the two differ without
 * color. Below the card layer's zoom the scene draws them as Pixi markers, made once per person
 * and only moved, scaled and faded each frame; from it, the card layer draws them over its cards
 * from the same places. Both read one `PeerMotion`, so a cursor glides the same in either.
 */
import { Container, Graphics, Text } from "pixi.js";
import type { CardLayer, DrawnPeer } from "./cardLayer.ts";
import type { Point } from "./camera.ts";
import { fontWidths } from "./fontWidths.ts";
import { PeerMotion } from "./peerMotion.ts";
import { peerChat, peerLabel, peerTextColor } from "./peerLabels.ts";
import { peerColor, type SceneTheme } from "./sceneTheme.ts";

/**
 * How faint an idle cursor is drawn.
 */
export const IDLE_ALPHA = 0.4;

/**
 * Someone else on the board, as the scene is told of them.
 */
export interface CursorPeer {
  readonly session: string;
  readonly name: string;
  readonly kind?: "person" | "agent";
  readonly cursor: Point | null;
  /**
   * Whether the cursor is drawn faint, with its name: an agent's while cursors are hidden.
   */
  readonly dimmed?: boolean;
  /**
   * The short message shown next to the cursor now (#985), or none.
   */
  readonly chat?: string;
}

/**
 * What a frame of cursors needs from the scene: the theme, the camera's zoom, the time, whether
 * motion is reduced, the card layer if the scene has one, and whether it draws the cards now (and
 * so the cursors).
 */
export interface CursorFrame {
  readonly theme: SceneTheme;
  readonly zoom: number;
  readonly now: number;
  readonly still: boolean;
  readonly cards: CardLayer | null;
  readonly overCards: boolean;
}

/**
 * One drawn marker: the look it was made for, the whole marker and its name pill.
 */
interface Marker {
  readonly look: string;
  readonly container: Container;
  readonly name: Container;
}

/**
 * The cursors of everyone else, smoothed, drawn by the scene or handed to the card layer.
 */
export class PeerCursors {
  readonly #motion = new PeerMotion();
  readonly #markers = new Map<string, Marker>();
  readonly #layer: Container;
  readonly #due: () => void;
  /**
   * Everyone else, with the name each cursor shows, worked out once per presence update.
   */
  #peers: readonly (CursorPeer & { readonly label: string })[] = [];
  #handed = false;
  #drawn: readonly DrawnPeer[] = [];
  #idleTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Draws markers in `layer`; `due` asks the scene for a frame of cursors, while one glides or
   * when one turns idle.
   */
  constructor(layer: Container, due: () => void) {
    this.#layer = layer;
    this.#due = due;
  }

  /**
   * Takes who is on the board now, `session` being the watcher's own, at the watcher's `zoom`.
   */
  receive(peers: readonly CursorPeer[], session: string, zoom: number, now: number): void {
    this.#peers = peers.filter((peer) => peer.session !== session).map((peer) => {
      // The message is read again here, so what arrives is cleaned and nothing raw is kept.
      const { chat, ...rest } = peer;
      return { ...rest, label: peerLabel(peer.name), ...chatOf(chat) };
    });
    this.#motion.receive(this.#peers, now, zoom);
  }

  /**
   * Draws every cursor for `frame`, by the card layer when it draws the cards, else as markers,
   * and asks for the next frame while any glides, or for one when the next turns idle.
   */
  draw(frame: CursorFrame): void {
    const drawn = this.#placed(frame);
    this.#drawn = drawn;
    const cards = frame.overCards ? frame.cards : null;
    if (cards !== null && cards.peers !== undefined) {
      this.#hideMarkers();
      cards.peers(drawn, frame.zoom);
      this.#handed = true;
    } else {
      if (this.#handed) frame.cards?.peers?.([], frame.zoom);
      this.#handed = false;
      // A card layer with no cursors of its own leaves the board with none over its cards.
      this.#drawMarkers(cards === null ? drawn : [], frame);
    }
    this.#plan(frame);
  }

  /**
   * Each cursor as it is drawn this frame.
   */
  #placed(frame: CursorFrame): DrawnPeer[] {
    const drawn: DrawnPeer[] = [];
    for (const peer of this.#peers) {
      const place = this.#motion.at(peer.session, frame.now, frame.still);
      if (place === undefined) continue;
      drawn.push({
        session: peer.session,
        label: peer.label,
        agent: peer.kind === "agent",
        color: peerColor(frame.theme, peer.session),
        dimmed: peer.dimmed === true,
        ...place,
        // A cursor with a message is not idle: its name and bubble show while it is said.
        idle: place.idle && peer.chat === undefined,
        ...(peer.chat === undefined ? {} : { chat: peer.chat }),
      });
    }
    return drawn;
  }

  /**
   * Moves, scales and fades a marker for each of `drawn`, making one for a look not seen yet,
   * and removes the markers of those gone.
   */
  #drawMarkers(drawn: readonly DrawnPeer[], frame: CursorFrame): void {
    const scale = frame.zoom > 0 && Number.isFinite(1 / frame.zoom) ? 1 / frame.zoom : 1;
    const shown = new Set<string>();
    for (const peer of drawn) {
      shown.add(peer.session);
      // A marker is made again when anything it draws changes, the message included.
      const look = `${peer.agent ? "agent" : "person"}:${peer.color}:${peer.label}:${
        peer.chat ?? ""
      }`;
      let marker = this.#markers.get(peer.session);
      if (marker === undefined || marker.look !== look) {
        marker?.container.destroy({ children: true });
        marker = markerFor(peer, look, frame.theme);
        this.#markers.set(peer.session, marker);
        this.#layer.addChild(marker.container);
      }
      marker.container.position.set(peer.x, peer.y);
      marker.container.scale.set(scale);
      marker.container.alpha = peer.idle || peer.dimmed ? IDLE_ALPHA : 1;
      marker.name.visible = !peer.idle;
    }
    for (const [session, marker] of this.#markers) {
      if (shown.has(session)) continue;
      marker.container.destroy({ children: true });
      this.#markers.delete(session);
    }
  }

  /**
   * Removes every marker, while the card layer draws the cursors.
   */
  #hideMarkers(): void {
    for (const marker of this.#markers.values()) marker.container.destroy({ children: true });
    this.#markers.clear();
  }

  /**
   * Asks for the next frame while a cursor glides; otherwise sets a timer for the next to turn
   * idle, so it fades without anything else moving.
   */
  #plan(frame: CursorFrame): void {
    if (this.#idleTimer !== null) clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
    if (!frame.still && this.#motion.moving(frame.now)) {
      this.#due();
      return;
    }
    const idleAt = this.#motion.nextIdle(frame.now);
    if (idleAt === undefined) return;
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = null;
      this.#due();
    }, Math.max(0, idleAt - frame.now) + 1);
  }

  /**
   * The cursors drawn in the last frame, by the scene or the card layer.
   */
  get drawn(): readonly DrawnPeer[] {
    return this.#drawn;
  }

  /**
   * Draws every marker anew at the next frame, as a new theme needs.
   */
  restyle(): void {
    this.#hideMarkers();
  }

  /**
   * Stops the idle timer and forgets every cursor.
   */
  destroy(): void {
    if (this.#idleTimer !== null) clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
    this.#hideMarkers();
    this.#motion.clear();
  }
}

/**
 * The size of a cursor's name, and the height of the pill it sits on, in pixels.
 */
const NAME_SIZE = 12;
const PILL_HEIGHT = 19;

/**
 * The arrow a cursor draws: tip at the origin, 16 pixels tall.
 */
const ARROW = Object.freeze([0, 0, 0, 16, 4.5, 12, 11, 12]);

/**
 * `{ chat }` for a message that shows something, else nothing.
 */
function chatOf(value: unknown): { readonly chat?: string } {
  const chat = peerChat(value);
  return chat === undefined ? {} : { chat };
}

/**
 * The widest a message bubble is laid out, in pixels, before its text wraps.
 */
const BUBBLE_WIDTH = 220;

/**
 * The message cut into lines no wider than BUBBLE_WIDTH, breaking inside a word only when the
 * word alone is wider, with `widthOf` the width of a character in pixels. Never empty.
 */
export function bubbleLines(chat: string, widthOf: (character: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  let width = 0;
  for (const character of chat) {
    const next = widthOf(character);
    if (width + next > BUBBLE_WIDTH && line !== "") {
      // Break at the last space of the line when there is one, else inside the word.
      const space = line.lastIndexOf(" ");
      if (space > 0 && character !== " ") {
        lines.push(line.slice(0, space));
        line = line.slice(space + 1);
        width = [...line].reduce((sum, one) => sum + widthOf(one), 0);
      } else {
        lines.push(line.trimEnd());
        line = "";
        width = 0;
      }
    }
    if (line === "" && character === " ") continue;
    line += character;
    width += next;
  }
  lines.push(line.trimEnd());
  return lines;
}

/**
 * The message bubble under a cursor's name pill (#985): the text, wrapped, on a rounded box of the
 * person's color. The text is drawn as text and never read as markup. Sized from the typeface's
 * kept widths, as the name pill is, so it is made without laying text out first.
 */
function bubbleFor(chat: string, color: number, theme: SceneTheme): Container {
  const bubble = new Container();
  const size = NAME_SIZE + 1;
  const widthOf = fontWidths(theme.fontSans);
  const lines = bubbleLines(chat, (character) => widthOf(character, false, size) * size);
  const widest = Math.max(
    ...lines.map((line) =>
      [...line].reduce((sum, character) => sum + widthOf(character, false, size) * size, 0)
    ),
  );
  const text = new Text({
    text: lines.join("\n"),
    style: { fontFamily: theme.fontSans, fontSize: size, fill: peerTextColor(color) },
  });
  text.position.set(8, 5);
  const height = Math.ceil(lines.length * size * 1.3) + 10;
  const box = new Graphics().roundRect(0, 0, Math.ceil(widest) + 16, height, 8).fill(color);
  bubble.addChild(box, text);
  bubble.position.set(12, 16 + PILL_HEIGHT + 4);
  return bubble;
}

/**
 * A marker for `peer`: the arrow, filled for a person and outlined for an agent, and the name on
 * a pill of their color, 4 pixels right of and below the arrow.
 */
function markerFor(peer: DrawnPeer, look: string, theme: SceneTheme): Marker {
  const container = new Container();
  const arrow = new Graphics().poly([...ARROW]);
  if (peer.agent) arrow.fill(theme.canvas).stroke({ color: peer.color, width: 1.5 });
  else arrow.fill(peer.color).stroke({ color: theme.canvas, width: 1 });
  container.addChild(arrow);
  const name = new Container();
  const text = new Text({
    text: peer.label,
    style: {
      fontFamily: theme.fontSans,
      fontSize: NAME_SIZE,
      fill: peerTextColor(peer.color),
      fontWeight: "600",
    },
  });
  text.position.set(6, 2);
  // Measured from the typeface's kept widths, not the Text, so a marker is made without laying
  // its text out first.
  const widthOf = fontWidths(theme.fontSans);
  let width = 0;
  // The kept widths are in ems, a share of the size.
  for (const character of peer.label) width += widthOf(character, true, NAME_SIZE) * NAME_SIZE;
  const pill = new Graphics().roundRect(0, 0, Math.ceil(width) + 12, PILL_HEIGHT, 4).fill(
    peer.color,
  );
  name.addChild(pill, text);
  name.position.set(12, 16);
  container.addChild(name);
  if (peer.chat !== undefined) container.addChild(bubbleFor(peer.chat, peer.color, theme));
  return { look, container, name };
}
