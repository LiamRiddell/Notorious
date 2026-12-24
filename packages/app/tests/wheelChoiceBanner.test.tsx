/**
 * @module
 * When the one-time scroll wheel banner is drawn (#3968): not once the wheel was asked about, and
 * not while the More tools panel is open, so the two never share a window (the banner sat over the
 * panel's search field in a small window). Ordinary, boundary and hostile device states.
 */
import { assert, assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { type DeviceStorage } from "../src/deviceStorage.ts";
import {
  markWheelAsked,
  WHEEL_ASKED_KEY,
  wheelBannerShows,
  WheelChoiceBanner,
} from "../src/wheelChoiceBanner.tsx";

/**
 * A device state in memory holding `kept`, or nothing.
 */
function device(kept?: string): DeviceStorage {
  const held = new Map<string, string>(kept === undefined ? [] : [[WHEEL_ASKED_KEY, kept]]);
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
  };
}

/**
 * The banner's markup on `storage`. The server's render reads the store's starting state, so the
 * panel is shut here; the open panel is checked by `wheelBannerShows` and by the stories.
 */
function drawn(storage: DeviceStorage): string {
  return renderToStaticMarkup(<WheelChoiceBanner storage={storage} />);
}

Deno.test("wheel banner: it shows for a device never asked, with the panel shut, and only then", () => {
  assertEquals(wheelBannerShows({ asked: false, panelOpen: false }), true);
  assertEquals(wheelBannerShows({ asked: false, panelOpen: true }), false);
  assertEquals(wheelBannerShows({ asked: true, panelOpen: false }), false);
  assertEquals(wheelBannerShows({ asked: true, panelOpen: true }), false);
});

Deno.test("wheel banner: a device never asked draws it, and one that answered does not", () => {
  const storage = device();
  assert(drawn(storage).includes("data-wheel-banner"), "asks on a new device");
  assertEquals(storage.getItem(WHEEL_ASKED_KEY), null, "drawing is no answer");
  markWheelAsked(storage);
  assertEquals(drawn(storage).includes("data-wheel-banner"), false);
});

Deno.test("wheel banner: a kept value that is no answer still asks, and hostile values never throw", () => {
  const hostile = [...PROTOTYPE_WORDS, "", " ", "{", "null", "[]", "true", '{"asked":"true"}'];
  for (const kept of hostile) {
    assert(drawn(device(kept)).includes("data-wheel-banner"), `asks again for ${kept}`);
  }
});
