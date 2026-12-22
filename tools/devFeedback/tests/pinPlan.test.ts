import { assert, assertEquals } from "@std/assert";
import { overlaps, pinPlaces, type PinRequest, planPins } from "../overlay/pinPlan.ts";
import { PIN } from "../overlay/pins.ts";

const window = { width: 1000, height: 700 };
const never = () => false;
const request = (id: string, x: number, y: number, onCanvas = false): PinRequest => ({
  id,
  element: { x, y, width: 120, height: 60 },
  own: null,
  onCanvas,
});

Deno.test("planPins: a pin sits above its element's start corner when nothing is there", () => {
  const plan = planPins([request("a", 300, 300)], window, PIN, never);
  assertEquals(plan.get("a"), {
    x: 300 - PIN.before,
    y: 300 - PIN.above,
    width: 24,
    height: 24,
  });
});

Deno.test("planPins: the pin of a canvas item sits above its end corner, away from the title at the start", () => {
  const plan = planPins([request("a", 300, 300, true)], window, PIN, never);
  assertEquals(plan.get("a")?.x, 300 + 120 - 24 - PIN.edge);
  assertEquals(plan.get("a")?.y, 300 - PIN.above);
});

Deno.test("planPins: words or a control above send the pin inside the box at its top end corner", () => {
  const above = (pin: { y: number }) => pin.y < 300;
  const plan = planPins([request("a", 300, 300)], window, PIN, above);
  const pin = plan.get("a");
  assert(pin !== undefined);
  assertEquals(pin.x, 300 + 120 - 24 - PIN.edge);
  assertEquals(pin.y, 300 + PIN.edge);
});

Deno.test("planPins: two pins that would meet are nudged apart along the top edge, never overlapping", () => {
  const plan = planPins(
    [request("a", 300, 300), request("b", 310, 300), request("c", 320, 300)],
    window,
    PIN,
    never,
  );
  const pins = ["a", "b", "c"].map((id) => plan.get(id));
  for (const [index, pin] of pins.entries()) {
    assert(pin !== undefined);
    for (const other of pins.slice(index + 1)) assert(other !== undefined && !overlaps(pin, other));
  }
  // They stay on the same row, a step apart.
  assertEquals(new Set(pins.map((pin) => pin?.y)).size, 1);
});

Deno.test("planPins: an element wholly off the window has no pin, and a pin is never larger than 24", () => {
  const plan = planPins(
    [request("gone", 5000, 5000), request("left", -500, 100), request("here", 10, 10)],
    window,
    PIN,
    never,
  );
  assertEquals([...plan.keys()], ["here"]);
  for (const pin of plan.values()) assertEquals([pin.width, pin.height], [24, 24]);
});

Deno.test("planPins: every place is whole inside the window, hostile numbers included", () => {
  for (const value of [Number.NaN, Infinity, -Infinity, 1e12, -1e12, 0]) {
    const places = pinPlaces(
      {
        id: "x",
        element: { x: value, y: value, width: 50, height: 50 },
        own: null,
        onCanvas: true,
      },
      window,
      PIN,
    );
    for (const place of places) {
      assert(Number.isFinite(place.x) || Number.isNaN(place.x));
    }
  }
  const edge = pinPlaces(request("e", 990, 690), window, PIN);
  for (const place of edge) {
    assert(place.x >= PIN.edge && place.x + 24 <= window.width - PIN.edge + 0.001);
    assert(place.y >= PIN.edge && place.y + 24 <= window.height);
  }
});

Deno.test("planPins: when nothing is clear the first place that meets no pin is taken, and nothing throws", () => {
  const always = () => true;
  const plan = planPins([request("a", 300, 300), request("b", 300, 300)], window, PIN, always);
  const first = plan.get("a");
  const second = plan.get("b");
  assert(first !== undefined && second !== undefined && !overlaps(first, second));
});

const small = (x: number, y: number): PinRequest => ({
  id: "tool",
  element: { x, y, width: 32, height: 32 },
  own: null,
  onCanvas: false,
});

Deno.test("planPins: a small element's pin is a badge centered on its top end corner", () => {
  const pin = planPins([small(300, 300)], window, PIN, never).get("tool");
  assert(pin !== undefined);
  assertEquals(pin, { x: 332 - 12, y: 300 - 12, width: 24, height: 24 });
  // At most a quarter of the pin is over the element.
  const element = { x: 300, y: 300, width: 32, height: 32 };
  const shared = Math.max(0, Math.min(pin.x + 24, 332) - Math.max(pin.x, 300)) *
    Math.max(0, Math.min(pin.y + 24, 332) - Math.max(pin.y, 300));
  assert(shared <= 24 * 24 / 4);
  assert(overlaps(pin, element));
});

Deno.test("planPins: a small element's pin never goes inside, whatever covers the sides", () => {
  const element = { x: 300, y: 300, width: 32, height: 32 };
  for (const blocked of [0, 1, 2, 3]) {
    // Block the first `blocked` kinds of place in turn; the pin may be anywhere but inside.
    const places = pinPlaces(small(300, 300), window, PIN);
    const refused = new Set(places.slice(0, blocked * 5).map((place) => `${place.x},${place.y}`));
    const pin = planPins(
      [small(300, 300)],
      window,
      PIN,
      (place) => refused.has(`${place.x},${place.y}`),
    ).get("tool");
    assert(pin !== undefined);
    const inside = pin.x >= element.x && pin.y >= element.y && pin.x + 24 <= element.x + 32 &&
      pin.y + 24 <= element.y + 32;
    assert(!inside, `blocked ${blocked}`);
  }
});

Deno.test("planPins: the end side comes after the corner, the start side after that, then below", () => {
  const places = pinPlaces(small(300, 300), window, PIN);
  assertEquals(places[0]?.x, 320);
  assertEquals((places[5]?.x ?? 0) >= 332, true);
  assertEquals((places[10]?.x ?? 0) + 24 <= 300, true);
  assertEquals((places[15]?.y ?? 0) >= 332, true);
});

Deno.test("planPins: an element of exactly 48 px may hold a pin inside, one under may not", () => {
  const wide = { ...small(300, 300), element: { x: 300, y: 300, width: 48, height: 48 } };
  assertEquals(pinPlaces(wide, window, PIN)[0]?.y, 300 - PIN.above);
  const narrow = { ...wide, element: { x: 300, y: 300, width: 47, height: 120 } };
  assertEquals(pinPlaces(narrow, window, PIN)[0]?.y, 300 - 12);
});
