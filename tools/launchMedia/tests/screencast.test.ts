import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { encodeBase64 } from "@std/encoding/base64";
import { startScreencast } from "../screencast.ts";
import type { MediaDevtools } from "../playwrightLoader.ts";

const CROP = { x: 10, y: 20, width: 300, height: 200 };

function fakeDevtools(fail: boolean): { devtools: MediaDevtools; sent: unknown[] } {
  const sent: unknown[] = [];
  let calls = 0;
  const devtools: MediaDevtools = {
    send(method, params) {
      sent.push({ method, params });
      calls++;
      // A real screenshot takes time, and the loop must give the timers a turn.
      return new Promise((resolve, reject) =>
        setTimeout(() => {
          if (fail && calls > 2) reject(new Deno.errors.Interrupted("page closed"));
          else resolve({ data: encodeBase64(new Uint8Array([1, 2, 3])) });
        }, 2)
      );
    },
    on() {},
  };
  return { devtools, sent };
}

Deno.test("startScreencast: asks for the crop at twice the density and saves each frame in order", async () => {
  const folder = await Deno.makeTempDir();
  try {
    const { devtools, sent } = fakeDevtools(false);
    const cast = await startScreencast(devtools, folder, CROP);
    await new Promise((resolve) => setTimeout(resolve, 60));
    const frames = await cast.stop();
    assert(frames.length >= 1);
    assertEquals(frames[0]?.file, join(folder, "frame-00000.jpg"));
    assertEquals((await Deno.readFile(frames[0]?.file ?? "")).length, 3);
    assertEquals(JSON.stringify(sent[0]).includes('"scale":2'), true);
    assertEquals(JSON.stringify(sent[0]).includes('"width":300'), true);
    for (let index = 1; index < frames.length; index++) {
      assert((frames[index]?.atMs ?? 0) >= (frames[index - 1]?.atMs ?? 0));
    }
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("startScreencast: a page that goes away is reported when the cast is stopped, not as an unhandled rejection", async () => {
  const folder = await Deno.makeTempDir();
  try {
    const { devtools } = fakeDevtools(true);
    const cast = await startScreencast(devtools, folder, CROP);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await assertRejects(() => cast.stop(), Deno.errors.Interrupted);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
