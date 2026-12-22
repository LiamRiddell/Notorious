/**
 * The picture a board shows while it opens (#160, ADR-0264): read and checked, put where the
 * camera shows it, moved with the camera, faded out over 150 ms and let go.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import type { PreviewLook } from "@notorious/protocol";
import { FADE_MS, type PreviewView } from "../src/boardPreview.ts";
import { OpenPreview, type OpenPreviewPorts } from "../src/openPreview.ts";
import { BridgeError } from "../src/bridge.ts";

const AREA = { x: 0, y: 0, w: 400, h: 200 };

/**
 * The core's preview.
 */
function stored(change: Record<string, unknown> = {}): unknown {
  return { look: "light", seq: 3, area: AREA, width: 64, height: 32, data: "AAAA", ...change };
}

/**
 * A preview over recorded ports; `answer` is what the core says to a read.
 */
function previewOn(
  answer: () => Promise<unknown>,
  address: OpenPreviewPorts["address"] = (data) => `blob:${data}`,
) {
  const shown: (PreviewView | null)[] = [];
  const revoked: string[] = [];
  const timers: { run: () => void; ms: number; live: boolean }[] = [];
  const ports: OpenPreviewPorts = {
    read: (_look: PreviewLook) => answer(),
    address,
    revoke: (url) => void revoked.push(url),
    show: (view) => void shown.push(view),
    later: (run, ms) => {
      const timer = { run, ms, live: true };
      timers.push(timer);
      return () => void (timer.live = false);
    },
  };
  return { preview: new OpenPreview(ports), shown, revoked, timers };
}

Deno.test("open preview: a kept preview is read, checked and shown where the camera puts it", async () => {
  const { preview, shown } = previewOn(() => Promise.resolve({ preview: stored() }));
  const read = await preview.read("light");
  assertEquals(read?.seq, 3);
  assert(read !== null);
  assert(preview.show(read, { x: -10, y: -20, zoom: 2 }));
  assertEquals(shown, [{
    url: "blob:AAAA",
    placement: { left: 20, top: 40, width: 800, height: 400 },
    fading: false,
  }]);
  assert(preview.showing);
});

Deno.test("open preview: an answer that is no preview, or for another look, shows nothing", async () => {
  const answers: unknown[] = [
    null,
    undefined,
    "preview",
    [],
    {},
    { preview: null },
    { preview: stored({ look: "dark" }) },
    { preview: stored({ width: 0 }) },
    { preview: stored({ data: "<script>" }) },
    { preview: { constructor: { prototype: { polluted: true } } } },
  ];
  for (const answer of answers) {
    const { preview } = previewOn(() => Promise.resolve(answer));
    assertEquals(await preview.read("light"), null);
  }
  const unreachable = previewOn(() => Promise.reject(new BridgeError("the core is gone")));
  assertEquals(await unreachable.preview.read("light"), null);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});

Deno.test("open preview: a camera that cannot place it, or a picture that is not base64, shows nothing", async () => {
  const { preview, shown } = previewOn(() => Promise.resolve({ preview: stored() }));
  const read = await preview.read("light");
  assert(read !== null);
  assertEquals(preview.show(read, { x: Number.NaN, y: 0, zoom: 1 }), false);
  assertEquals(preview.show(read, { x: 0, y: 0, zoom: 0 }), false);
  assertEquals(shown.filter((view) => view !== null), []);
  const noAddress = previewOn(() => Promise.resolve({ preview: stored() }), () => null);
  assertEquals(noAddress.preview.show(read, { x: 0, y: 0, zoom: 1 }), false);
});

Deno.test("open preview: the picture follows the camera while it shows, and not once it fades", async () => {
  const { preview, shown } = previewOn(() => Promise.resolve({ preview: stored() }));
  const read = await preview.read("light");
  assert(read !== null);
  preview.show(read, { x: 0, y: 0, zoom: 1 });
  preview.moved({ x: 100, y: 0, zoom: 1 });
  assertEquals(shown.at(-1)?.placement.left, -100);
  preview.hide({ x: 100, y: 0, zoom: 1 });
  const count = shown.length;
  preview.moved({ x: 300, y: 0, zoom: 1 });
  assertEquals(shown.length, count, "a fading picture is not moved");
  // A move with nothing shown, and a move to a camera that cannot place it, do nothing.
  const idle = previewOn(() => Promise.resolve(null));
  idle.preview.moved({ x: 0, y: 0, zoom: 1 });
  assertEquals(idle.shown, []);
  const before = shown.length;
  preview.moved({ x: Number.NaN, y: 0, zoom: 1 });
  assertEquals(shown.length, before);
});

Deno.test("open preview: hiding fades it over 150 ms and then lets its address go", async () => {
  const { preview, shown, revoked, timers } = previewOn(() =>
    Promise.resolve({ preview: stored() })
  );
  const read = await preview.read("light");
  assert(read !== null);
  preview.show(read, { x: 0, y: 0, zoom: 1 });
  preview.hide({ x: 0, y: 0, zoom: 1 });
  assertEquals(shown.at(-1)?.fading, true);
  assertEquals(revoked, [], "the picture is still there while it fades");
  assertEquals(timers.at(-1)?.ms, FADE_MS);
  // Hiding twice fades once.
  preview.hide({ x: 0, y: 0, zoom: 1 });
  assertEquals(timers.length, 1);
  timers.at(-1)?.run();
  assertEquals(shown.at(-1), null);
  assertEquals(revoked, ["blob:AAAA"]);
  assertEquals(preview.showing, false);
});

Deno.test("open preview: closing the board lets the picture go at once, once", async () => {
  const { preview, shown, revoked, timers } = previewOn(() =>
    Promise.resolve({ preview: stored() })
  );
  const read = await preview.read("light");
  assert(read !== null);
  preview.show(read, { x: 0, y: 0, zoom: 1 });
  preview.hide({ x: 0, y: 0, zoom: 1 });
  preview.dispose();
  preview.dispose();
  assertEquals(revoked, ["blob:AAAA"]);
  assertEquals(shown.at(-1), null);
  assertEquals(timers.at(-1)?.live, false, "the fade's timer is canceled");
  // Hiding what is not shown does nothing.
  preview.hide({ x: 0, y: 0, zoom: 1 });
  assertEquals(timers.length, 1);
});

Deno.test("open preview: a second picture replaces the first and lets its address go", async () => {
  const { preview, revoked } = previewOn(() => Promise.resolve({ preview: stored() }));
  const read = await preview.read("light");
  assert(read !== null);
  preview.show(read, { x: 0, y: 0, zoom: 1 });
  preview.show(read, { x: 0, y: 0, zoom: 2 });
  assertEquals(revoked, ["blob:AAAA"]);
});

Deno.test("hostile: a read that fails for a fault of the page is thrown on, not shown as none", async () => {
  const faulty = previewOn(() => Promise.reject(new TypeError("a fault of the page")));
  await assertRejects(() => faulty.preview.read("light"), TypeError, "a fault of the page");
});
