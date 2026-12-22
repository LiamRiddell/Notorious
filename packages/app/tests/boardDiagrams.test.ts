/**
 * @module
 * The drawings a board's Mermaid diagrams show (boardDiagrams.ts, #1263, ADR-0334), with a
 * stand-in renderer and decoder: a source is drawn once per theme, one at a time with a moment
 * between, and every diagram showing it carries the same look; a source Mermaid refuses shows its
 * words and line; a library that cannot load and a drawing the webview cannot show each become a
 * failed look, never a throw; a new theme draws again; the oldest drawings past the limit go,
 * never one a diagram on the board shows; closing lets every address and copy go. The agent's side
 * answers one diagram's SVG, or refuses it by name. The drawings are the core's whatever the
 * diagrams plugin's switch; the diagram's kind is a stand-in for the plugin's (ADR-0391).
 */
import { DIAGRAM_STAND_IN_REFUSALS } from "./diagramStandIn.ts";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { IOError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS } from "#test-kit";
import { FALLBACK_THEME, type SceneBlock } from "@notorious/canvas";
import type { DiagramOutcome, DiagramRenderer, DiagramTheme } from "@notorious/diagrams";
import { NO_STYLE } from "@notorious/model/blocks";
import type { ImageAnswer } from "@notorious/protocol";
import {
  type DecodedDiagram,
  DiagramDirectory,
  MAX_DRAWINGS,
  showsDiagram,
  UNSHOWN_DRAWING,
} from "../src/boardDiagrams.ts";
import { AgentPictures, NO_DIAGRAM, type PicturePorts } from "../src/agentPictures.ts";

/**
 * A diagram `id` showing `text`.
 */
function diagram(id: string, text: string): SceneBlock {
  return {
    id,
    kind: "mermaid",
    x: 0,
    y: 0,
    w: 480,
    h: 320,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * A stand-in renderer answering `answer` for each source, recording what it drew and how many
 * drawings were under way at once.
 */
function renderer(answer: (source: string) => Promise<DiagramOutcome> | DiagramOutcome) {
  const drawn: string[] = [];
  let open = 0;
  let most = 0;
  const fake: DiagramRenderer = {
    language: "mermaid",
    draw: async ({ source, theme }) => {
      open += 1;
      most = Math.max(most, open);
      drawn.push(`${theme}:${source}`);
      await Promise.resolve();
      open -= 1;
      return await answer(source);
    },
  };
  return { fake, drawn, most: () => most };
}

/**
 * A drawing of `source`, 200 by 100.
 */
function drawing(source: string): DiagramOutcome {
  return {
    ok: true,
    diagram: {
      svg: `<svg viewBox="0 0 200 100">${source}</svg>`,
      width: 200,
      height: 100,
      type: "flowchart-v2",
    },
  };
}

/**
 * A directory over a stand-in renderer and decoder, in `theme`, recording what it decoded, let go
 * and was told changed.
 */
function directory(
  answer: (source: string) => Promise<DiagramOutcome> | DiagramOutcome = drawing,
  decodeFails = false,
) {
  const made = renderer(answer);
  const released: string[] = [];
  const changed: string[] = [];
  const theme: { now: DiagramTheme } = { now: "light" };
  let decoded = 0;
  const diagrams = new DiagramDirectory({
    renderer: made.fake,
    decode: async (svg, width, height): Promise<DecodedDiagram> => {
      await Promise.resolve();
      if (decodeFails) throw new DOMException("bad", "EncodingError");
      decoded += 1;
      const bitmap = await createImageBitmap(new ImageData(2, 1));
      return { bitmap, url: `blob:${decoded}:${svg.length}`, image: bitmap, width, height };
    },
    release: (gone) => released.push(gone.url),
    theme: () => theme.now,
    changed: (source) => changed.push(source),
    pause: () => Promise.resolve(),
  });
  return { diagrams, made, released, changed, theme };
}

/**
 * Waits until every drawing asked for is made.
 */
async function settled(
  diagrams: DiagramDirectory,
  sources: readonly string[],
  theme: DiagramTheme,
) {
  for (const source of sources) await diagrams.drawing(source, theme);
  await Promise.resolve();
}

Deno.test("board diagrams: a source is drawn once, and every diagram showing it shares its look", async () => {
  const { diagrams, made, changed } = directory();
  const blocks = [diagram("a", "flowchart LR"), diagram("b", "flowchart LR"), diagram("c", "pie")];
  const first = diagrams.decorate(blocks);
  assertEquals(first.map((block) => block.picture?.state), ["loading", "loading", "loading"]);
  await settled(diagrams, ["flowchart LR", "pie"], "light");
  assertEquals(made.drawn, ["light:flowchart LR", "light:pie"]);
  assertEquals(made.most(), 1);
  assertEquals(changed, ["flowchart LR", "pie"]);
  const again = diagrams.repicturedFor(changed, (id) => blocks.find((block) => block.id === id));
  assertEquals(again.map((block) => [block.id, block.picture?.state]), [
    ["a", "ready"],
    ["b", "ready"],
    ["c", "ready"],
  ]);
  assertEquals(again[0]?.picture, again[1]?.picture);
  assert(again[0]?.picture?.url?.startsWith("blob:"));
  assertEquals(diagrams.decoded("pie", "light")?.width, 200);
  assertEquals(DIAGRAM_STAND_IN_REFUSALS, []);
  // A block of another kind, or a list with no diagram, is left as it is.
  const note = { ...diagram("n", "x"), kind: "note" };
  assertEquals(diagrams.decorate([note]), [note]);
  assertFalse(showsDiagram(note));
});

Deno.test("board diagrams: a source Mermaid refuses shows its words and line", async () => {
  const { diagrams } = directory(() => ({
    ok: false,
    problem: { message: "Parse error on line 2:", line: 2, column: null },
  }));
  diagrams.decorate([diagram("a", "flowchart LR\n  a -->")]);
  assertEquals(await diagrams.drawing("flowchart LR\n  a -->", "light"), {
    ok: false,
    problem: { message: "Parse error on line 2:", line: 2, column: null },
  });
  await Promise.resolve();
  const look = diagrams.look("flowchart LR\n  a -->");
  assertEquals([look.state, look.problem?.line, look.bitmap], ["failed", 2, null]);
});

Deno.test("board diagrams: a library that cannot load, or a drawing that cannot show, fails calmly", async () => {
  const offline = directory(() =>
    Promise.reject(new IOError({ message: "offline", part: "page" }))
  );
  const outcome = await offline.diagrams.drawing("pie", "light");
  assert(!outcome.ok && outcome.problem.message.includes("could not be loaded"));
  const unshown = directory(drawing, true);
  await unshown.diagrams.drawing("pie", "light");
  await Promise.resolve();
  const look = unshown.diagrams.look("pie");
  assertEquals([look.state, look.problem?.message], ["failed", UNSHOWN_DRAWING]);
});

Deno.test("board diagrams: a new theme draws each source again in it", async () => {
  const { diagrams, made, theme } = directory();
  diagrams.decorate([diagram("a", "pie")]);
  await settled(diagrams, ["pie"], "light");
  theme.now = "dark";
  assertEquals(diagrams.sources(), ["pie"]);
  assertEquals(diagrams.look("pie").state, "loading");
  await settled(diagrams, ["pie"], "dark");
  assertEquals(made.drawn, ["light:pie", "dark:pie"]);
  assertEquals(diagrams.look("pie").state, "ready");
});

Deno.test("board diagrams: the oldest drawings go past the limit, never one the board shows", async () => {
  const { diagrams, released } = directory();
  diagrams.decorate([diagram("shown", "source 0")]);
  const sources = Array.from({ length: MAX_DRAWINGS + 5 }, (_, index) => `source ${index}`);
  await settled(diagrams, sources, "light");
  await Promise.resolve();
  assertEquals(released.length, 5);
  assert(diagrams.decoded("source 0", "light") !== null, "the shown drawing stays");
  assertEquals(diagrams.decoded("source 1", "light"), null);
});

Deno.test("board diagrams: closing lets every drawing go, and one made after keeps nothing", async () => {
  const { diagrams, released, changed } = directory();
  await settled(diagrams, ["pie"], "light");
  await Promise.resolve();
  const late = diagrams.drawing("flowchart LR", "light");
  diagrams.close();
  await late;
  await Promise.resolve();
  assertEquals(released.length, 2);
  assertEquals(changed, ["pie"]);
});

/**
 * A renderer that draws every source but one that ends in `-->`, which it refuses on line 2.
 */
function halfTyped(source: string): DiagramOutcome {
  if (!source.endsWith("-->")) return drawing(source);
  return { ok: false, problem: { message: "Expecting 'NODE'", line: 2, column: 9 } };
}

/**
 * Block `id` with its look now, as the scene draws it after `repicturedFor`.
 */
function shownNow(
  diagrams: DiagramDirectory,
  block: SceneBlock,
  sources: readonly string[],
): SceneBlock {
  const again = diagrams.repicturedFor(sources, (id) => id === block.id ? block : undefined);
  return again[0] ?? block;
}

Deno.test("board diagrams: the last good drawing stays while a new source is drawn or refused", async () => {
  const { diagrams } = directory(halfTyped);
  const good = diagram("a", "flowchart LR\n  a --> b");
  diagrams.decorate([good]);
  await settled(diagrams, [good.text], "light");
  const drawn = shownNow(diagrams, good, [good.text]).picture;
  assertEquals(drawn?.state, "ready");
  // The source changes: while it is drawn the old drawing stays, not a card saying it is drawing.
  const typing = { ...good, text: "flowchart LR\n  a -->" };
  const [meanwhile] = diagrams.decorate([typing]);
  assertEquals(meanwhile?.picture, drawn);
  await settled(diagrams, [typing.text], "light");
  // Refused: the old drawing with the problem, the same object while neither changes.
  const refused = shownNow(diagrams, { ...typing, picture: drawn }, [typing.text]).picture;
  assertEquals([refused?.state, refused?.url, refused?.problem?.line], ["ready", drawn?.url, 2]);
  assertEquals(refused?.problem?.column, 9);
  assertEquals(diagrams.decorate([typing])[0]?.picture, refused);
  // A diagram never drawn shows the problem alone.
  const fresh = diagram("b", "graph TD\n  x -->");
  diagrams.decorate([fresh]);
  await settled(diagrams, [fresh.text], "light");
  assertEquals(shownNow(diagrams, fresh, [fresh.text]).picture?.state, "failed");
});

Deno.test("board diagrams: a held diagram starts no drawing, and letting go draws its text", async () => {
  const { diagrams, made, changed } = directory();
  const block = diagram("a", "pie");
  diagrams.decorate([block]);
  await settled(diagrams, ["pie"], "light");
  const release = diagrams.hold("a");
  // The edit sends what is typed: the board draws none of it.
  for (const text of ["pie\n", 'pie\n "a"', 'pie\n "a" : 1']) {
    const [shown] = diagrams.decorate([{ ...block, text }]);
    assertEquals(shown?.picture?.state, "ready");
  }
  await Promise.resolve();
  assertEquals(made.drawn, ["light:pie"]);
  // The editor's own drawing of the text the board holds is shown on the board.
  await diagrams.drawing('pie\n "a" : 1', "light");
  assertEquals(made.drawn.length, 2);
  release();
  release();
  assertEquals(changed.at(-1), 'pie\n "a" : 1');
  const [after] = diagrams.decorate([{ ...block, text: 'pie\n "a" : 1' }]);
  assertEquals(after?.picture?.url, diagrams.decoded('pie\n "a" : 1', "light")?.url);
});

Deno.test("board diagrams: text gone from the board by its turn is passed over, not drawn", async () => {
  const { diagrams, made } = directory();
  // Someone else types: each text the board receives replaces the one before on the diagram.
  for (const text of ["graph TD", "graph TD\n a", "graph TD\n a-->b"]) {
    diagrams.decorate([diagram("a", text)]);
  }
  await diagrams.drawing("graph TD\n a-->b", "light");
  await Promise.resolve();
  assertEquals(made.drawn, ["light:graph TD\n a-->b"]);
  // A text passed over is drawn when it is shown again.
  diagrams.decorate([diagram("a", "graph TD")]);
  await settled(diagrams, ["graph TD"], "light");
  assertEquals(made.drawn.at(-1), "light:graph TD");
});

Deno.test("board diagrams: a last good drawing is never let go past the limit", async () => {
  const { diagrams } = directory(halfTyped);
  const good = diagram("a", "graph TD\n a --> b");
  diagrams.decorate([good]);
  await settled(diagrams, [good.text], "light");
  shownNow(diagrams, good, [good.text]);
  const broken = { ...good, text: "graph TD\n a -->" };
  diagrams.decorate([broken]);
  await settled(diagrams, [broken.text], "light");
  const sources = Array.from({ length: MAX_DRAWINGS + 5 }, (_, index) => `source ${index}`);
  await settled(diagrams, sources, "light");
  await Promise.resolve();
  assert(diagrams.decoded(good.text, "light") !== null, "the last good drawing stays");
  // A diagram gone from the board lets its last good drawing go with it.
  assertEquals(diagrams.repicturedFor([broken.text], () => undefined), []);
});

Deno.test("hostile: prototype words and script-shaped source are only sources", async () => {
  const { diagrams, made } = directory();
  const sources = [...PROTOTYPE_WORDS, "<script>alert(1)</script>", ""];
  diagrams.decorate(sources.map((source, index) => diagram(`d${index}`, source)));
  await settled(diagrams, sources, "light");
  assertEquals(made.drawn.length, new Set(sources).size);
  assertEquals(Reflect.get({}, "polluted"), undefined);
});

/**
 * Agent picture ports over one diagram `d1` and one note `n1`, answering drawings with `outcome`.
 */
function agentPorts(outcome: DiagramOutcome) {
  const answers: ImageAnswer[] = [];
  const asked: (DiagramTheme | null)[] = [];
  const ports: PicturePorts = {
    source: () => ({ blocks: [], paths: [], theme: FALLBACK_THEME }),
    paint: () => Promise.resolve(null),
    answer: (answer) => {
      answers.push(answer);
      return Promise.resolve();
    },
    drawing: (id, theme) => {
      asked.push(theme);
      return Promise.resolve(id === "d1" ? outcome : null);
    },
  };
  return { ports, answers, asked };
}

Deno.test("agent pictures: a diagram's drawing is answered as SVG, or refused by name", async () => {
  const board = "01JB8Q00000000000000000BRD";
  const ask = (id: string, blocks: string[]) => ({
    request: id,
    board,
    blocks,
    scale: 1,
    answer: "drawing" as const,
    theme: "dark" as const,
  });
  const ready = agentPorts(drawing("pie"));
  await new AgentPictures(ready.ports).answer(ask("r1", ["d1"]));
  assertEquals(ready.answers, [{
    request: "r1",
    image: null,
    drawing: { svg: '<svg viewBox="0 0 200 100">pie</svg>', width: 200, height: 100 },
    refusal: null,
  }]);
  assertEquals(ready.asked, ["dark"]);
  // A block that is no diagram, two blocks, or a source Mermaid refuses.
  await new AgentPictures(ready.ports).answer(ask("r2", ["n1"]));
  await new AgentPictures(ready.ports).answer(ask("r3", ["d1", "n1"]));
  assertEquals(ready.answers.slice(1).map((answer) => answer.refusal), [
    { code: "missing", message: NO_DIAGRAM },
    { code: "missing", message: NO_DIAGRAM },
  ]);
  const refused = agentPorts({
    ok: false,
    problem: { message: "Parse error", line: 3, column: null },
  });
  await new AgentPictures(refused.ports).answer(ask("r4", ["d1"]));
  assertEquals(refused.answers[0]?.refusal, { code: "invalid", message: "Parse error (line 3)" });
  // With its column, the agent is told both (#1412).
  const placed = agentPorts({
    ok: false,
    problem: { message: "Parse error", line: 3, column: 9 },
  });
  await new AgentPictures(placed.ports).answer(ask("r5", ["d1"]));
  assertEquals(placed.answers[0]?.refusal, {
    code: "invalid",
    message: "Parse error (line 3, column 9)",
  });
});
