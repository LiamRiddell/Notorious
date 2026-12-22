/**
 * @module
 * Exporting Mermaid diagrams (diagramExport.ts, #1263, ADR-0334): the diagrams among the blocks
 * named, or every one on the board, refused `missing` when there is none; each file named after its
 * type and numbered, or after the name typed for one; a source answered from the board with no
 * window, a drawing asked of the window as SVG and answered under its name; the window's drawing
 * answer settled once, and an answer with a drawing and a picture or a refusal refused. Hostile: a
 * block that is no diagram, a name that leaves the folder, prototype words as ids, a window that
 * answers a picture where a drawing was asked, and a drawing holding a script, a handler, an
 * embedded page or an outside address, which the core refuses whole. The export is the core's
 * whatever the diagrams plugin's switch; the diagram's kind is a stand-in for the plugin's
 * (ADR-0391).
 */
import { DIAGRAM_STAND_IN_REFUSALS } from "./diagramStandIn.ts";
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS } from "#test-kit";
import type { ImageRequest } from "@notorious/protocol";
import type { RenderOutcome } from "@notorious/mcp-gateway";
import {
  answerDiagram,
  type DiagramAnswerPorts,
  type DiagramBlock,
  diagramFileNames,
  diagramsAmong,
  drawnFile,
  exportDiagramsToFolder,
  isDiagram,
  sourceFile,
} from "../src/diagramExport.ts";
import { PictureRefusal } from "../src/exportPicture.ts";
import { ImageRequests } from "../src/imageRequests.ts";

const BOARD = "01J0000000000000000000000B";

/**
 * A board of a flowchart, a sequence diagram, a second flowchart and a note.
 */
const BLOCKS: readonly DiagramBlock[] = [
  { id: "a", kind: "mermaid", text: "flowchart LR\n  a --> b" },
  { id: "b", kind: "mermaid", text: "sequenceDiagram\n  a->>b: hi" },
  { id: "c", kind: "mermaid", text: "graph TD\n  x --> y" },
  { id: "n", kind: "note", text: "flowchart LR" },
];

/**
 * A drawing as the window answers it.
 */
const DRAWN: RenderOutcome = {
  ok: true,
  file: {
    name: "drawing.svg",
    mimeType: "image/svg+xml",
    text: '<svg width="20" height="10"></svg>',
    width: 20,
    height: 10,
  },
};

Deno.test("diagram export: the diagrams named, or all of them, and none refused by name", () => {
  assertEquals(DIAGRAM_STAND_IN_REFUSALS, []);
  assertEquals(diagramsAmong(BLOCKS, null).map((block) => block.id), ["a", "b", "c"]);
  assertEquals(diagramsAmong(BLOCKS, ["c", "n", "a"]).map((block) => block.id), ["a", "c"]);
  const none = assertThrows(() => diagramsAmong(BLOCKS, ["n"]), PictureRefusal);
  assertEquals(none.reason, "missing");
  assertThrows(() => diagramsAmong([], null), PictureRefusal, "no Mermaid diagram");
  assert(isDiagram(BLOCKS[0] ?? { kind: "" }));
  for (const word of PROTOTYPE_WORDS) assert(!isDiagram({ kind: word }), word);
});

Deno.test("diagram export: each file is named after its type, numbered, or as typed for one", () => {
  const three = diagramsAmong(BLOCKS, null);
  assertEquals(diagramFileNames(three, "mmd", null), [
    "Flowchart.mmd",
    "Sequence diagram.mmd",
    "Flowchart (2).mmd",
  ]);
  assertEquals(diagramFileNames(three, "svg", "Mine.svg").length, 3);
  assertEquals(diagramFileNames(three.slice(0, 1), "svg", "Launch.svg"), ["Launch.svg"]);
  // A name typed for another format is not taken.
  assertEquals(diagramFileNames(three.slice(0, 1), "svg", "Launch.mmd"), ["Flowchart.svg"]);
});

Deno.test("hostile: a diagram's type never leaves the folder or names a device", () => {
  for (const escape of PATH_ESCAPES) {
    const [name] = diagramFileNames([{ id: "x", kind: "mermaid", text: escape }], "mmd", null);
    assert(name !== undefined && !/[\\/]/.test(name), name);
    assert(name.endsWith(".mmd"), name);
  }
});

Deno.test("diagram export: a source is the file as it is, a drawing the window's under its name", () => {
  const [first] = BLOCKS;
  assert(first !== undefined);
  assertEquals(sourceFile(first, "Flowchart.mmd"), {
    name: "Flowchart.mmd",
    mimeType: "text/vnd.mermaid",
    text: "flowchart LR\n  a --> b",
  });
  assertEquals(drawnFile(DRAWN, "Flowchart.svg").name, "Flowchart.svg");
  const refused = assertThrows(
    () => drawnFile({ ok: false, code: "invalid", message: "Parse error" }, "x.svg"),
    PictureRefusal,
  );
  assertEquals(refused.reason, "invalid");
  // A picture where a drawing was asked is no drawing.
  const picture: RenderOutcome = {
    ok: true,
    image: { data: "iVBORw==", width: 1, height: 1, scale: 1, scaledDown: false },
  };
  assertThrows(() => drawnFile(picture, "x.svg"), PictureRefusal, "no drawing");
});

Deno.test("diagram export: a drawing the window refuses stops the export before any file", async () => {
  await assertRejects(
    () =>
      exportDiagramsToFolder({
        folder: "C:/nowhere",
        fileName: null,
        diagrams: diagramsAmong(BLOCKS, null),
        format: "svg",
        draw: () =>
          Promise.resolve({ ok: false, code: "invalid", message: "Parse error (line 2)" }),
      }),
    PictureRefusal,
    "Parse error",
  );
});

/**
 * Ports over BLOCKS whose window answers `drawing` and `picture`, recording what it was asked.
 */
function ports(windowShows = true) {
  const asked: string[] = [];
  const answer: DiagramAnswerPorts = {
    blocks: () => Promise.resolve(BLOCKS),
    painted: (run) =>
      windowShows ? run() : Promise.resolve({ ok: false, code: "no_board", message: "no window" }),
    drawing: (id) => {
      asked.push(`drawing ${id}`);
      return Promise.resolve(DRAWN);
    },
    picture: (id) => {
      asked.push(`picture ${id}`);
      return Promise.resolve({
        ok: true,
        image: { data: "iVBORw==", width: 1, height: 1, scale: 2, scaledDown: false },
      });
    },
  };
  return { answer, asked };
}

Deno.test("diagram export: an agent is answered a source with no window, a drawing from one", async () => {
  const { answer, asked } = ports();
  assertEquals(await answerDiagram("b", "mmd", ports(false).answer), {
    ok: true,
    file: {
      name: "Sequence diagram.mmd",
      mimeType: "text/vnd.mermaid",
      text: "sequenceDiagram\n  a->>b: hi",
    },
  });
  const svg = await answerDiagram("a", "svg", answer);
  assert(svg.ok && "file" in svg);
  assertEquals([svg.file.name, svg.file.width], ["Flowchart.svg", 20]);
  assert((await answerDiagram("a", "png", answer)).ok);
  assertEquals(asked, ["drawing a", "picture a"]);
  assertEquals(await answerDiagram("a", "svg", ports(false).answer), {
    ok: false,
    code: "no_board",
    message: "no window",
  });
});

Deno.test("hostile: an agent's block that is no diagram, or not there, is refused by name", async () => {
  const { answer, asked } = ports();
  const note = await answerDiagram("n", "mmd", answer);
  assert(!note.ok && note.code === "invalid");
  for (const word of [...PROTOTYPE_WORDS, "gone"]) {
    const missing = await answerDiagram(word, "svg", answer);
    assert(!missing.ok && missing.code === "missing", word);
  }
  assertEquals(asked, []);
});

Deno.test("image requests: a drawing is asked as one and answered as a file of text", async () => {
  const sent: ImageRequest[] = [];
  const requests = new ImageRequests({
    showing: () => true,
    send: (request) => sent.push(request),
    newId: () => `image-${sent.length}`,
  });
  const asked = requests.requestDrawing(BOARD, "a", "dark");
  assertEquals(sent, [{
    request: "image-0",
    board: BOARD,
    blocks: ["a"],
    scale: 1,
    answer: "drawing",
    theme: "dark",
  }]);
  const svg = '<svg width="20" height="10"></svg>';
  requests.answer({
    request: "image-0",
    image: null,
    drawing: { svg, width: 20, height: 10 },
    refusal: null,
  });
  assertEquals(await asked, {
    ok: true,
    file: { name: "drawing.svg", mimeType: "image/svg+xml", text: svg, width: 20, height: 10 },
  });
  // A drawing beside a refusal, or nothing at all, is refused.
  const both = requests.requestDrawing(BOARD, "a", null);
  requests.answer({
    request: "image-1",
    image: null,
    drawing: { svg, width: 20, height: 10 },
    refusal: { code: "invalid", message: "x" },
  });
  const refused = await both;
  assert(!refused.ok && refused.code === "invalid");
  assertEquals(sent[1]?.theme, undefined);
});

Deno.test("image requests: a drawing holding a script or an outside address is refused whole", async () => {
  const sent: ImageRequest[] = [];
  const requests = new ImageRequests({
    showing: () => true,
    send: (request) => sent.push(request),
    newId: () => `image-${sent.length}`,
  });
  // The page is not trusted: each of these is refused, never written or handed to an agent.
  const hostile = [
    '<svg width="20" height="10"><script>alert(1)</script></svg>',
    '<svg width="20" height="10" onload="alert(1)"></svg>',
    '<svg width="20" height="10"><a href="javascript:alert(1)"><text>x</text></a></svg>',
    '<svg width="20" height="10"><image href="https://example.com/x.png"/></svg>',
    '<svg width="20" height="10"><foreignObject><iframe src="x"></iframe></foreignObject></svg>',
    '<svg width="20" height="10"><style>@import "https://example.com/x.css";</style></svg>',
  ];
  for (const [index, svg] of hostile.entries()) {
    const asked = requests.requestDrawing(BOARD, "a", null);
    requests.answer({
      request: `image-${index}`,
      image: null,
      drawing: { svg, width: 20, height: 10 },
      refusal: null,
    });
    const outcome = await asked;
    assert(!outcome.ok && outcome.code === "invalid", svg);
    assert(!("file" in outcome), svg);
  }
});
