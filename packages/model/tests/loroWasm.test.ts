/**
 * How Loro starts (ADR-0493, #1667): the Deno processes load its web build from WebAssembly bytes
 * a raw import gives (`loroWasm.ts`), the page and Storybook its inline build (`loroInline.ts`),
 * and both make the same documents. A worker with no permission at all loads the first, so it
 * needs none of the file access ADR-0014 refused it, and the WebAssembly high water, imported
 * first, sees its memory.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import * as raw from "../src/loroWasm.ts";
import * as inline from "../src/loroInline.ts";

/**
 * One document built the same way by each build (their types are declared apart, so the two
 * builders are written out), as the bytes it saves.
 */
function savedByRaw(): Uint8Array {
  const document = new raw.LoroDoc();
  document.setPeerId(7);
  document.getMap("board").set("title", "Roadmap");
  document.getList("blocks").insert(0, "one");
  document.commit();
  return document.export({ mode: "snapshot" });
}

function savedByInline(): Uint8Array {
  const document = new inline.LoroDoc();
  document.setPeerId(7);
  document.getMap("board").set("title", "Roadmap");
  document.getList("blocks").insert(0, "one");
  document.commit();
  return document.export({ mode: "snapshot" });
}

Deno.test("loroWasm: a document is made, saved, and read back from the raw bytes' build", () => {
  const saved = savedByRaw();
  assertNotEquals(saved.length, 0);
  const again = new raw.LoroDoc();
  again.import(saved);
  assertEquals(again.toJSON(), { board: { title: "Roadmap" }, blocks: ["one"] });
});

Deno.test("loroWasm: the raw bytes' build and the inline build read each other's saved documents", () => {
  const fromRaw = savedByRaw();
  const fromInline = savedByInline();
  const reader = new inline.LoroDoc();
  reader.import(fromRaw);
  const other = new raw.LoroDoc();
  other.import(fromInline);
  assertEquals(reader.toJSON(), other.toJSON());
});

Deno.test("loroWasm: hostile bytes are refused as a document, never loaded as one", () => {
  for (
    const bytes of [new Uint8Array(0), new Uint8Array([1, 2, 3]), new Uint8Array(64).fill(255)]
  ) {
    let refused = false;
    try {
      new raw.LoroDoc().import(bytes);
    } catch (error) {
      refused = error !== undefined;
    }
    assert(refused, `${bytes.length} bytes were taken for a document`);
  }
});

Deno.test("loroWasm: a worker with no permission loads Loro, and the high water sees its memory", async () => {
  const worker = new Worker(new URL("./fixtures/loroWorker.ts", import.meta.url), {
    type: "module",
    deno: { permissions: "none" },
  });
  try {
    const answer = await new Promise<unknown>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<unknown>) => resolve(event.data);
      worker.onerror = (event) => reject(new Error(event.message));
    });
    assert(typeof answer === "object" && answer !== null);
    assertEquals(Reflect.get(answer, "json"), { m: { a: 1 } });
    const highWater = Reflect.get(answer, "highWater");
    assert(typeof highWater === "number" && highWater > 0, `high water ${highWater}`);
  } finally {
    worker.terminate();
  }
});
