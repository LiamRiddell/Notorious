/**
 * @module
 * The ghost of a block dragged from the rail (#1739): its box over the board (the kind's size at the
 * board's zoom, the pointer at its middle, never more than 60 percent of the window), the chip over
 * chrome, the zoom read from the board's own mapping, and the motions on their tokens (appearing and
 * fading over duration-fast, flying back over duration-base on ease-out-soft). Hostile: sizes and
 * zooms that are no numbers, a window of no size, a board that cannot say its scale.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { DURATION, EASING, OPACITY } from "@notorious/ui/motion";
import {
  GHOST_APPEAR,
  GHOST_CHIP,
  GHOST_DROP,
  GHOST_MOST_SHARE,
  GHOST_OPACITY,
  ghostBox,
  ghostFlight,
  zoomUnder,
} from "../src/railGhost.ts";

const WINDOW = { w: 1000, h: 800 };
const BOARD = { board: true, window: WINDOW };

Deno.test("rail ghost: over the board it is the kind's size at the zoom with the pointer at its middle", () => {
  const box = ghostBox({ x: 500, y: 400 }, { w: 200, h: 100 }, 1.5, BOARD);
  assertEquals(box, { left: 350, top: 325, width: 300, height: 150, chip: false });
  const small = ghostBox({ x: 10, y: 20 }, { w: 220, h: 200 }, 0.25, BOARD);
  assertEquals([small.width, small.height], [55, 50]);
});

Deno.test("rail ghost: over chrome it is the header's chip, centered", () => {
  assertEquals(
    ghostBox({ x: 100, y: 200 }, { w: 200, h: 100 }, 1, { board: false, window: WINDOW }),
    {
      left: 100 - GHOST_CHIP / 2,
      top: 200 - GHOST_CHIP / 2,
      width: GHOST_CHIP,
      height: GHOST_CHIP,
      chip: true,
    },
  );
  assertEquals(GHOST_CHIP, 32);
});

Deno.test("rail ghost: a big frame at a high zoom is cut to 60 percent of the window", () => {
  const box = ghostBox({ x: 500, y: 400 }, { w: 720, h: 460 }, 4, BOARD);
  assertEquals([box.width, box.height], [1000 * GHOST_MOST_SHARE, 800 * GHOST_MOST_SHARE]);
  assertAlmostEquals(box.left + box.width / 2, 500);
  // A window of no size leaves the chip's size as the least.
  const none = ghostBox({ x: 0, y: 0 }, { w: 720, h: 460 }, 4, {
    board: true,
    window: { w: 0, h: 0 },
  });
  assertEquals([none.width, none.height], [GHOST_CHIP, GHOST_CHIP]);
});

Deno.test("rail ghost: a size or zoom that is no positive number gives the chip, never an empty box", () => {
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value) && value > 0) continue;
    for (
      const box of [
        ghostBox({ x: 1, y: 1 }, { w: value, h: 100 }, 1, BOARD),
        ghostBox({ x: 1, y: 1 }, { w: 100, h: value }, 1, BOARD),
        ghostBox({ x: 1, y: 1 }, { w: 100, h: 100 }, value, BOARD),
      ]
    ) {
      assertEquals([box.width, box.height, box.chip], [GHOST_CHIP, GHOST_CHIP, true], `${value}`);
    }
  }
});

Deno.test("rail ghost: the zoom is the board's own mapping, one when it cannot say", () => {
  const at = { x: 10, y: 10 };
  assertEquals(zoomUnder((client) => ({ x: client.x / 2, y: client.y / 2 }), at), 2);
  assertEquals(zoomUnder((client) => ({ x: client.x * 4, y: client.y }), at), 0.25);
  assertEquals(zoomUnder(undefined, at), 1);
  assertEquals(zoomUnder(() => undefined, at), 1);
  assertEquals(zoomUnder(() => ({ x: 5, y: 5 }), at), 1, "a mapping that does not move");
  assertEquals(zoomUnder((client) => ({ x: -client.x, y: client.y }), at), 1, "a mirrored one");
  assertEquals(zoomUnder(() => ({ x: Number.NaN, y: 0 }), at), 1);
});

Deno.test("rail ghost: it appears and fades over duration-fast and flies back over duration-base", () => {
  assertEquals(GHOST_OPACITY, OPACITY["opacity-dimmed"]);
  assertEquals(GHOST_APPEAR.options.duration, DURATION["duration-fast"]);
  assertEquals(GHOST_DROP.options.duration, DURATION["duration-fast"]);
  assertEquals(GHOST_APPEAR.keyframes[0], { opacity: 0 });
  assertEquals(GHOST_DROP.keyframes.at(-1), { opacity: 0 });
  const flight = ghostFlight({ x: -120, y: 40 });
  assertEquals(flight.options.duration, DURATION["duration-base"]);
  assertEquals(flight.options.easing, EASING["ease-out-soft"]);
  assertEquals(flight.keyframes.at(-1), { opacity: 0, translate: "-120px 40px" });
  assertEquals(flight.keyframes[0]?.["translate"], "0 0");
});

Deno.test("rail ghost: a flight to a point that is no point stays where it is", () => {
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value)) continue;
    assertEquals(ghostFlight({ x: value, y: 5 }).keyframes.at(-1)?.["translate"], "0px 0px");
    assertEquals(ghostFlight({ x: 5, y: value }).keyframes.at(-1)?.["translate"], "0px 0px");
  }
  assert(ghostFlight({ x: 0, y: 0 }).keyframes.length === 2);
});

Deno.test("rail ghost: a template's ghost hangs from the pointer, its top start there (#3431)", () => {
  const box = ghostBox({ x: 500, y: 400 }, { w: 200, h: 100 }, 1.5, BOARD, "start");
  assertEquals(box, { left: 500, top: 400, width: 300, height: 150, chip: false });
  // Still cut to the window's share, and still the chip over chrome.
  const big = ghostBox({ x: 0, y: 0 }, { w: 9000, h: 9000 }, 1, BOARD, "start");
  assertEquals([big.width, big.height], [WINDOW.w * GHOST_MOST_SHARE, WINDOW.h * GHOST_MOST_SHARE]);
  const chip = ghostBox(
    { x: 100, y: 200 },
    { w: 200, h: 100 },
    1,
    { board: false, window: WINDOW },
    "start",
  );
  assertEquals([chip.chip, chip.left], [true, 100 - GHOST_CHIP / 2]);
});
