/**
 * @module
 * The words an undo or a redo leaves the person with (#196), and whether the blocks it changed
 * show on screen: ordinary, boundary and hostile inputs.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  anyOnScreen,
  flashAgentEdit,
  flashChanged,
  freshFlashes,
  keptText,
  MAXIMUM_REMEMBERED_FLASHES,
  offScreenText,
  refusalText,
  showStep,
  type StepHost,
} from "../src/historyStep.ts";

const SCREEN = { width: 800, height: 600 };
const ORIGIN = { x: 0, y: 0, zoom: 1 };

Deno.test("history step: a refusal reads as a sentence", () => {
  assertEquals(refusalText("nothing to undo"), "Nothing to undo");
  assertEquals(
    refusalText("can't redo: Cy removed that block"),
    "Can't redo: Cy removed that block",
  );
  assertEquals(refusalText("Already a sentence"), "Already a sentence");
  assertEquals(refusalText(""), "");
  assertEquals(refusalText("ä"), "Ä");
  const face = `${String.fromCodePoint(0x1F600)} smile`;
  assertEquals(refusalText(face), face, "a character with no upper case is kept");
  assertEquals(refusalText("<script>x</script>"), "<script>x</script>");
});

Deno.test("history step: the later changes kept are named once each", () => {
  assertEquals(keptText([]), null);
  assertEquals(keptText(["Cy"]), "Kept Cy's later change");
  assertEquals(keptText(["Cy", "Cy"]), "Kept Cy's later change");
  assertEquals(keptText([null]), "Kept someone else's later change");
  assertEquals(keptText(["Cy", "Scout"]), "Kept Cy's and Scout's later changes");
  assertEquals(keptText(["Cy", "Bo", "Scout"]), "Kept Cy's, Bo's and Scout's later changes");
  assertEquals(keptText([null, null]), "Kept someone else's later change");
});

Deno.test("history step: hostile names are text, prototype names included", () => {
  assertEquals(keptText(["__proto__"]), "Kept __proto__'s later change");
  assertEquals(keptText(["<b>x</b>"]), "Kept <b>x</b>'s later change");
  assertEquals(
    keptText(["Аna", "Ana"]),
    "Kept Аna's and Ana's later changes",
    "look-alikes differ",
  );
});

Deno.test("history step: an off-screen step counts its items", () => {
  assertEquals(offScreenText("undo", 1), "Undid a change to 1 item, off screen");
  assertEquals(offScreenText("redo", 3), "Redid a change to 3 items, off screen");
  assertEquals(offScreenText("undo", 10_000), "Undid a change to 10000 items, off screen");
});

Deno.test("history step: a block on, beside or partly on the screen", () => {
  const at = (x: number, y: number) => [{ x, y, w: 100, h: 100 }];
  assertEquals(anyOnScreen(at(10, 10), ORIGIN, SCREEN), true);
  assertEquals(anyOnScreen(at(-50, -50), ORIGIN, SCREEN), true, "a corner on screen");
  assertEquals(anyOnScreen(at(-100, 0), ORIGIN, SCREEN), false, "touching the left edge");
  assertEquals(anyOnScreen(at(800, 0), ORIGIN, SCREEN), false, "touching the right edge");
  assertEquals(anyOnScreen(at(0, 600), ORIGIN, SCREEN), false);
  assertEquals(anyOnScreen([], ORIGIN, SCREEN), false);
  assertEquals(anyOnScreen([...at(5_000, 0), ...at(10, 10)], ORIGIN, SCREEN), true);
});

Deno.test("history step: the camera's place and zoom decide what shows", () => {
  const block = [{ x: 1_000, y: 1_000, w: 100, h: 100 }];
  assertEquals(anyOnScreen(block, ORIGIN, SCREEN), false);
  assertEquals(anyOnScreen(block, { x: 900, y: 900, zoom: 1 }, SCREEN), true);
  assertEquals(anyOnScreen(block, { x: 0, y: 0, zoom: 0.5 }, SCREEN), true, "zoomed out");
  assertEquals(anyOnScreen(block, { x: 0, y: 0, zoom: 4 }, SCREEN), false, "zoomed in");
});

Deno.test("history step: hostile: a rectangle that is not finite never shows", () => {
  for (const bad of [NaN, Infinity, -Infinity]) {
    assertEquals(anyOnScreen([{ x: bad, y: 0, w: 10, h: 10 }], ORIGIN, SCREEN), false);
    assertEquals(anyOnScreen([{ x: 0, y: 0, w: bad, h: 10 }], ORIGIN, SCREEN), false);
  }
  assertEquals(
    anyOnScreen([{ x: 10, y: 10, w: 10, h: 10 }], ORIGIN, { width: 0, height: 0 }),
    false,
  );
});

/**
 * A scene that records what it is told to flash.
 */
function flashing() {
  const flashed: (readonly string[])[] = [];
  return { flashed, scene: { flash: (ids: readonly string[]) => void flashed.push(ids) } };
}

Deno.test("flash: the changed blocks flash once, and nothing flashes under reduced motion (§4.11.1)", () => {
  const moving = { reduced: () => false };
  const still = { reduced: () => true };
  const { flashed, scene } = flashing();
  flashChanged(scene, ["a", "b"], moving);
  assertEquals(flashed, [["a", "b"]]);
  flashChanged(scene, ["a", "b"], still);
  assertEquals(flashed.length, 1, "nothing under reduced motion");
});

Deno.test("flash: no ids, or none given, flashes nothing; prototype names are ids (adversarial)", () => {
  const moving = { reduced: () => false };
  const { flashed, scene } = flashing();
  flashChanged(scene, [], moving);
  flashChanged(scene, undefined, moving);
  assertEquals(flashed, []);
  flashChanged(scene, PROTOTYPE_WORDS, moving);
  assertEquals(flashed, [PROTOTYPE_WORDS]);
});

Deno.test("flash: a step flashes the blocks it changed that are on the board, after selecting them", () => {
  const log: string[] = [];
  const host: StepHost = {
    rectOf: (id) => id === "gone" ? undefined : { x: 0, y: 0, w: 10, h: 10 },
    camera: ORIGIN,
    viewport: SCREEN,
    select: (ids) => void log.push(`select ${ids}`),
    reveal: (ids) => void log.push(`reveal ${ids}`),
    flash: (ids) => void log.push(`flash ${ids}`),
    say: () => {},
  };
  showStep(host, "undo", ["a", "gone", "b"], []);
  assertEquals(log, ["select a,b", "flash a,b"]);
  log.length = 0;
  // A step that changed nothing here, or an older core that names none, flashes nothing.
  showStep(host, "undo", ["gone"], []);
  showStep(host, "redo", null, []);
  assertEquals(log, ["select "]);
});

Deno.test("agent flash: an agent's edit flashes once a second per block, and nothing under reduced motion (#1715)", () => {
  const moving = { reduced: () => false };
  const { flashed, scene } = flashing();
  flashAgentEdit(scene, ["a", "b"], 0, moving);
  assertEquals(flashed, [["a", "b"]]);
  // An agent typing into a: the next patch, a moment later, flashes only what is new.
  flashAgentEdit(scene, ["a", "c"], 200, moving);
  assertEquals(flashed, [["a", "b"], ["c"]]);
  flashAgentEdit(scene, ["a"], 400, moving);
  assertEquals(flashed.length, 2, "nothing new, nothing flashed");
  // After the flash's duration the block flashes again.
  flashAgentEdit(scene, ["a"], 1500, moving);
  assertEquals(flashed.at(-1), ["a"]);
  const other = flashing();
  flashAgentEdit(other.scene, ["a"], 0, { reduced: () => true });
  assertEquals(other.flashed, []);
  // Another scene remembers its own flashes.
  const second = flashing();
  flashAgentEdit(second.scene, ["a"], 1500, moving);
  assertEquals(second.flashed, [["a"]]);
});

Deno.test("agent flash: no ids, none given, hostile ids and a flood are handled (adversarial)", () => {
  const moving = { reduced: () => false };
  const { flashed, scene } = flashing();
  flashAgentEdit(scene, [], 0, moving);
  flashAgentEdit(scene, undefined, 0, moving);
  assertEquals(flashed, []);
  flashAgentEdit(scene, PROTOTYPE_WORDS, 0, moving);
  assertEquals(flashed, [PROTOTYPE_WORDS]);
  // A flood of ids never grows the memory past its bound.
  const recent = new Map<string, number>();
  const ids = Array.from({ length: MAXIMUM_REMEMBERED_FLASHES + 50 }, (_, at) => `b${at}`);
  assertEquals(freshFlashes(recent, ids, 0).length, ids.length);
  freshFlashes(recent, ["next"], 1);
  assertEquals(recent.size, 1, "past the bound the memory starts again");
  // A clock that runs backward never hides a block for good.
  assertEquals(freshFlashes(new Map([["a", 5000]]), ["a"], 0, 1000), ["a"]);
});
