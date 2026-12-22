/**
 * @module
 * Tests for telling the page that a typeface is wanted (#125, ADR-0263): a face the core hands over
 * on first need is asked for when the canvas first measures in its typeface, when text past Latin
 * is wanted in it, and before an image export paints, and a listener that fails keeps no other
 * from hearing and no draw from happening.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, reportsOf } from "#test-kit";
import { NotFoundError } from "@notorious/validation/errors";
import {
  demandFonts,
  fontWidths,
  loadFontsForText,
  onFontDemand,
  warmFontsForText,
} from "../src/fontWidths.ts";

/**
 * Runs `body` with a page whose font set answers every load at once.
 */
async function withFontSet(body: () => Promise<void>): Promise<void> {
  const fonts = {
    load: () => Promise.resolve([]),
    addEventListener: () => {},
    [Symbol.iterator]: () => [][Symbol.iterator](),
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: { fonts }, configurable: true });
  try {
    await body();
  } finally {
    if (original === undefined) Reflect.deleteProperty(globalThis, "document");
    else Object.defineProperty(globalThis, "document", original);
  }
}

/**
 * Lets the queued microtasks run.
 */
function settle(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

Deno.test("font demand: the first measure in a typeface asks for its everyday text, once however often it is measured again", async () => {
  const canvas = class {
    getContext() {
      return { font: "", measureText: () => ({ width: 10 }) };
    }
  };
  Object.defineProperty(globalThis, "OffscreenCanvas", { value: canvas, configurable: true });
  const heard: string[] = [];
  const stop = onFontDemand((family, text) => {
    heard.push(`${family}|${text}`);
  });
  try {
    await withFontSet(async () => {
      fontWidths('"Demand One", serif');
      fontWidths('"Demand One", serif');
      fontWidths('"Demand Two", serif');
      await settle();
      assertEquals(heard, ['"Demand One", serif|', '"Demand Two", serif|']);
    });
  } finally {
    stop();
    Reflect.deleteProperty(globalThis, "OffscreenCanvas");
  }
});

Deno.test("font demand: text past Latin is demanded with the characters that need a file, and Latin text is not", async () => {
  const heard: string[] = [];
  const stop = onFontDemand((family, text) => {
    heard.push(`${family}|${text}`);
  });
  try {
    await withFontSet(async () => {
      warmFontsForText([{ family: '"Demand Three"', text: "Hello Привет" }]);
      warmFontsForText([{ family: '"Demand Four"', text: "Hello" }]);
      await settle();
      assertEquals(heard, ['"Demand Three"|Привет']);
    });
  } finally {
    stop();
  }
});

Deno.test("font demand: an export waits for the faces the core brings in before it paints", async () => {
  const order: string[] = [];
  let release: () => void = () => {};
  const arrives = new Promise<void>((done) => release = done);
  const stop = onFontDemand(async () => {
    order.push("asked");
    await arrives;
    order.push("arrived");
  });
  try {
    await withFontSet(async () => {
      const done = loadFontsForText([{ family: '"Demand Five"', text: "Привет" }]).then(() =>
        order.push("painting")
      );
      await settle();
      assertEquals(order, ["asked"], "still waiting for the face");
      release();
      await done;
      assertEquals(order, ["asked", "arrived", "painting"]);
    });
  } finally {
    stop();
  }
});

Deno.test("font demand: a listener that throws or rejects is passed over, and the others still hear", async () => {
  const heard: string[] = [];
  const stops = [
    onFontDemand(() => {
      throw new Error("broken");
    }),
    onFontDemand(() => Promise.reject(new NotFoundError({ message: "refused" }))),
    onFontDemand((family) => {
      heard.push(family);
    }),
  ];
  try {
    // The one that threw is reported to the page's watchdog; the typed refusal is passed over.
    const reports = await reportsOf(() => demandFonts("Demand Six", "x"));
    assertEquals(heard, ["Demand Six"]);
    assertEquals(reports.map((report) => report instanceof Error && report.message), ["broken"]);
  } finally {
    for (const stop of stops) stop();
  }
});

Deno.test("font demand: with nobody listening it answers at once, and a stopped listener hears no more", async () => {
  await demandFonts("Demand Seven", "x");
  const heard: string[] = [];
  const stop = onFontDemand((family) => {
    heard.push(family);
  });
  await demandFonts("Demand Eight", "");
  stop();
  stop();
  await demandFonts("Demand Nine", "");
  assertEquals(heard, ["Demand Eight"]);
});

Deno.test("font demand: hostile names and huge text reach the listener bounded, and touch no prototype", async () => {
  const seen: { family: string; length: number }[] = [];
  const stop = onFontDemand((family, text) => {
    seen.push({ family, length: text.length });
  });
  try {
    for (const word of PROTOTYPE_WORDS) await demandFonts(word, "x");
    await demandFonts("Demand Ten", "Ж".repeat(1_000_000));
    assertEquals(seen.length, PROTOTYPE_WORDS.length + 1);
    assert((seen.at(-1)?.length ?? 0) <= 2_000, "the text is cut before it is passed on");
    assertEquals(Object.keys({}), []);
  } finally {
    stop();
  }
});
