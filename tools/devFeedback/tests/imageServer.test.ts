import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { TOKEN_HEADER } from "../access.ts";
import { FEEDBACK_IMAGE_LIMITS } from "../images.ts";
import { startFeedbackServer } from "../server.ts";
import { capture } from "./fixtures.ts";
import { jpegBytes, pngBytes, textBytes } from "./imageFixtures.ts";

import { removeWithRetry } from "#test-kit";
const ORIGIN = "http://127.0.0.1:47400";

type Call = (
  path: string,
  options?: RequestInit,
  headers?: Record<string, string>,
) => Promise<Response>;

async function withServer(run: (call: Call, root: string) => Promise<void>): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-feedback-images-" });
  const root = join(base, ".feedback");
  const server = await startFeedbackServer({ root });
  const call: Call = (path, options = {}, headers = {}) =>
    fetch(`${server.url}${path}`, {
      ...options,
      headers: { origin: ORIGIN, [TOKEN_HEADER]: server.token, ...headers },
    });
  try {
    await run(call, root);
  } finally {
    await server.close();
    await removeWithRetry(base);
  }
}

async function newItem(call: Call): Promise<string> {
  const posted = await call("/items", { method: "POST", body: JSON.stringify(capture("hello")) });
  return (await posted.json()).id;
}

function upload(
  call: Call,
  id: string,
  bytes: Uint8Array,
  query = "role=picked&alt=Save",
  type = "image/png",
) {
  return call(`/items/${id}/images?${query}`, { method: "POST", body: bytes.slice().buffer }, {
    "content-type": type,
  });
}

Deno.test("imageServer: a picture is stored, shown on the item and served back safely", async () => {
  await withServer(async (call) => {
    const id = await newItem(call);
    const sent = await upload(call, id, pngBytes(60, 40, 300));
    assertEquals(sent.status, 201);
    const image = (await sent.json()).id;
    const listed = await (await call("/items")).json();
    assertEquals(listed.items[0].images[0].alt, "Save");
    assertEquals(listed.items[0].images[0].width, 60);
    const got = await call(`/items/${id}/images/${image}`);
    assertEquals(got.status, 200);
    assertEquals(got.headers.get("content-type"), "image/png");
    assertEquals(got.headers.get("x-content-type-options"), "nosniff");
    assert(got.headers.get("content-security-policy")?.includes("default-src 'none'"));
    assertEquals((await got.arrayBuffer()).byteLength, 300);
  });
});

Deno.test("imageServer: a request without the token, or from another origin, gets no picture and stores none", async () => {
  await withServer(async (call, root) => {
    const id = await newItem(call);
    const bytes = pngBytes();
    const noToken = await call(`/items/${id}/images`, {
      method: "POST",
      body: bytes.slice().buffer,
    }, {
      [TOKEN_HEADER]: "wrong",
    });
    assertEquals(noToken.status, 403);
    await noToken.body?.cancel();
    const stranger = await call(`/items/${id}/images`, {
      method: "POST",
      body: bytes.slice().buffer,
    }, {
      origin: "https://example.com",
    });
    assertEquals(stranger.status, 403);
    await stranger.body?.cancel();
    assertEquals([...Deno.readDirSync(root)].some((entry) => entry.name === "images"), false);
  });
});

Deno.test("imageServer: a non-image named as an image, an SVG and a wrong role are refused", async () => {
  await withServer(async (call) => {
    const id = await newItem(call);
    for (
      const refused of [
        upload(call, id, textBytes(), "role=picked", "image/png"),
        upload(call, id, textBytes(), "role=picked", "image/svg+xml"),
        upload(call, id, new Uint8Array(0)),
        upload(call, id, pngBytes(), "role=admin"),
      ]
    ) {
      const answer = await refused;
      assertEquals(answer.status, 400);
      await answer.body?.cancel();
    }
    // The type a sender claims does not matter: the bytes are a JPEG, so it is stored as one.
    const claimed = await upload(call, id, jpegBytes(), "role=attached", "text/html");
    assertEquals(claimed.status, 201);
    const image = (await claimed.json()).id;
    const got = await call(`/items/${id}/images/${image}`);
    assertEquals(got.headers.get("content-type"), "image/jpeg");
    await got.body?.cancel();
  });
});

Deno.test("imageServer: an oversized picture is refused before it is stored", async () => {
  await withServer(async (call, root) => {
    const id = await newItem(call);
    const huge = pngBytes(40, 30, FEEDBACK_IMAGE_LIMITS.bytes + 10);
    const answer = await upload(call, id, huge);
    assertEquals(answer.status, 413);
    await answer.body?.cancel();
    assertEquals([...Deno.readDirSync(root)].some((entry) => entry.name === "images"), false);
  });
});

Deno.test("imageServer: a missing item, a missing picture and a path that escapes are refused", async () => {
  await withServer(async (call) => {
    const id = await newItem(call);
    const cases: [string, number][] = [
      ["/items/fb-zzzzzzzz-000000/images/img-aaaaaaaa-000000", 404],
      [`/items/${id}/images/img-aaaaaaaa-000000`, 404],
      [`/items/${id}/images/..%2F..%2Fitems`, 400],
      // The address is made plain before it arrives, so dots leave the route and nothing matches.
      [`/items/${id}/images/%2e%2e`, 404],
      ["/items/..%2F..%2Fx/images/img-aaaaaaaa-000000", 400],
      [`/items/${id}/images/%E0%A4%A`, 400],
      [`/items/${id}/images/constructor`, 400],
    ];
    for (const [path, status] of cases) {
      const answer = await call(path);
      assertEquals(answer.status, status, path);
      await answer.body?.cancel();
    }
    const missing = await upload(call, "fb-zzzzzzzz-000000", pngBytes());
    assertEquals(missing.status, 404);
    await missing.body?.cancel();
  });
});

Deno.test("imageServer: a thread with 50 pictures is listed whole and the 51st is refused", async () => {
  await withServer(async (call) => {
    const id = await newItem(call);
    for (let count = 0; count < FEEDBACK_IMAGE_LIMITS.perItem; count += 1) {
      const answer = await upload(call, id, pngBytes(10 + count, 10), "role=attached&alt=n");
      assertEquals(answer.status, 201);
      await answer.body?.cancel();
    }
    const listed = await (await call("/items")).json();
    assertEquals(listed.items[0].images.length, 50);
    const extra = await upload(call, id, pngBytes());
    assertEquals(extra.status, 413);
    await extra.body?.cancel();
  });
});
