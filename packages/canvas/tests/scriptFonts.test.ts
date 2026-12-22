/**
 * @module
 * Tests for asking for the faces of text past Latin before they are needed (#125): Cyrillic text
 * in a typeface starts loading that typeface's Cyrillic file when the board's blocks arrive and
 * when a character is first measured, not when the first draw has already used the fallback, and
 * the listeners of scripts that arrive lazily (the CJK faces, ADR-0261) hear of the text once.
 */
import "#sticky-drawing";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, reportsOf } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { fontWidths, onScriptText, warmFontsForText } from "../src/fontWidths.ts";
import { warmBlockFonts } from "../src/selectionImage.ts";

/**
 * Runs `body` with a page whose font set records each load asked of it.
 */
async function withFontSet(body: (asked: string[]) => Promise<void>): Promise<void> {
  const asked: string[] = [];
  const fonts = {
    load: (font: string, text: string) => {
      asked.push(`${font}|${text}`);
      return Promise.resolve([]);
    },
    addEventListener: () => {},
    [Symbol.iterator]: () => [][Symbol.iterator](),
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

/**
 * Lets the queued microtasks run.
 */
function settle(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "b1",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "Flights",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("script fonts: Cyrillic text asks for its face, regular and semibold, before any draw", async () => {
  await withFontSet(async (asked) => {
    warmFontsForText([{ family: '"Lora", serif', text: "Привет, мир" }]);
    assertEquals(asked, [], "asked in a microtask, together, not one call a character");
    await settle();
    assertEquals(asked.length, 2);
    assert(asked[0]?.startsWith('16px "Lora", serif|'));
    assert(asked[1]?.startsWith('600 16px "Lora", serif|'));
    // Each character once, and no Latin punctuation: only what a Cyrillic file can hold.
    assertEquals(asked[0]?.split("|")[1], "Приветм");
  });
});

Deno.test("script fonts: Latin text asks for nothing, and a text asked for once is not asked for again", async () => {
  await withFontSet(async (asked) => {
    warmFontsForText([
      { family: "Famille A", text: "Hello, wörld! café ñ" },
      { family: "Famille A", text: "" },
    ]);
    await settle();
    assertEquals(asked, []);
    warmFontsForText([{ family: "Famille B", text: "Жж" }]);
    await settle();
    assertEquals(asked.length, 2);
    warmFontsForText([{ family: "Famille B", text: "Жж" }]);
    await settle();
    assertEquals(asked.length, 2, "the same characters in the same typeface are asked once");
    warmFontsForText([{ family: "Famille C", text: "Жж" }]);
    await settle();
    assertEquals(asked.length, 4, "another typeface is asked for them");
  });
});

Deno.test("script fonts: a character first measured in a typeface asks for its face before the draw", async () => {
  // A canvas that measures every character as ten units wide.
  const canvas = class {
    getContext() {
      return {
        font: "",
        measureText: () => ({ width: 10 }),
      };
    }
  };
  Object.defineProperty(globalThis, "OffscreenCanvas", { value: canvas, configurable: true });
  try {
    await withFontSet(async (asked) => {
      const measure = fontWidths('"Fira Test", monospace');
      await settle();
      asked.length = 0;
      assertEquals(measure("a", false, 16), 10 / 16);
      assertEquals(measure("é", false, 16), 10 / 16);
      await settle();
      assertEquals(asked, [], "Latin characters ask for nothing");
      measure("ж", false, 16);
      measure("Ж", true, 16);
      measure("ж", false, 16);
      await settle();
      assertEquals(asked.length, 2);
      assert(asked[0]?.includes("жЖ") || asked[0]?.includes("Жж"));
    });
  } finally {
    Reflect.deleteProperty(globalThis, "OffscreenCanvas");
  }
});

Deno.test("script fonts: the listeners hear each typeface's new text once, apart, and a broken one keeps no other from it", async () => {
  await withFontSet(async () => {
    // One listener that throws and one that records what it hears.
    const heard: string[] = [];
    const stopBroken = onScriptText(() => {
      throw new Error("a broken listener");
    });
    const stop = onScriptText((text) => heard.push(text));
    // Each time the broken one throws, it is reported to the page's watchdog.
    const reports = await reportsOf(async () => {
      warmFontsForText([
        { family: "Listener A", text: "你好 abc" },
        { family: "Listener B", text: "こんにちは" },
      ]);
      await settle();
    });
    assertEquals(heard, ["你好", "こんにちは"]);
    assertEquals(reports.length, 2);
    await reportsOf(async () => {
      warmFontsForText([{ family: "Listener A", text: "你好" }]);
      await settle();
    });
    assertEquals(heard.length, 3, "a lazy script's text is passed on again, to retry a refusal");
    await reportsOf(async () => {
      warmFontsForText([{ family: "Listener A", text: "Жж" }, {
        family: "Listener A",
        text: "Жж",
      }]);
      await settle();
      warmFontsForText([{ family: "Listener A", text: "Жж" }]);
      await settle();
    });
    assertEquals(
      heard.slice(3),
      ["Жж"],
      "Cyrillic, whose file is the page's own, is passed on once",
    );
    stop();
    stopBroken();
    warmFontsForText([{ family: "Listener A", text: "世界" }]);
    await settle();
    assertEquals(heard.length, 4, "a listener that stopped hears nothing");
  });
});

Deno.test("script fonts: hostile and huge text is held to a short ask and never throws", async () => {
  await withFontSet(async (asked) => {
    const words = PROTOTYPE_WORDS.map((word, index) => ({
      family: `Hostile ${index}`,
      text: word,
    }));
    warmFontsForText([
      ...words,
      { family: "Huge", text: "Ж".repeat(1_000_000) },
      { family: "Lone surrogate", text: "\ud800ж\udc00" },
      { family: '"><script>', text: "ж" },
      { family: "Rtl", text: "‮жж‬" },
    ]);
    await settle();
    const huge = asked.find((ask) => ask.startsWith("16px Huge|")) ?? "";
    assert(huge.length < 2_100, "the text asked for is cut");
    assert(asked.length > 0);
  });
  // With no page at all there is nothing to ask.
  warmFontsForText([{ family: "No page", text: "ж" }]);
  await settle();
});

Deno.test("script fonts: blocks arriving warm the faces of the ones with text past Latin, and only those", async () => {
  await withFontSet(async (asked) => {
    const theme = FALLBACK_THEME;
    const latin = Array.from({ length: 500 }, (_, index) => block({ id: `l${index}`, text: "ok" }));
    warmBlockFonts(latin, () => theme);
    await settle();
    assertEquals(asked, [], "a board of Latin text asks for nothing");
    const russian = block({ id: "r", text: "Привет", style: { fontFamily: "caveat" } });
    const serif = block({ id: "t", text: "Заголовок", style: { fontFamily: "lora" } });
    warmBlockFonts([...latin, russian, serif], () => theme);
    await settle();
    assert(
      asked.some((ask) => ask.startsWith('16px "Caveat"') && ask.includes("Привет")),
      asked.join("\n"),
    );
    assert(
      asked.some((ask) => ask.startsWith('16px "Lora"') && ask.includes("Заголвк")),
      asked.join("\n"),
    );
    assertEquals(asked.filter((ask) => ask.includes("ok")).length, 0);
  });
});

Deno.test("script fonts: Latin Extended, Greek and the script faces' text is asked for each time it is warmed, so a refused slice is tried again (ADR-0415)", async () => {
  await withFontSet(async (asked) => {
    warmFontsForText([{ family: '"Famille E", sans-serif', text: "Łódź Ωμέγα مرحبا" }]);
    await settle();
    assertEquals(asked.length, 2);
    assertEquals(asked[0]?.split("|")[1], "ŁźΩμέγαمرحبا");
    warmFontsForText([{ family: '"Famille E", sans-serif', text: "Łódź Ωμέγα مرحبا" }]);
    await settle();
    assertEquals(asked.length, 4, "nothing past Latin-1 but Cyrillic is asked only once");
  });
});

Deno.test("script fonts: a board whose blocks hold Latin Extended warms their faces as they arrive", async () => {
  await withFontSet(async (asked) => {
    warmBlockFonts([block({ id: "polish", text: "Zażółć gęślą jaźń" })], () => FALLBACK_THEME);
    await settle();
    assert(asked.some((entry) => entry.includes("ż")), asked.join("\n"));
  });
});
