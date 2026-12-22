/**
 * @module
 * Tests for the page's character widths (#613, ../src/fontWidths.ts): with no page they are the
 * average's, and a change of fonts is heard by every listener, a listener that throws passed
 * over, one that stopped listening not called again, and the measures made afresh.
 */
import { reportsOf } from "#test-kit";
import { assert, assertEquals } from "@std/assert";
import { averageWidth } from "../src/textFit.ts";
import {
  fontsChanged,
  fontsVersion,
  fontWidths,
  loadFontsForText,
  onFontsChanged,
} from "../src/fontWidths.ts";

/**
 * Runs `body` with a page whose font set records each load asked of it and answers as `answer`.
 */
async function withFontSet(
  answer: (font: string, text: string) => Promise<unknown[]>,
  body: (asked: string[]) => Promise<void>,
): Promise<void> {
  const asked: string[] = [];
  const fonts = {
    load: (font: string, text: string) => {
      asked.push(`${font}|${text}`);
      return answer(font, text);
    },
    addEventListener: () => {},
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: { fonts }, configurable: true });
  try {
    await body(asked);
  } finally {
    if (original === undefined) Reflect.deleteProperty(globalThis, "document");
    else Object.defineProperty(globalThis, "document", original);
  }
}

Deno.test("font widths: an image waits for the faces that cover its text, regular and semibold, each family once", async () => {
  await withFontSet(() => Promise.resolve([]), async (asked) => {
    await loadFontsForText([
      { family: '"Caveat", cursive', text: "Привет" },
      { family: '"Caveat", cursive', text: " world" },
      { family: '"Inter", sans-serif', text: "" },
    ]);
    assertEquals(asked, [
      '16px "Caveat", cursive|Привет world',
      '600 16px "Caveat", cursive|Привет world',
    ]);
  });
});

Deno.test("font widths: a face that fails to load, or a huge text, never stops an image", async () => {
  const refused = () => Promise.reject(new DOMException("no such face", "NetworkError"));
  await withFontSet(refused, async (asked) => {
    await loadFontsForText([{ family: "Lora", text: "x".repeat(1_000_000) }]);
    assertEquals(asked.length, 2);
    assert((asked[0] ?? "").length < 2_100, "the text asked for is cut");
  });
  // With no page at all there is nothing to wait for.
  await loadFontsForText([{ family: "Lora", text: "abc" }]);
});

Deno.test("font widths: with no page every typeface measures as the average", () => {
  assertEquals(fontWidths('"Bricolage Grotesque", sans-serif'), averageWidth);
  assertEquals(fontWidths("__proto__"), averageWidth);
});

Deno.test("font widths: a change of fonts is heard by every listener, in turn", async () => {
  const heard: string[] = [];
  const before = fontsVersion();
  const stopBroken = onFontsChanged(() => {
    heard.push("broken");
    throw new Error("a broken card");
  });
  const stop = onFontsChanged(() => heard.push("card"));
  // The broken card's failure goes to the page's watchdog.
  const reports = await reportsOf(() => fontsChanged());
  assertEquals(reports.map((report) => report instanceof Error && report.message), [
    "a broken card",
  ]);
  assertEquals(heard, ["broken", "card"], "a listener that throws keeps no other from hearing");
  assertEquals(fontsVersion(), before + 1);
  stop();
  stopBroken();
  fontsChanged();
  assertEquals(heard.length, 2, "a listener that stopped is not called again");
  assert(fontsVersion() > before + 1);
});
