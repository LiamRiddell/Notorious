/**
 * @module
 * The page's fonts are watched as soon as anything is measured (#1838): a font box or an ink
 * ascent taken in a face that has not loaded yet is taken again when it does, even on a board with
 * no text that is fitted (a board of notes and text blocks only). This file is its own module
 * instance, so the watch starts fresh.
 */
import { assert, assertEquals } from "@std/assert";
import { fontsVersion, measuringContext } from "../src/fontWidths.ts";
import { pixiFontBox } from "../src/lineBox.ts";

Deno.test("font watching: measuring with no page starts no watch and never throws", () => {
  measuringContext();
  pixiFontBox('"Noto Sans", sans-serif', 15);
});

Deno.test("font watching: a font box measured first still hears the fonts load, once", () => {
  const heard: (() => void)[] = [];
  const fonts = {
    addEventListener: (name: string, listener: () => void) => {
      if (name === "loadingdone") heard.push(listener);
    },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: { fonts }, configurable: true });
  try {
    pixiFontBox('"Noto Sans", sans-serif', 15);
    pixiFontBox('"Noto Sans", sans-serif', 24);
    measuringContext();
    assertEquals(heard.length, 1, "one watch however many measures are made");
    const before = fontsVersion();
    const [listener] = heard;
    assert(listener !== undefined);
    listener();
    assertEquals(fontsVersion(), before + 1, "a face that loads makes every measure again");
  } finally {
    if (original === undefined) Reflect.deleteProperty(globalThis, "document");
    else Object.defineProperty(globalThis, "document", original);
  }
});
