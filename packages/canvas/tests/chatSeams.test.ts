/**
 * @module
 * The seams the scene gives the agent chat (chatSeams.ts) and the ring of a link's target
 * (linkFlash.ts): the count of renderer resizes, a highlight that asks for frames while it fades
 * and stops when it is gone (the hold is in haloHold.test.ts), a flash that fades and ends
 * itself, and hostile ids.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { Rect } from "../src/camera.ts";
import { sceneMotion } from "../src/canvasMotion.ts";
import { ChatSeams } from "../src/chatSeams.ts";
import { FLASH_MS, LinkFlash } from "../src/linkFlash.ts";

/**
 * Seams over a board of two blocks, counting the frames asked for.
 */
function seams() {
  const boxes = new Map<string, Rect>([
    ["a", { x: 0, y: 0, w: 10, h: 10 }],
    ["b", { x: 20, y: 0, w: 10, h: 10 }],
  ]);
  const state = { redraws: 0 };
  const chat = new ChatSeams({
    rect: (id) => boxes.get(id),
    motion: () => sceneMotion(),
    redraw: () => void (state.redraws += 1),
    now: () => performance.now(),
    after: (delayMs, run) => {
      const handle = setTimeout(run, delayMs);
      return () => clearTimeout(handle);
    },
    gliding: () => false,
  });
  return { chat, state, boxes };
}

Deno.test("chat seams: renderer resizes are counted one at a time", () => {
  const { chat } = seams();
  assertEquals(chat.renderResizes, 0);
  chat.resized();
  chat.resized();
  assertEquals(chat.renderResizes, 2);
});

Deno.test("chat seams: a highlight asks for a frame, shows a halo in it and asks for the next", () => {
  const { chat, state } = seams();
  assertEquals(chat.frame(), {});
  assert(chat.highlight(["a", "b"], "assistant"));
  assertEquals(state.redraws, 1);
  const shown = chat.frame().halo;
  assertEquals(shown?.rects.length, 2);
  assertEquals(state.redraws, 2, "a frame is asked for while the halo fades in");
  chat.dispose();
});

Deno.test("chat seams: a refused highlight asks for nothing and leaves the one on", () => {
  const { chat, state } = seams();
  chat.highlight(["a"], "assistant");
  const asked = state.redraws;
  assertFalse(chat.highlight(7, "assistant"));
  assertFalse(chat.highlight(["a"], "__proto__"));
  assertEquals(state.redraws, asked);
  assertEquals(chat.frame().halo?.rects.length, 1);
  chat.dispose();
});

Deno.test("chat seams: an empty list takes the halo away and ids that are gone draw none", () => {
  const { chat } = seams();
  chat.highlight(["a"], "assistant");
  chat.highlight([], "assistant");
  assertEquals(chat.frame(), {});
  chat.highlight(["gone", "__proto__"], "assistant");
  assertEquals(chat.frame(), {});
});

Deno.test("link flash: rings fade over their time, ask for frames while on and end themselves", () => {
  let now = 1000;
  let redraws = 0;
  const flash = new LinkFlash({
    rect: (id) => id === "a" ? { x: 0, y: 0, w: 4, h: 4 } : undefined,
    reduced: () => false,
    redraw: () => void (redraws += 1),
    now: () => now,
  });
  assertEquals(flash.frame(), []);
  flash.start(["a", "gone"]);
  assertEquals(redraws, 1);
  assertEquals(flash.frame().map((ring) => ring.strength), [1]);
  now += FLASH_MS / 2;
  assertEquals(flash.frame().map((ring) => ring.strength), [0.5]);
  now += FLASH_MS;
  assertEquals(flash.frame(), []);
  assertEquals(flash.frame(), [], "ended once, never again");
});

Deno.test("link flash: reduced motion keeps the ring whole until it goes, and no ids ring nothing", () => {
  let now = 0;
  const flash = new LinkFlash({
    rect: () => ({ x: 0, y: 0, w: 1, h: 1 }),
    reduced: () => true,
    redraw: () => {},
    now: () => now,
  });
  flash.start(["a"]);
  now = FLASH_MS - 1;
  assertEquals(flash.frame()[0]?.strength, 1);
  flash.start([]);
  assertEquals(flash.frame(), []);
});
