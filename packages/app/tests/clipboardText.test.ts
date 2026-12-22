import { assertEquals } from "@std/assert";
import { reported } from "./reportsHeard.ts";
import { type ClipboardWriter, copyText, pageClipboard } from "../src/clipboardText.ts";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";

/**
 * A clipboard that keeps what it is given.
 */
function keeping(): { readonly clipboard: ClipboardWriter; readonly written: string[] } {
  const written: string[] = [];
  return {
    written,
    clipboard: { writeText: (text) => Promise.resolve(void written.push(text)) },
  };
}

Deno.test("copyText: copied once a resolving clipboard took the text whole", async () => {
  const { clipboard, written } = keeping();
  assertEquals(await copyText(clipboard, "http://127.0.0.1:47321/mcp"), "copied");
  assertEquals(written, ["http://127.0.0.1:47321/mcp"]);
});

Deno.test("copyText: failed with no clipboard, a refusing one or one that throws", async () => {
  assertEquals(await copyText(undefined, "address"), "failed");
  const refused: ClipboardWriter = {
    writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")),
  };
  assertEquals(await copyText(refused, "address"), "failed");
  const throws: ClipboardWriter = {
    writeText: () => {
      throw new TypeError("no clipboard here");
    },
  };
  assertEquals(await copyText(throws, "address"), "failed");
  // A rejection with no reason at all, as a hostile page script could make: failed, and the
  // page's watchdog hears it, since it is no refusal the platform gives.
  const empty: ClipboardWriter = { writeText: () => Promise.reject(undefined) };
  const heard = await reported(async () => {
    assertEquals(await copyText(empty, "address"), "failed");
  });
  assertEquals(heard.length, 1);
});

Deno.test("copyText: says nothing until the clipboard answers", async () => {
  let answer = (): void => {};
  const slow: ClipboardWriter = {
    writeText: () => new Promise<void>((resolve) => (answer = resolve)),
  };
  let outcome = "idle";
  const done = copyText(slow, "address").then((result) => (outcome = result));
  await Promise.resolve();
  assertEquals(outcome, "idle", "no Copied while the write is pending");
  answer();
  await done;
  assertEquals(outcome, "copied");
});

Deno.test("copyText: hostile and edge text is handed over exactly as given", async () => {
  const { clipboard, written } = keeping();
  const texts = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    "<img src=x onerror=alert(1)>",
    "http://127.0.0.1:47321/mcp‮⁦evil",
    "x".repeat(1_000_000),
  ];
  for (const text of texts) assertEquals(await copyText(clipboard, text), "copied");
  assertEquals(written, texts);
});

Deno.test("pageClipboard: the page's clipboard, or undefined where Deno has none", () => {
  const clipboard: unknown = Reflect.get(navigator, "clipboard");
  assertEquals(pageClipboard(), clipboard === undefined ? undefined : clipboard);
});
