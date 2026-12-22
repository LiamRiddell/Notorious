/**
 * @module
 * Tests for the scripts the board switch run (#1443) runs in the app's page, run here against
 * Deno's own User Timing: the arm script keeps the next press and release once, and the read
 * script answers nothing until the first frame of the board asked for was marked after the
 * press, then times it from the release, or from the press when the open began before the
 * release. A board id that is script-shaped or a prototype name is read as text and never run.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ARM_SCRIPT, readScript } from "../../smoke/switchSteps.ts";

/**
 * How many scripts were run, so each is a module of its own rather than one Deno ran before.
 */
let runs = 0;

/**
 * Runs one page script here, as `Runtime.evaluate` would in the page, and answers its value.
 */
async function run(script: string): Promise<unknown> {
  runs += 1;
  const source = `export default ${script};\n// run ${runs}\n`;
  const loaded: unknown = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  return Reflect.get(Object(loaded), "default");
}

/**
 * Forgets the arm and every mark of an open.
 */
function clear(): void {
  Reflect.deleteProperty(globalThis, "notoriousSwitchProbe");
  for (const step of ["begin", "scene", "snapshot", "first.blocks", "first.frame", "loaded"]) {
    performance.clearMarks(`notorious.board.open.${step}`);
  }
}

/**
 * Marks one step of an open at `at` ms on the page's clock, with `detail`.
 */
function mark(step: string, at: number, detail?: string): void {
  performance.mark(`notorious.board.open.${step}`, { startTime: at, detail });
}

/**
 * Arms the probe as if the press came at `down` and the release at `up`.
 */
function armed(down: number | null, up: number | null): void {
  Reflect.set(globalThis, "notoriousSwitchProbe", { down, up });
}

/**
 * The fields of a reading.
 */
function field(value: unknown, name: string): unknown {
  return Reflect.get(Object(present(value, "a reading")), name);
}

Deno.test("switch steps: nothing is read before the press, the release or the frame", async () => {
  clear();
  assertEquals(await run(readScript("board-b")), null, "not armed");
  armed(1_000, null);
  assertEquals(await run(readScript("board-b")), null, "not released");
  armed(1_000, 1_010);
  assertEquals(await run(readScript("board-b")), null, "no frame marked");
  mark("first.frame", 1_090, "board-a");
  assertEquals(await run(readScript("board-b")), null, "the other board's frame");
  mark("first.frame", 990, "board-b");
  assertEquals(await run(readScript("board-b")), null, "a frame from before the press");
  clear();
});

Deno.test("switch steps: a switch is timed from the release to its first frame", async () => {
  clear();
  armed(1_000, 1_010);
  mark("begin", 1_016);
  mark("scene", 1_028);
  mark("snapshot", 1_045);
  mark("first.blocks", 1_050);
  mark("first.frame", 1_066, "board-b");
  const reading = await run(readScript("board-b"));
  assertEquals(field(reading, "firstFrame"), 56);
  assertEquals(field(reading, "begin"), 6);
  assertEquals(field(reading, "snapshot"), 35);
  assertEquals(field(reading, "firstBlocks"), 40);
  assertEquals(field(reading, "loaded"), null, "not loaded yet");
  mark("loaded", 1_080);
  assertEquals(field(await run(readScript("board-b")), "loaded"), 70);
  clear();
});

Deno.test("switch steps: an open begun before the release is timed from the press", async () => {
  clear();
  armed(1_000, 1_030);
  mark("begin", 1_004);
  mark("first.frame", 1_066, "board-b");
  assertEquals(field(await run(readScript("board-b")), "firstFrame"), 66);
  clear();
});

Deno.test("switch steps: a step marked before the press is not this switch's", async () => {
  clear();
  armed(1_000, 1_010);
  mark("snapshot", 900);
  mark("first.frame", 1_066, "board-b");
  assertEquals(field(await run(readScript("board-b")), "snapshot"), null);
  clear();
});

Deno.test("switch steps: the arm keeps the next press and release once", async () => {
  clear();
  assertEquals(await run(ARM_SCRIPT), true);
  const probe = Reflect.get(globalThis, "notoriousSwitchProbe");
  assertEquals(field(probe, "down"), null);
  dispatchEvent(new Event("pointerdown"));
  dispatchEvent(new Event("pointerup"));
  assertEquals(typeof field(probe, "down"), "number");
  assertEquals(typeof field(probe, "up"), "number");
  // A second press is not this switch's: the listeners went with the first.
  Reflect.set(Object(probe), "down", 42);
  dispatchEvent(new Event("pointerdown"));
  assertEquals(field(probe, "down"), 42);
  clear();
});

Deno.test("switch steps: hostile: a board id is read as text and never run", async () => {
  clear();
  armed(1_000, 1_010);
  const hostile = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    '"); globalThis.ran = true; ("',
    "</script><script>globalThis.ran = true</script>",
    "${globalThis.ran = true}",
  ];
  for (const board of hostile) {
    mark("first.frame", 1_050, board);
    const reading = await run(readScript(board));
    assertEquals(field(reading, "firstFrame"), 40, JSON.stringify(board).slice(0, 40));
    assertEquals(await run(readScript(`${board}x`)), null, "only the same id");
  }
  assert(!Reflect.has(globalThis, "ran"), "nothing in an id ran");
  clear();
});
