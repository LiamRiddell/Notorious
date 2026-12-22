/**
 * @module
 * A board's pictures over the bridge (#1108): a picture's bytes are read from the core by
 * `image.read` with its blob name, and a reply that is not base64 is refused, never drawn.
 */
import { assert, assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { FormatError } from "@notorious/validation/errors";
import type { ImageAsset } from "@notorious/model/blocks";
import { Bridge, BridgeError } from "../src/bridge.ts";
import { bridgePictureLoader, bridgePictures } from "../src/bridgePictures.ts";
import { PictureDirectory } from "../src/boardPictures.ts";
import { fakeCore } from "./fakeCore.ts";

/**
 * A picture of the open vault, by a blob name made of `seed`.
 */
function picture(seed: string): ImageAsset {
  return { asset: `${seed.repeat(64 / seed.length)}.png`, width: 4, height: 4 };
}

/**
 * A bridge whose core answers each `image.read` with `data`, and the assets it was asked for.
 */
function bridgeAnswering(data: string): { bridge: Bridge; asked: string[]; stop: () => void } {
  const asked: string[] = [];
  const core = fakeCore({
    answer: (method, params) => {
      if (method !== "image.read") return Promise.resolve(null);
      asked.push(String(Reflect.get(Object(params), "asset")));
      return Promise.resolve({ data });
    },
  });
  const bridge = new Bridge(core.bindings);
  return { bridge, asked, stop: () => bridge.stop() };
}

Deno.test("bridge pictures: a picture's bytes are read by its blob name and decoded from base64", async () => {
  const { bridge, asked, stop } = bridgeAnswering("AQID");
  try {
    const bytes = await bridgePictureLoader(bridge)(picture("a1"));
    assertEquals([...bytes], [1, 2, 3]);
    assertEquals(asked, [picture("a1").asset]);
  } finally {
    stop();
  }
});

Deno.test("bridge pictures: hostile: a reply that is not base64 is refused, never read as bytes", async () => {
  for (const data of ["%%%%", "<script>", "AQI=AQI=", "AQI", ""]) {
    const { bridge, stop } = bridgeAnswering(data);
    try {
      // The bridge's reply schema refuses it first; the loader's own check is the last guard.
      const error = await assertRejects(() => bridgePictureLoader(bridge)(picture("b2")));
      assert(error instanceof BridgeError || error instanceof FormatError, data);
    } finally {
      stop();
    }
  }
});

Deno.test("bridge pictures: the board's directory is made over the bridge", () => {
  const { bridge, stop } = bridgeAnswering("AQID");
  try {
    assertInstanceOf(bridgePictures(bridge, () => {}), PictureDirectory);
  } finally {
    stop();
  }
});
