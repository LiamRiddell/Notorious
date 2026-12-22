import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { MIN_PLAYER_WIDTH, playerPlace } from "../src/embedFrame.ts";

const VIEWPORT = { width: 1_000, height: 800 };
const CARD = { x: 100, y: 100, w: 320 };

Deno.test("embed frame: a card in view plays at its top left, as wide as the card, 16:9", () => {
  const result = playerPlace(CARD, { x: 0, y: 0, zoom: 1 }, VIEWPORT);
  assertEquals("place" in result && result.place, { x: 100, y: 100, w: 320, h: 180 });
  const zoomed = playerPlace(CARD, { x: 50, y: 50, zoom: 2 }, VIEWPORT);
  assertEquals("place" in zoomed && zoomed.place, { x: 100, y: 100, w: 640, h: 360 });
});

Deno.test("embed frame: under 200 pixels wide on screen puts the player away", () => {
  const edge = MIN_PLAYER_WIDTH / CARD.w;
  assertEquals("place" in playerPlace(CARD, { x: 0, y: 0, zoom: edge }, VIEWPORT), true);
  assertEquals(playerPlace(CARD, { x: 0, y: 0, zoom: edge - 0.001 }, VIEWPORT), {
    putAway: "too-small",
  });
});

Deno.test("embed frame: a frame wholly off screen is put away, one partly on is kept", () => {
  const away = (x: number, y: number) => playerPlace(CARD, { x, y, zoom: 1 }, VIEWPORT);
  assertEquals(away(1_000, 0), { putAway: "off-screen" });
  assertEquals(away(0, 800), { putAway: "off-screen" });
  assertEquals(away(420, 0), { putAway: "off-screen" });
  assertEquals(away(0, 280), { putAway: "off-screen" });
  assertEquals("place" in away(419, 0), true);
  assertEquals("place" in away(0, 279), true);
  assertEquals("place" in away(-899, -699), true);
  assertEquals(away(-900, 0), { putAway: "off-screen" });
  assertEquals(away(0, -700), { putAway: "off-screen" });
});

Deno.test("embed frame: no card, no camera or numbers that are not numbers read as gone", () => {
  assertEquals(playerPlace(undefined, { x: 0, y: 0, zoom: 1 }, VIEWPORT), { putAway: "gone" });
  assertEquals(playerPlace(CARD, null, VIEWPORT), { putAway: "gone" });
  for (const edge of NUMERIC_EDGES.filter((each) => !Number.isFinite(each) || each <= 0)) {
    assertEquals(playerPlace({ ...CARD, w: edge }, { x: 0, y: 0, zoom: 1 }, VIEWPORT), {
      putAway: "gone",
    });
    assertEquals(playerPlace(CARD, { x: 0, y: 0, zoom: edge }, VIEWPORT), { putAway: "gone" });
  }
  assertEquals(playerPlace({ ...CARD, x: Number.NaN }, { x: 0, y: 0, zoom: 1 }, VIEWPORT), {
    putAway: "gone",
  });
  assertEquals(playerPlace(CARD, { x: Number.POSITIVE_INFINITY, y: 0, zoom: 1 }, VIEWPORT), {
    putAway: "gone",
  });
});

Deno.test("embed frame: a viewport that is not measured yet keeps nothing on screen", () => {
  const result = playerPlace(CARD, { x: 0, y: 0, zoom: 1 }, { width: 0, height: 0 });
  assertEquals(result, { putAway: "off-screen" });
});
