/**
 * @module
 * The window dock's reservation (windowDock.ts): what a layer may hold, the clamp to the widest
 * panel, the release that a layer's unmount or a bad width makes, and that layers cannot take
 * each other's or leave the screen with no room. Hostile: widths that are not numbers, a layer
 * named like a prototype property, more layers than the limit, a layer that reserves and never
 * releases.
 */
import { assertEquals, assertFalse } from "@std/assert";
import {
  dockRoom,
  MAX_DOCK_LAYERS,
  MAX_DOCK_WIDTH,
  MIN_SCREEN_WIDTH,
  useWindowDockStore,
  windowDockPort,
  windowDockWidth,
} from "../src/windowDock.ts";

/**
 * The strip's width as the dock reads it now.
 */
function width(): number {
  return windowDockWidth(useWindowDockStore.getState().reservations);
}

/**
 * No layer holds anything, as a window starts.
 */
function reset(): void {
  useWindowDockStore.setState({ reservations: new Map(), room: MAX_DOCK_WIDTH });
}

Deno.test("window dock: with no layer there is no strip", () => {
  reset();
  assertEquals(width(), 0);
});

Deno.test("window dock: a layer reserves a width, changes it and gives it back", () => {
  reset();
  const port = windowDockPort("chat.window.0");
  assertEquals(port.reserve(400), 400);
  assertEquals(width(), 400);
  assertEquals(port.reserve(320), 320);
  assertEquals(width(), 320);
  port.release();
  assertEquals(width(), 0);
  // Releasing what is not held changes nothing.
  port.release();
  assertEquals(width(), 0);
});

Deno.test("window dock: a width above the widest panel is held at it", () => {
  reset();
  assertEquals(windowDockPort("a").reserve(10_000), MAX_DOCK_WIDTH);
  assertEquals(width(), MAX_DOCK_WIDTH);
  // Two layers together never hold more than one at the limit does, and the second is told so.
  assertEquals(windowDockPort("b").reserve(MAX_DOCK_WIDTH), 0);
  assertEquals(width(), MAX_DOCK_WIDTH);
  assertFalse(useWindowDockStore.getState().reservations.has("b"));
});

Deno.test("window dock: a width that is not a positive number releases the layer and is refused", () => {
  for (const bad of [Number.NaN, Infinity, -Infinity, -1, 0]) {
    reset();
    const port = windowDockPort("chat");
    assertEquals(port.reserve(400), 400);
    assertEquals(port.reserve(bad), 0, `${bad}`);
    assertEquals(width(), 0, `${bad} leaves no strip behind`);
  }
});

Deno.test("window dock: layers hold their own widths apart", () => {
  reset();
  const one = windowDockPort("one");
  const other = windowDockPort("other");
  one.reserve(100);
  other.reserve(150);
  assertEquals(width(), 250);
  one.release();
  assertEquals(width(), 150);
  other.release();
  assertEquals(width(), 0);
});

Deno.test("window dock: a layer named like a prototype property is only a name", () => {
  reset();
  for (const name of ["__proto__", "constructor", "hasOwnProperty", "toString"]) {
    assertEquals(windowDockPort(name).reserve(10), 10, name);
  }
  assertEquals(width(), 40);
  for (const name of ["__proto__", "constructor", "hasOwnProperty", "toString"]) {
    windowDockPort(name).release();
  }
  assertEquals(width(), 0);
});

Deno.test("window dock: layers past the limit are refused, and one that held keeps its place", () => {
  reset();
  for (let at = 0; at < MAX_DOCK_LAYERS; at++) {
    assertEquals(windowDockPort(`layer${at}`).reserve(1), 1);
  }
  assertEquals(windowDockPort("one more").reserve(1), 0);
  assertEquals(useWindowDockStore.getState().reservations.size, MAX_DOCK_LAYERS);
  assertEquals(windowDockPort("layer0").reserve(5), 5, "a layer that holds may change its width");
  windowDockPort("layer1").release();
  assertEquals(windowDockPort("one more").reserve(1), 1, "room again after a release");
});

Deno.test("window dock: the same width held again is not a change anything is told of", () => {
  reset();
  const port = windowDockPort("chat");
  let changes = 0;
  const stop = useWindowDockStore.subscribe(() => changes++);
  for (let at = 0; at < 1000; at++) port.reserve(400);
  stop();
  assertEquals(changes, 1);
});

Deno.test("window dock: two layers asking for the most are told what each holds, and never overlap", () => {
  reset();
  const first = windowDockPort("first");
  const second = windowDockPort("second");
  assertEquals(first.reserve(MAX_DOCK_WIDTH), MAX_DOCK_WIDTH);
  assertEquals(second.reserve(MAX_DOCK_WIDTH), 0);
  // The first gives some back; the second may now ask again and is granted only what is free.
  assertEquals(first.reserve(200), 200);
  assertEquals(second.reserve(MAX_DOCK_WIDTH), MAX_DOCK_WIDTH - 200);
  assertEquals(width(), MAX_DOCK_WIDTH);
  // The first cannot grow over the second's share.
  assertEquals(first.reserve(MAX_DOCK_WIDTH), 200);
  assertEquals(width(), MAX_DOCK_WIDTH);
});

Deno.test("window dock: a narrow window lays out no more than it has room for beside the panel and the least screen", () => {
  assertEquals(MIN_SCREEN_WIDTH, 480);
  assertEquals(dockRoom(1920, 0), MAX_DOCK_WIDTH);
  // 800 wide with the navigation panel docked (264 and its 8 px inset) leaves 48: no usable column.
  assertEquals(dockRoom(800, 272), 800 - 272 - MIN_SCREEN_WIDTH);
  assertEquals(dockRoom(800, 272), 48);
  assertEquals(dockRoom(MIN_SCREEN_WIDTH + 272, 272), 0);
  assertEquals(dockRoom(700, 272), 0);
  assertEquals(dockRoom(300, 272), 0);
  assertEquals(dockRoom(-50, 0), 0);
  assertEquals(dockRoom(Number.NaN, 0), 0);
  assertEquals(dockRoom(1000, Number.NaN), 0);
  assertEquals(dockRoom(1100, -999), Math.min(MAX_DOCK_WIDTH, 1100 - MIN_SCREEN_WIDTH));
});

Deno.test("window dock: at 1280 with the navigation panel docked the docked column's default width is possible", () => {
  reset();
  const inspector = 400;
  const room = dockRoom(1280, 272);
  assertEquals(room, 528);
  useWindowDockStore.getState().setRoom(room);
  assertEquals(windowDockPort("chat").reserve(inspector), inspector);
  // The chat's 536 px floating panel is not a strip; asked for as one, it is held to the room.
  assertEquals(windowDockPort("wide").reserve(536), room - inspector);
  // With the panel closed at 1280 there is room for the widest panel the app draws.
  assertEquals(dockRoom(1280, 0), MAX_DOCK_WIDTH);
});

Deno.test("window dock: the width a layer is told is the width the window can lay out", () => {
  reset();
  const port = windowDockPort("chat");
  const { setRoom } = useWindowDockStore.getState();
  // A window 700 wide with the navigation panel docked has no room: nothing is held.
  setRoom(dockRoom(700, 272));
  assertEquals(port.reserve(400), 0);
  assertEquals(width(), 0);
  // At 800 it has 48 and the layer is told 48, not what it asked for.
  setRoom(dockRoom(800, 272));
  assertEquals(port.reserve(400), 48);
  // The window widens to 1280 with the panel docked: the layer asks again and is told the room.
  setRoom(dockRoom(1280, 272));
  assertEquals(port.reserve(400), 400);
  assertEquals(width(), 400);
  // A bad room is none, and a room above the widest panel is the widest panel.
  setRoom(Number.NaN);
  assertEquals(useWindowDockStore.getState().room, 0);
  setRoom(99_999);
  assertEquals(useWindowDockStore.getState().room, MAX_DOCK_WIDTH);
});

Deno.test("window dock: a room that shrinks under a held strip cuts the grant to fit", () => {
  reset();
  windowDockPort("chat").reserve(400);
  windowDockPort("other").reserve(80);
  useWindowDockStore.getState().setRoom(300);
  assertEquals(width(), 300);
  assertEquals(useWindowDockStore.getState().reservations.get("other"), undefined);
  useWindowDockStore.getState().setRoom(0);
  assertEquals(width(), 0);
  // A room that grows again hands nothing back by itself: the layer asks again.
  useWindowDockStore.getState().setRoom(MAX_DOCK_WIDTH);
  assertEquals(width(), 0);
});

Deno.test("window dock: a room that is not a number leaves no grant, and fitting what fits keeps the same map", () => {
  reset();
  windowDockPort("chat").reserve(200);
  const held = useWindowDockStore.getState().reservations;
  useWindowDockStore.getState().setRoom(MAX_DOCK_WIDTH);
  assertEquals(useWindowDockStore.getState().reservations, held);
  useWindowDockStore.getState().setRoom(Number.NaN);
  assertEquals(width(), 0);
});

Deno.test("window dock: the width laid out is what the title bar leaves, and a bad number leaves none", () => {
  reset();
  useWindowDockStore.setState({ laidOut: 0 });
  assertEquals(useWindowDockStore.getState().laidOut, 0);
  useWindowDockStore.getState().setLaidOut(400);
  assertEquals(useWindowDockStore.getState().laidOut, 400);
  // Hostile widths: not a number, infinite and negative each leave no strip, never a negative bar.
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -20]) {
    useWindowDockStore.getState().setLaidOut(400);
    useWindowDockStore.getState().setLaidOut(bad);
    assertEquals(useWindowDockStore.getState().laidOut, 0, String(bad));
  }
  useWindowDockStore.setState({ laidOut: 0 });
});
