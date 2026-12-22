import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  applyScreenSize,
  SCREEN_SIZES,
  screenSizeOf,
  type StyledElement,
} from "../configuration/screenSize.ts";

/**
 * A stand-in element that keeps the properties written to it.
 */
function fake(): StyledElement & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    style: {
      setProperty: (name, value) => void values.set(name, value),
      removeProperty: (name) => {
        const was = values.get(name) ?? "";
        values.delete(name);
        return was;
      },
    },
  };
}

Deno.test("screen size: a story names a size, and nothing else names one", () => {
  assertEquals(screenSizeOf({ screenSize: "small" }), SCREEN_SIZES.small);
  assertEquals(screenSizeOf({ screenSize: "zoomed" }), SCREEN_SIZES.zoomed);
  for (
    const parameters of [{}, null, undefined, 3, "small", { screenSize: "Small" }, {
      screenSize: 800,
    }]
  ) {
    assertEquals(screenSizeOf(parameters), null);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(screenSizeOf({ [word]: "small" }), null);
    assertEquals(screenSizeOf({ screenSize: word }), null);
  }
});

Deno.test("screen size: the sizes are 800 by 600 and 200 percent of a 1200 by 900 window", () => {
  assertEquals(SCREEN_SIZES.small, { width: 800, height: 600, zoom: 1 });
  assertEquals(SCREEN_SIZES.zoomed, { width: 1200, height: 900, zoom: 2 });
});

Deno.test("screen size: the body gets the room the zoom leaves and the page itself is not zoomed", () => {
  const body = fake();
  applyScreenSize(body, SCREEN_SIZES.zoomed);
  assertEquals(body.values.get("width"), "600px");
  assertEquals(body.values.get("height"), "450px");
  assertEquals(body.values.get("overflow"), "hidden");
  assertEquals(body.values.get("transform"), "translateZ(0)");
});

Deno.test("screen size: a story with no size puts the page back, and a repeat changes nothing", () => {
  const body = fake();
  applyScreenSize(body, SCREEN_SIZES.small);
  applyScreenSize(body, SCREEN_SIZES.small);
  assertEquals(body.values.get("width"), "800px");
  applyScreenSize(body, null);
  assertEquals([...body.values], []);
  applyScreenSize(body, null);
  assertEquals([...body.values], []);
});
