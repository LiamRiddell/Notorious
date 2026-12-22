/**
 * @module
 * Paste as mind map (#1833, ../src/mindMapPaste.ts, ../src/pasteOffers.ts): a pasted nested list
 * that reads as an outline offers the chip, choosing it removes the note the paste made and adds the
 * map of the same text as one run centered where the note was, the root is selected, and a refusal
 * leaves everything as it was. Prose, a flat list, text as it is or laid out another way, a
 * second root and the limits offer nothing; hostile words are only words.
 */
import { messageText } from "../src/boardMessage.ts";
import "#every-plugin-model";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { CommandCall } from "@notorious/protocol";
import type { EditAction } from "../src/editing/editController/editTypes.ts";
import { mindMapPasteCalls } from "@notorious/commands";
import { type MindMapPastePorts, replaceWithMindMap } from "../src/mindMapPaste.ts";
import { offerForText } from "../src/pasteOffers.ts";

const NL = String.fromCharCode(10);
const LIST = ["- Topic", "  - A", "  - B"].join(NL);

/**
 * Ports that keep the chips offered.
 */
function recorder() {
  const chips: { message: string; action: EditAction }[] = [];
  const maps: string[] = [];
  return {
    chips,
    maps,
    ports: { offer: (message: string, action: EditAction) => chips.push({ message, action }) },
    asNote: () => {},
    asMap: (outline: string) => maps.push(outline),
  };
}

Deno.test("paste as mind map: a nested list offers the chip, which makes the map of its text", () => {
  const { chips, maps, ports, asNote, asMap } = recorder();
  assertEquals(offerForText(ports, { text: LIST }, asNote, asMap), true);
  assertEquals(chips.map((chip) => [chip.message, chip.action.label]), [
    ["Pasted a list", "Paste as a mind map"],
  ]);
  chips[0]?.action.run();
  assertEquals(maps, [LIST]);
});

Deno.test("paste as mind map: prose, a flat list, text as it is or as lines and other content offer nothing", () => {
  const { chips, ports, asNote, asMap } = recorder();
  const flat = ["- one", "- two"].join(NL);
  const none: object[] = [
    { text: "Timeline for the launch" + NL + "we ship on Friday" },
    { text: flat },
    { text: LIST, asIs: true },
    { text: LIST, as: "lines" },
    { text: LIST, as: "diagram" },
    { text: ["- Topic", "  - A", "- Another root"].join(NL) },
    { html: "<ul><li>Topic</li></ul>" },
    { url: "https://example.com" },
    { table: [["- Topic"], ["  - A"]] },
  ];
  for (const content of none) {
    assertEquals(offerForText(ports, content, asNote, asMap), false, JSON.stringify(content));
  }
  assertEquals(offerForText({}, { text: LIST }, asNote, asMap), false, "no chip port, no chip");
  assertEquals(offerForText(ports, { text: LIST }, asNote), false, "no map to make, no chip");
  assertEquals(chips, []);
});

Deno.test("paste as mind map: the note goes and the map comes in one run, centered where the note was", () => {
  const calls = mindMapPasteCalls(["note1"], LIST, { at: { x: 500.4, y: 300.6 } });
  assertEquals(calls, [
    { command: "board.block.remove", input: { id: "note1" } },
    { command: "board.mindmap.add", input: { outline: LIST, x: 420, y: 273 } },
  ]);
  // Several blocks pasted (a sticky grid is never offered, but the run is whole for any count).
  const many = mindMapPasteCalls(["a", "b"], LIST, { at: { x: 0, y: 0 } });
  assertEquals(many.map((call) => call.command), [
    "board.block.remove",
    "board.block.remove",
    "board.mindmap.add",
  ]);
});

/**
 * Ports that answer a run with `answer` and keep what they were told.
 */
function ports(answer: readonly string[] | null) {
  const told: { runs: CommandCall[][]; selected: string[][]; said: string[] } = {
    runs: [],
    selected: [],
    said: [],
  };
  const made: MindMapPastePorts = {
    run: (calls) => {
      told.runs.push([...calls]);
      return Promise.resolve(answer);
    },
    selectAndShow: (ids) => void told.selected.push([...ids]),
    say: (message) => void told.said.push(messageText(message)),
  };
  return { told, made };
}

Deno.test("paste as mind map: the root is selected, and a refused run selects and says nothing more", async () => {
  const kept = ports(["root", "a", "b"]);
  await replaceWithMindMap(kept.made, ["note1"], LIST, { at: { x: 0, y: 0 } });
  assertEquals(kept.told.runs.length, 1);
  assertEquals(kept.told.selected, [["root"]]);
  const refused = ports(null);
  await replaceWithMindMap(refused.made, ["note1"], LIST, { at: { x: 0, y: 0 } });
  assertEquals(refused.told.selected, []);
  const empty = ports([]);
  await replaceWithMindMap(empty.made, ["note1"], LIST, { at: { x: 0, y: 0 } });
  assertEquals(empty.told.selected, []);
});

Deno.test("hostile: prototype words, script-shaped words and odd input are words or offer nothing", async () => {
  const { chips, ports: offered, asNote, asMap } = recorder();
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(offerForText(offered, { text: `- ${word}${NL}  - ${word}` }, asNote, asMap), true);
  }
  assertEquals(chips.length, PROTOTYPE_WORDS.length);
  const script = ["- <script>alert(1)</script>", "  - ${constructor}"].join(NL);
  const calls = mindMapPasteCalls(["__proto__"], script, { at: { x: 1e9, y: -1e9 } });
  // The words go as the command's own input, which reads them as plain text.
  assertEquals(calls[1]?.input, { outline: script, x: 1e9 - 80, y: -1e9 - 28 });
  assertEquals(offerForText(offered, { text: 5 }, asNote, asMap), false);
  await replaceWithMindMap(ports(null).made, [], script, { at: { x: 0, y: 0 } });
});
