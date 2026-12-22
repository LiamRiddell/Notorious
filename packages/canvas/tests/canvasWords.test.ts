/**
 * @module
 * The words the canvas draws (`canvasWords.ts`, #1838): English until the app hands in the catalog's,
 * each read at the moment it is drawn, a word left out kept, and every one put back by `undefined`.
 * A static scan holds the canvas's own source to it: no capitalized English phrase is written into a
 * string outside the allowed list, which names what is not a word a person reads (fonts, system
 * colors, key names).
 */
import { assert, assertEquals } from "@std/assert";
import { canvasWords, setCanvasWords } from "../src/canvasWords.ts";
import { untitledName } from "../src/blockHeaders.ts";
import { peerLabel } from "../src/peerLabels.ts";

Deno.test("canvas words: English by default, the catalog's once handed in, English again after", () => {
  try {
    assertEquals(canvasWords().untitled("note"), "Untitled note");
    assertEquals(canvasWords().untitled(""), "Untitled");
    assertEquals(peerLabel(""), "Someone");
    setCanvasWords({ untitled: (noun) => `Sans titre ${noun}`, someone: () => "Quelqu'un" });
    assertEquals(
      untitledName({ noun: { bare: "note", indefinite: "a note", plural: "notes" } }),
      "Sans titre note",
    );
    assertEquals(peerLabel(undefined), "Quelqu'un");
    // A word left out keeps the English one.
    assertEquals(canvasWords().label(), "Label");
    assertEquals(canvasWords().noAddress(), "No address");
    assertEquals(canvasWords().groupName(), "Group");
    setCanvasWords({ noAddress: () => "Sans adresse", groupName: () => "Groupe" });
    assertEquals(canvasWords().noAddress(), "Sans adresse");
    assertEquals(canvasWords().groupName(), "Groupe");
  } finally {
    setCanvasWords();
  }
  assertEquals(canvasWords().someone(), "Someone");
});

/**
 * The capitalized phrases that may stand in the canvas's source: a font family, a system color and
 * the names of keys, none of which a person reads as the canvas's words, and the English defaults
 * in `canvasWords.ts` itself, which the catalog replaces.
 */
const ALLOWED = new Set([
  "Noto Sans",
  "Noto Sans Mono",
  "Canvas",
  "Highlight",
  "Mark",
  "Alt",
  "Space",
]);

Deno.test("canvas words: no capitalized English phrase is drawn from the canvas's source outside the allowed few", async () => {
  const found = new Set<string>();
  const walk = async (folder: URL): Promise<void> => {
    for await (const entry of Deno.readDir(folder)) {
      if (entry.isDirectory) await walk(new URL(`${entry.name}/`, folder));
      // The defaults live in canvasWords.ts, which the catalog replaces.
      if (!entry.isFile || !entry.name.endsWith(".ts") || entry.name === "canvasWords.ts") continue;
      const text = await Deno.readTextFile(new URL(entry.name, folder));
      // Comments are the documentation's words, not the canvas's.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      for (const match of code.matchAll(/["`]([A-Z][a-z]+(?: [A-Za-z']+)*)["`]/g)) {
        found.add(match[1] ?? "");
      }
    }
  };
  await walk(new URL("../src/", import.meta.url));
  const unexpected = [...found].filter((phrase) => !ALLOWED.has(phrase));
  assertEquals(unexpected, [], `words written into the canvas: ${unexpected.join(", ")}`);
  assert(found.size > 0, "the scan found the allowed phrases, so it reads the source");
});

/**
 * The capitalized English phrases a scan finds in a source's code (a string or a template with no
 * placeholder), comments left out.
 */
function phrasesIn(text: string): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  return [...code.matchAll(/["`]([A-Z][a-z]+(?: [A-Za-z']+)*)["`]/g)].map((match) =>
    match[1] ?? ""
  );
}

/**
 * The drawing sources of every plugin: a kind's drawing is the part of a plugin that paints on the
 * canvas, and its words are as much the canvas's as the canvas's own source.
 */
async function pluginDrawingSources(): Promise<Map<string, string>> {
  const sources = new Map<string, string>();
  const packages = new URL("../../", import.meta.url);
  for await (const entry of Deno.readDir(packages)) {
    if (!entry.isDirectory || !entry.name.startsWith("plugin-")) continue;
    const folder = new URL(`${entry.name}/src/`, packages);
    try {
      for await (const file of Deno.readDir(folder)) {
        if (!file.isFile || !/Drawing[A-Za-z]*\.ts$/.test(file.name)) continue;
        sources.set(
          `${entry.name}/src/${file.name}`,
          await Deno.readTextFile(new URL(file.name, folder)),
        );
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  return sources;
}

Deno.test("canvas words: no plugin's drawing writes an English phrase either; its words come from its catalog (#1838)", async () => {
  const sources = await pluginDrawingSources();
  assert(sources.size >= 8, `the scan reads the plugins' drawings: ${sources.size} found`);
  const unexpected: string[] = [];
  for (const [name, text] of sources) {
    for (const phrase of phrasesIn(text)) {
      if (!ALLOWED.has(phrase)) unexpected.push(`${name}: ${phrase}`);
    }
  }
  assertEquals(unexpected, [], `words written into a plugin's drawing: ${unexpected.join(", ")}`);
});

Deno.test("canvas words: the scan catches a phrase written into a drawing, and lets the allowed few stand", () => {
  assertEquals(phrasesIn('const word = "Untitled frame";'), ["Untitled frame"]);
  assertEquals(phrasesIn("const word = `No address`;"), ["No address"]);
  assertEquals(phrasesIn('// "Untitled frame" in a comment\n/* "Group" */ const x = 1;'), []);
  assertEquals(phrasesIn('const font = "Noto Sans";'), ["Noto Sans"]);
  assertEquals(phrasesIn('translate("frame.untitled")'), [], "a message id is not a phrase");
  assertEquals(phrasesIn('const word = "untitled";'), [], "a lower case word is an id or a key");
});
