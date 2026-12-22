/**
 * @module
 * The frame's export fixture (#1893, fiveStars frame gap 16): one board holding a frame that clips,
 * a frame that hides its contents behind a cover, and a frame nested in another, written to JSON
 * Canvas, CSV and Markdown. What a cover hides and a clip cuts off on screen is written whole, every
 * frame keeps its format and its name, and a nested frame is written once, inside its frame. The
 * PNG and the PDF of the same fixture are planned in the core (`exportPdf.test.ts`, `frameExportFixture`).
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { exportBoard } from "../module.ts";
import { jsonCanvasProblem } from "./jsonCanvasSpecification.ts";
import { block, boardOf } from "./kindSamples.ts";

/**
 * A frame that clips (Plan) holding a frame with a cover (Cover) that holds a note, a sticky inside
 * Plan itself, and a third frame (Nested) inside Plan that is nested one level down.
 */
function fixture(
  names: { readonly plan: string; readonly cover: string; readonly nested: string },
) {
  // Plan clips; Cover sits in it behind a cover with a note under it; Nested holds a sticky one level
  // down; a sticky sits in Plan itself.
  return boardOf([
    block({ id: "plan", kind: "frame", title: names.plan, w: 1200, h: 800, clip: true }),
    block({
      id: "cover",
      kind: "frame",
      title: names.cover,
      x: 40,
      y: 40,
      w: 500,
      h: 300,
      parent: "plan",
      contentHidden: true,
      preset: "ratio_16_9",
    }),
    block({ id: "secret", kind: "note", text: "Behind the cover", parent: "cover", x: 60, y: 60 }),
    block({ id: "inside", kind: "sticky", text: "Inside the clip", parent: "plan", x: 600, y: 60 }),
    block({
      id: "nested",
      kind: "frame",
      title: names.nested,
      x: 600,
      y: 400,
      w: 400,
      h: 300,
      parent: "plan",
    }),
    block({ id: "deep", kind: "sticky", text: "Deep inside", parent: "nested", x: 620, y: 420 }),
  ], "Frames");
}

const NAMES = { plan: "Plan", cover: "Cover", nested: "Nested" };

/**
 * One exported group node of the JSON Canvas file, by the id the export gives it.
 */
type Node = { id: string; type: string; label?: string; notoriousFrame?: Record<string, unknown> };

Deno.test("frame export fixture: JSON Canvas keeps each frame's name, cover, clip and nesting", () => {
  const [file] = exportBoard(fixture(NAMES), "canvas");
  assert(file !== undefined);
  assertEquals(jsonCanvasProblem(file.text), null);
  const nodes: Node[] = JSON.parse(file.text).nodes;
  const groups = nodes.filter((node) => node.type === "group");
  assertEquals(groups.map((node) => node.id).sort(), ["cover", "nested", "plan"]);
  const byId = new Map(groups.map((node) => [node.id, node]));
  assertEquals(byId.get("plan")?.label, "Plan");
  assertEquals(byId.get("plan")?.notoriousFrame, { clip: true });
  assertEquals(byId.get("cover")?.notoriousFrame, {
    preset: "ratio_16_9",
    contentHidden: true,
  });
  // A frame that clips nothing and hides nothing writes no format at all.
  assertEquals(Object.hasOwn(byId.get("nested") ?? {}, "notoriousFrame"), false);
  // What the cover hides and the clip would cut is written whole, each block once.
  const ids = nodes.map((node) => node.id);
  for (const id of ["secret", "inside", "deep"]) {
    assertEquals(ids.filter((one) => one === id).length, 1, id);
  }
  assertEquals(new Set(ids).size, ids.length, "every node once");
});

Deno.test("frame export fixture: CSV lists every frame by name, and every block a cover hides", () => {
  const files = exportBoard(fixture(NAMES), "csv");
  const frames = files.find((file) => file.name === "Frames.csv");
  assert(frames !== undefined, files.map((file) => file.name).join());
  for (const name of ["Plan", "Cover", "Nested"]) assert(frames.text.includes(`"${name}"`), name);
  const all = files.map((file) => file.text).join("\n");
  for (const text of ["Behind the cover", "Inside the clip", "Deep inside"]) {
    assert(all.includes(text), text);
  }
});

Deno.test("frame export fixture: Markdown writes what a cover hides", () => {
  const files = exportBoard(fixture(NAMES), "markdown");
  const all = files.map((file) => file.text).join("\n");
  for (const text of ["Behind the cover", "Inside the clip", "Deep inside"]) {
    assert(all.includes(text), text);
  }
});

Deno.test("hostile: frame names that are prototype words or script are written as text, once each", () => {
  for (const word of [...PROTOTYPE_WORDS, "<script>x</script>", "=cmd|' /C calc'!A0"]) {
    const board = fixture({ plan: word, cover: `${word} 2`, nested: `${word} 3` });
    const [canvas] = exportBoard(board, "canvas");
    assertEquals(jsonCanvasProblem(canvas?.text ?? ""), null, word);
    const nodes: Node[] = JSON.parse(canvas?.text ?? "{}").nodes;
    assertEquals(nodes.find((node) => node.id === "plan")?.label, word);
    const frames = exportBoard(board, "csv").find((file) => file.name === "Frames.csv");
    // A formula in a name is made text, never left to run in a spreadsheet.
    assert(frames !== undefined && !/(^|,)"[=+@-]/.test(frames.text), word);
  }
  assertEquals(Object.hasOwn(Object.prototype, "label"), false);
});
