/**
 * @module
 * Other people's cursors over the kit's cards (#147, #621, ADR-0144): React hears of a change
 * only when someone comes, goes, or their name, kind or color changes, and every frame in between
 * each element is moved, scaled and faded directly, written only when it changed. Boundary: no
 * cursors, a zoom that cannot be measured, an element given before its place. Hostile: prototype
 * words as sessions, markup as a name, and 50 cursors moving within a frame.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
} from "#test-kit";
import type { DrawnPeer } from "@notorious/canvas";
import {
  type CursorElement,
  CursorPlaces,
  cursorTransform,
  fadeBubble,
  PeerCursor,
  PeerCursorList,
  samePeople,
} from "../src/peerCursors.tsx";

/**
 * A cursor at (`x`, `y`).
 */
function peer(session: string, x = 0, y = 0, idle = false): DrawnPeer {
  return { session, label: session, agent: false, color: 0x2563eb, x, y, idle };
}

/**
 * An element that records what is written to it.
 */
function recordingElement(): CursorElement & {
  styles: Map<string, string>;
  attributes: Set<string>;
  writes: number;
} {
  const styles = new Map<string, string>();
  const attributes = new Set<string>();
  const element = {
    styles,
    attributes,
    writes: 0,
    style: {
      setProperty: (name: string, value: string) => {
        element.writes++;
        styles.set(name, value);
      },
    },
    setAttribute: (name: string) => attributes.add(name),
    removeAttribute: (name: string) => attributes.delete(name),
  };
  return element;
}

Deno.test("peer cursors: React hears only of people coming, going or changing", () => {
  const places = new CursorPlaces();
  let told = 0;
  const stop = places.subscribe(() => told++);
  places.update([peer("ayo", 0, 0)], 1);
  assertEquals(told, 1);
  const list = places.list();
  places.update([peer("ayo", 10, 5)], 2);
  assertEquals(told, 1, "a move is no change for React");
  assertEquals(places.list(), list, "the same list while nobody changes");
  places.update([{ ...peer("ayo"), label: "Ayo B" }], 2);
  places.update([{ ...peer("ayo"), label: "Ayo B", agent: true }], 2);
  places.update([{ ...peer("ayo"), label: "Ayo B", agent: true, color: 0xdb2777 }], 2);
  places.update([], 2);
  assertEquals(told, 5);
  stop();
  places.update([peer("mira")], 1);
  assertEquals(told, 5, "a listener that stopped hears nothing");
});

Deno.test("peer cursors: each element is moved, scaled and faded directly", () => {
  const places = new CursorPlaces();
  const element = recordingElement();
  places.update([peer("ayo", 10, 20)], 2);
  places.element("ayo", element);
  assertEquals(element.styles.get("transform"), "translate(10px, 20px) scale(0.5)");
  assertEquals(element.styles.get("opacity"), "1");
  places.update([peer("ayo", 12, 20, true)], 1);
  assertEquals(element.styles.get("transform"), "translate(12px, 20px) scale(1)");
  assertEquals(element.styles.get("opacity"), "0.4");
  assert(element.attributes.has("data-idle"), "the name hides while idle");
  // Dimmed, an agent's cursor is faint and keeps its name (#154).
  places.update([{ ...peer("ayo", 12, 20), dimmed: true }], 1);
  assertEquals(element.styles.get("opacity"), "0.4");
  assert(!element.attributes.has("data-idle"), "the name stays");
  places.update([peer("ayo", 12, 20, true)], 1);
  // Unchanged, nothing is written again.
  const writes = element.writes;
  places.update([peer("ayo", 12, 20, true)], 1);
  assertEquals(element.writes, writes);
  places.update([peer("ayo", 13, 20)], 1);
  assert(!element.attributes.has("data-idle"));
  // A forgotten element is never written again.
  places.element("ayo", null);
  places.update([peer("ayo", 99, 99)], 1);
  assertEquals(element.styles.get("transform"), "translate(13px, 20px) scale(1)");
});

Deno.test("peer cursors: the list draws each cursor in its color, the name as text", () => {
  const places = new CursorPlaces();
  places.update([{ ...peer("a"), label: "<img src=x>" }, { ...peer("b"), agent: true }], 1);
  const html = renderToStaticMarkup(<PeerCursorList places={places} />);
  assertStringIncludes(html, "&lt;img src=x&gt;");
  assertStringIncludes(html, 'data-peer-cursor="person"');
  assertStringIncludes(html, 'data-peer-cursor="agent"');
  assertStringIncludes(html, "group-data-[idle]:hidden", "the name hides while idle");
  // White on blue, dark on amber.
  const blue = renderToStaticMarkup(<PeerCursor label="A" agent={false} color={0x2563eb} />);
  assertStringIncludes(blue, "color:#ffffff");
  const amber = renderToStaticMarkup(<PeerCursor label="A" agent color={0xd97706} />);
  assertStringIncludes(amber, "color:#111827");
  assert(!amber.includes("data-filled"), "an agent's arrow is an outline");
  assertStringIncludes(blue, 'data-icon="mouse-pointer-2"');
  assertStringIncludes(blue, 'data-filled="true"');
  assertEquals(renderToStaticMarkup(<PeerCursorList places={new CursorPlaces()} />), "");
});

Deno.test("peer cursors: boundary: zooms and places that cannot be measured draw nowhere odd", () => {
  for (const value of NUMERIC_EDGES) {
    const transform = cursorTransform({ ...peer("a"), x: value, y: value }, value);
    assert(!/NaN|Infinity/.test(transform), transform);
  }
  assertEquals(cursorTransform(peer("a", 1, 2), 0), "translate(1px, 2px) scale(1)");
  // An element given before its cursor's place waits for it.
  const places = new CursorPlaces();
  const element = recordingElement();
  places.element("ayo", element);
  assertEquals(element.writes, 0);
  places.update([peer("ayo", 5, 5)], 1);
  assertEquals(element.styles.get("transform"), "translate(5px, 5px) scale(1)");
  assert(samePeople([], []));
  assert(!samePeople([peer("a")], [peer("b")]));
});

Deno.test("peer cursors: hostile: prototype words are ordinary sessions", async () => {
  await expectPrototypeUntouched(() => {
    const places = new CursorPlaces();
    const elements = PROTOTYPE_WORDS.map(() => recordingElement());
    places.update(PROTOTYPE_WORDS.map((word, index) => peer(word, index, 0)), 1);
    PROTOTYPE_WORDS.forEach((word, index) => places.element(word, elements[index] ?? null));
    assertEquals(
      elements.map((element) => element.styles.get("transform")),
      PROTOTYPE_WORDS.map((_, index) => `translate(${index}px, 0px) scale(1)`),
    );
  });
});

Deno.test("peer cursors: hostile: 50 cursors moving cost well under a frame", () => {
  const places = new CursorPlaces();
  const sessions = Array.from({ length: 50 }, (_, index) => `peer-${index}`);
  for (const session of sessions) places.element(session, recordingElement());
  const started = performance.now();
  for (let frame = 0; frame < 200; frame++) {
    places.update(sessions.map((session, index) => peer(session, frame + index, frame)), 1);
  }
  const perFrame = (performance.now() - started) / 200;
  assertFasterThan(perFrame, 0.5, `a frame of 50 cursors took ${perFrame} ms`);
});

Deno.test("peer cursors: a message changes who is drawn, shows as text under the name, and fades (#985)", () => {
  const places = new CursorPlaces();
  let told = 0;
  places.subscribe(() => told++);
  places.update([peer("ayo")], 1);
  places.update([{ ...peer("ayo"), chat: "On my way" }], 1);
  places.update([{ ...peer("ayo"), chat: "On my way" }], 1);
  places.update([{ ...peer("ayo"), chat: "Look here" }], 1);
  places.update([peer("ayo")], 1);
  assertEquals(told, 4, "a message coming, changing and going is a change; a repeat is not");
  assert(samePeople([peer("a")], [peer("a")]));
  assert(!samePeople([peer("a")], [{ ...peer("a"), chat: "hi" }]));
  const html = renderToStaticMarkup(
    <PeerCursor label="A" agent={false} color={0x2563eb} chat="<img src=x onerror=alert(1)>" />,
  );
  assertStringIncludes(html, "data-peer-chat");
  assertStringIncludes(html, "&lt;img src=x onerror=alert(1)&gt;");
  assert(!html.includes("<img"), "markup in a message is text");
  assert(
    !renderToStaticMarkup(<PeerCursor label="A" agent={false} color={0x2563eb} />).includes(
      "data-peer-chat",
    ),
  );
});

Deno.test("peer cursors: fading a bubble needs an element that can animate, and does nothing else (#985)", () => {
  fadeBubble(null);
  fadeBubble({});
  const durations: unknown[] = [];
  fadeBubble({ animate: (_frames, options) => durations.push(options.duration) });
  assertEquals(durations, [5_000]);
});
