/**
 * @module
 * Other people's cursors as the scene draws them (#147, ADR-0144): one marker per person in the
 * color `peerColor` gives their session, the same at any zoom, faint without its name when idle;
 * the card layer is handed the same places while it draws the cards, and told of none once it
 * stops; the watcher's own cursor is never drawn; a frame is asked for while a cursor glides and
 * once when one turns idle. Hostile: prototype words as sessions and names shaped like markup.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { Container, Text } from "pixi.js";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { CardLayer, DrawnPeer } from "../src/cardLayer.ts";
import {
  bubbleLines,
  type CursorFrame,
  type CursorPeer,
  IDLE_ALPHA,
  PeerCursors,
} from "../src/peerCursors.ts";
import { PEER_IDLE_MS, PEER_INTERVAL_MS, PEER_TRAIL_MS } from "../src/peerMotion.ts";
import { peerColor } from "../src/sceneTheme.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A frame at `now` and `zoom`, drawn by the scene or handed to `cards`.
 */
function frame(now: number, zoom = 1, cards: CardLayer | null = null, still = false): CursorFrame {
  return { theme: FALLBACK_THEME, zoom, now, still, cards, overCards: cards?.draws(zoom) === true };
}

/**
 * A card layer that keeps what it is handed.
 */
function recordingLayer(): CardLayer & { handed: (readonly DrawnPeer[])[] } {
  const handed: (readonly DrawnPeer[])[] = [];
  return { handed, draws: () => true, update: () => {}, peers: (peers) => handed.push(peers) };
}

/**
 * The names drawn in `layer`'s markers.
 */
function names(layer: Container): string[] {
  return layer.children.flatMap((marker) =>
    marker.children.flatMap((part) =>
      part.children.flatMap((child) => child instanceof Text ? [child.text] : [])
    )
  );
}

const AYO: CursorPeer = { session: "ayo", name: "Ayo", kind: "person", cursor: { x: 10, y: 20 } };
const AGENT: CursorPeer = {
  session: "agent-1",
  name: "Research agent",
  kind: "agent",
  cursor: { x: 50, y: 60 },
};

Deno.test("peer cursors: one marker each, the watcher's own left out, the same size at any zoom", () => {
  const layer = new Container();
  const cursors = new PeerCursors(layer, () => {});
  const own: CursorPeer = { session: "me", name: "Me", cursor: { x: 0, y: 0 } };
  cursors.receive([AYO, AGENT, own], "me", 1, 0);
  cursors.draw(frame(0, 2));
  assertEquals(names(layer), ["Ayo", "Research agent"]);
  const marker = layer.children[0];
  assertEquals([marker?.x, marker?.y], [10, 20]);
  assertEquals(marker?.scale.x, 0.5, "half size at 200%, so the same on screen");
  // Drawing again reuses each marker.
  cursors.draw(frame(1, 1));
  assertEquals(layer.children[0], marker);
  assertEquals(marker?.scale.x, 1);
  cursors.destroy();
  assertEquals(layer.children.length, 0);
});

Deno.test("peer cursors: the name pill is as wide as its name, in ems of the name's size", () => {
  const layer = new Container();
  const cursors = new PeerCursors(layer, () => {});
  cursors.receive([{ ...AYO, name: "A" }, { ...AGENT, name: "A much longer name" }], "me", 1, 0);
  cursors.draw(frame(0, Number.MIN_VALUE));
  const [short, long] = layer.children.map((marker) => marker.children[1]?.children[0]?.width ?? 0);
  assert((long ?? 0) > (short ?? 0) + 100, `pills ${short} and ${long} wide`);
  assertEquals(layer.children[0]?.scale.x, 1, "a zoom too small to divide by draws at its size");
  cursors.destroy();
});

Deno.test("peer cursors: idle markers are faint and nameless, and a new name makes a new marker", () => {
  const layer = new Container();
  const cursors = new PeerCursors(layer, () => {});
  cursors.receive([AYO], "me", 1, 0);
  cursors.draw(frame(PEER_IDLE_MS));
  const marker = layer.children[0];
  assertEquals(marker?.alpha, IDLE_ALPHA);
  assertFalse(marker?.children[1]?.visible, "the name pill hidden");
  cursors.receive([{ ...AYO, name: "Ayo B", cursor: { x: 11, y: 20 } }], "me", 1, PEER_IDLE_MS);
  cursors.draw(frame(PEER_IDLE_MS));
  assert(layer.children[0] !== marker, "a new name draws a new marker");
  assertEquals(layer.children[0]?.alpha, 1);
  assertEquals(names(layer), ["Ayo B"]);
});

Deno.test("peer cursors: a dimmed cursor is faint and keeps its name (#154)", () => {
  const layer = new Container();
  const cards = recordingLayer();
  const cursors = new PeerCursors(layer, () => {});
  cursors.receive([{ ...AGENT, dimmed: true }], "me", 1, 0);
  cursors.draw(frame(0));
  assertEquals(layer.children[0]?.alpha, IDLE_ALPHA);
  assert(layer.children[0]?.children[1]?.visible === true, "the name still shown");
  cursors.draw(frame(1, 1, cards));
  assertEquals(cards.handed.at(-1)?.[0]?.dimmed, true);
  cursors.receive([AGENT], "me", 1, 2);
  cursors.draw(frame(2));
  assertEquals(layer.children[0]?.alpha, 1, "shown again in full");
  cursors.destroy();
});

Deno.test("peer cursors: the card layer is handed the places while it draws, and none after", () => {
  const layer = new Container();
  const cards = recordingLayer();
  const cursors = new PeerCursors(layer, () => {});
  cursors.receive([AYO, AGENT], "me", 1, 0);
  cursors.draw(frame(0, 1, cards));
  assertEquals(layer.children.length, 0, "the scene draws none over the cards");
  const handed = cards.handed.at(-1) ?? [];
  assertEquals(handed.map((peer) => [peer.session, peer.label, peer.agent]), [
    ["ayo", "Ayo", false],
    ["agent-1", "Research agent", true],
  ]);
  assertEquals(handed[0]?.color, peerColor(FALLBACK_THEME, "ayo"));
  // Zoomed out, the scene draws them, and the card layer is told of none, once.
  const out = { ...cards, draws: () => false };
  cursors.draw(frame(1, 1, out));
  cursors.draw(frame(2, 1, out));
  assertEquals(layer.children.length, 2);
  assertEquals(cards.handed.length, 2);
  assertEquals(cards.handed.at(-1), [], "the layer told of none once it stops");
  // Back over the cards, the markers go again.
  cursors.draw(frame(3, 1, cards));
  assertEquals(layer.children.length, 0);
  assertEquals(cards.handed.at(-1)?.length, 2);
});

Deno.test("peer cursors: a card layer without cursors leaves the board with none over the cards", () => {
  const layer = new Container();
  const cursors = new PeerCursors(layer, () => {});
  cursors.receive([AYO], "me", 1, 0);
  cursors.draw(frame(0, 1, { draws: () => true, update: () => {} }));
  assertEquals(layer.children.length, 0);
});

Deno.test("peer cursors: a frame is asked for while a cursor glides, and when one turns idle", async () => {
  const layer = new Container();
  let asked = 0;
  const cursors = new PeerCursors(layer, () => asked++);
  cursors.receive([AYO], "me", 1, 0);
  cursors.receive([{ ...AYO, cursor: { x: 40, y: 20 } }], "me", 1, PEER_INTERVAL_MS);
  cursors.draw(frame(PEER_INTERVAL_MS));
  assertEquals(asked, 1, "gliding");
  cursors.draw(frame(PEER_INTERVAL_MS + PEER_TRAIL_MS, 1, null, true));
  assertEquals(asked, 1, "with reduced motion nothing glides");
  cursors.destroy();
  // At rest a timer asks once when the cursor turns idle; here it is one millisecond away.
  const resting = new PeerCursors(layer, () => asked++);
  resting.receive([AYO], "me", 1, 0);
  resting.draw(frame(PEER_IDLE_MS - 1));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(asked, 2, "the idle turn");
  resting.destroy();
});

Deno.test("peer cursors: hostile: prototype words and markup are ordinary sessions and names", async () => {
  await expectPrototypeUntouched(() => {
    const layer = new Container();
    const cursors = new PeerCursors(layer, () => {});
    const peers = PROTOTYPE_WORDS.map((session, index) => ({
      session,
      name: index === 0 ? "<b onclick=x>A</b>" : session,
      cursor: { x: index, y: 0 },
    }));
    cursors.receive(peers, "me", 1, 0);
    cursors.draw(frame(0));
    assertEquals(layer.children.length, PROTOTYPE_WORDS.length);
    assertEquals(names(layer)[0], "<b onclick=x>A</b>");
    cursors.destroy();
  });
});

/**
 * The message texts drawn in `layer`'s markers: every text but each marker's name.
 */
function bubbles(layer: Container): string[] {
  const found: string[] = [];
  const walk = (node: Container): void => {
    for (const child of node.children) {
      if (child instanceof Text) found.push(child.text);
      else if (child instanceof Container) walk(child);
    }
  };
  walk(layer);
  return found;
}

Deno.test("peer cursors: a message draws a bubble under the name, and a cursor saying one is not idle (#985)", () => {
  const layer = new Container();
  const cursors = new PeerCursors(layer, () => {});
  cursors.receive([{ ...AYO, chat: "On my way" }], "me", 1, 0);
  cursors.draw(frame(PEER_IDLE_MS));
  assertEquals(bubbles(layer), ["Ayo", "On my way"]);
  assertEquals(layer.children[0]?.alpha, 1, "a cursor with a message is not faint");
  assert(layer.children[0]?.children[1]?.visible, "and its name shows");
  // The message going away draws a marker without it.
  cursors.receive([AYO], "me", 1, PEER_IDLE_MS);
  cursors.draw(frame(PEER_IDLE_MS));
  assertEquals(bubbles(layer), ["Ayo"]);
  cursors.destroy();
});

Deno.test("peer cursors: a message is handed to the card layer cleaned, and hostile text is plain text (#985)", () => {
  const layer = new Container();
  const cards = recordingLayer();
  const cursors = new PeerCursors(layer, () => {});
  cursors.receive([{ ...AYO, chat: "  a\u200Bb\u202Ec  <b>x</b> " }, AGENT], "me", 1, 0);
  cursors.draw(frame(0, 1, cards));
  assertEquals(cards.handed.at(-1)?.map((one) => one.chat), ["abc <b>x</b>", undefined]);
  // Text with nothing visible in it, or none, is drawn as no message.
  cursors.receive([{ ...AYO, chat: "\u200B\u200B" }, { ...AGENT, chat: "" }], "me", 1, 0);
  cursors.draw(frame(1, 1, cards));
  assertEquals(cards.handed.at(-1)?.map((one) => one.chat), [undefined, undefined]);
  cursors.destroy();
});

Deno.test("bubble lines: short text is one line; long text wraps at spaces, then inside a long word (#985)", () => {
  const ten = () => 10;
  assertEquals(bubbleLines("On my way", ten), ["On my way"]);
  const wrapped = bubbleLines("one two three four five six seven eight nine ten eleven", ten);
  assert(wrapped.length > 1);
  assert(wrapped.every((line) => [...line].length * 10 <= 220), JSON.stringify(wrapped));
  assertEquals(wrapped.join(" "), "one two three four five six seven eight nine ten eleven");
  const word = bubbleLines("x".repeat(60), ten);
  assertEquals(word.map((line) => line.length), [22, 22, 16]);
  // Nothing in, one empty line out; a width that is zero or huge never loops or throws.
  assertEquals(bubbleLines("", ten), [""]);
  assertEquals(bubbleLines("abc", () => 0), ["abc"]);
  assertEquals(bubbleLines("abc", () => 1e9).join(""), "abc");
  assertEquals(bubbleLines("a b", () => Number.NaN).join(" ").replaceAll("  ", " "), "a b");
});
