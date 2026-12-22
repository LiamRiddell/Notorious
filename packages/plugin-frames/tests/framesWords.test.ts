/**
 * @module
 * The frames plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { FRAMES_WORDS } from "../words.ts";
import { FRAMES_PAGE } from "../src/framesPage.ts";
import { FRAMES_WORDS_PART } from "../src/framesWords.ts";
import { accent, HOSTILE_TEXT, inLanguage } from "#plugin-words";
import { assert, assertStringIncludes } from "@std/assert";
import type { BlockContext } from "@notorious/app/plugin";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { FRAME_VIEW } from "../src/frameView.ts";
import { FRAME_CHOICES } from "../src/frameToolChoices.ts";
import { translate } from "../src/framesWords.ts";

/**
 * A frame block.
 */
function frame(id: string): SceneBlock {
  return {
    id,
    kind: "frame",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
  };
}

Deno.test("the frames plugin hands in its own words, which read in every language", async () => {
  assertEquals(FRAMES_PAGE.words, FRAMES_WORDS_PART);
  assertEquals(await pluginWordsProblems(FRAMES_WORDS_PART, FRAMES_WORDS), []);
});

Deno.test("a frame's menu rows follow the language while the frame stays selected", async () => {
  const context: BlockContext<"frame"> = {
    kind: "frame",
    blocks: () => [frame("f1")],
    run: () => Promise.resolve(true),
    edit: () => {},
    lockedBy: () => undefined,
    say: () => {},
  };
  const instance = FRAME_VIEW.mount(context);
  const english = instance.menuRows();
  assertEquals(english[0]?.label, "Rename");
  assert(instance.menuRows() === english);
  const accented = await inLanguage("en-XA", () => instance.menuRows());
  assertEquals(accented[0]?.label, accent("Rename"));
  assertEquals(accented[1]?.label, accent("Zoom to frame"));
  instance.unmount();
});

Deno.test("the Frame flyout's presets are said in the language shown, and a frame's name passes through as text", async () => {
  const labels = () => FRAME_CHOICES.map((choice) => choice.label);
  const english = labels();
  const accented = await inLanguage("en-XA", labels);
  // A preset's name is accented; a ratio such as 16:9 has no letters to accent.
  assertEquals(accented, english.map(accent));
  assert(accented.some((label, index) => label !== english[index]), "the names are not English");
  // A preset no message knows is shown as it is.
  for (const word of ["", "__proto__", "constructor", "<b>x</b>"]) {
    assertEquals(translate("tool.frame", { preset: word }), word);
  }
  for (const name of HOSTILE_TEXT) {
    for (const code of ["en", "en-XA", "ar-XB"]) {
      assertStringIncludes(await inLanguage(code, () => translate("frm.moreAct", { name })), name);
    }
  }
});
