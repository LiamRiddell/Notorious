/**
 * @module
 * Tests for the name chip a person's or an agent's mark carries (#1809) and an agent's breath:
 * the chip's width with and without the agent mark, hostile names, and the breath held to 0.5 to
 * 1 whatever the clock or the period.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, TEXT_EDGES } from "#test-kit";
import { NAME_PILL, namePillWidth } from "../src/namePills.ts";
import { agentBreath } from "../src/selectionFrame.ts";
import { FALLBACK_OVERLAY } from "../src/sceneThemeFallback.ts";

/**
 * A right to left override, the pop that ends it, and a zero width space, by their codes.
 */
const BIDI_OVERRIDE = String.fromCharCode(0x202e);
const BIDI_POP = String.fromCharCode(0x202c);
const ZERO_WIDTH = String.fromCharCode(0x200b);

Deno.test("name pills: an agent's chip is wider by its mark and the gap after it", () => {
  const person = namePillWidth("Scout", "sans-serif", false);
  const agent = namePillWidth("Scout", "sans-serif", true);
  assertEquals(agent - person, NAME_PILL.mark + NAME_PILL.gap);
  assert(person > NAME_PILL.padding * 2, "the text has room");
  assertEquals(namePillWidth("", "sans-serif", false), NAME_PILL.padding * 2);
});

Deno.test("name pills: hostile names give a finite width", () => {
  for (const name of [...TEXT_EDGES, `${BIDI_OVERRIDE}evil${BIDI_POP}`, ZERO_WIDTH.repeat(500)]) {
    const width = namePillWidth(name, "sans-serif", true);
    assert(
      Number.isFinite(width) && width >= NAME_PILL.padding * 2,
      JSON.stringify(name.slice(0, 20)),
    );
  }
});

Deno.test("name pills: the chip is the kit's block chip, 20 tall in 13 px type", () => {
  assertEquals([NAME_PILL.height, NAME_PILL.text, NAME_PILL.padding], [20, 13, 8]);
});

Deno.test("agent breath: 1 at the start, 0.5 halfway, back to 1, over duration-breath", () => {
  const period = FALLBACK_OVERLAY.breathMs;
  assertEquals(period, 1300);
  assertAlmostEquals(agentBreath(0, period), 1, 1e-9);
  assertAlmostEquals(agentBreath(period / 2, period), 0.5, 1e-9);
  assertAlmostEquals(agentBreath(period, period), 1, 1e-9);
  assertAlmostEquals(agentBreath(-period / 2, period), 0.5, 1e-9, "a clock before zero");
});

Deno.test("agent breath: hostile clocks and periods stay between 0.5 and 1", () => {
  for (const now of NUMERIC_EDGES) {
    for (const period of NUMERIC_EDGES) {
      const breath = agentBreath(now, period);
      assert(Number.isFinite(breath) && breath >= 0.5 && breath <= 1, `${now}, ${period}`);
    }
  }
});
