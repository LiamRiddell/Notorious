/**
 * @module
 * The export runner's content files reach the export worker as it writes them (#1676): text as
 * text, bytes saved under their safe name, and the mark of the internet on exactly the files nobody
 * added on this device.
 */
import { assertEquals } from "@std/assert";
import { INTERNET_ZONE } from "@notorious/model";
import { contentWorkerFiles } from "../src/exportThread.ts";

Deno.test("content worker files: text, bytes and the mark of the internet pass through", () => {
  const bytes = new Uint8Array([1, 2]);
  const files = contentWorkerFiles({
    files: [
      { path: "content/Budget.md", contents: "| row |", zone: null },
      { path: "files/page.html.txt", contents: bytes, zone: INTERNET_ZONE },
      { path: "files/photo.png", contents: bytes, zone: null },
    ],
    links: new Map(),
    missing: 0,
  }, "Vault");
  assertEquals(files, [
    { name: "Vault/content/Budget.md", text: "| row |" },
    { name: "Vault/files/page.html.txt", saved: bytes, zone: true },
    { name: "Vault/files/photo.png", saved: bytes },
  ]);
});
