import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { ContrastPolicy, MotionPolicy } from "@notorious/ui/motion";
import { applyMoreContrast, applyReduceMotion } from "../src/appearancePreferences.ts";
import { motionChoice } from "../src/settingsScreen.tsx";

/**
 * A policy over a system that asks for reduced motion when `system` is true, and its root.
 */
function policyOver(system: boolean): { policy: MotionPolicy; marked: () => boolean } {
  let mark = false;
  const policy = new MotionPolicy({
    query: { matches: system, addEventListener: () => {}, removeEventListener: () => {} },
    root: {
      toggleAttribute: (_name, force) => {
        mark = force;
        return force;
      },
    },
  });
  return { policy, marked: () => mark };
}

Deno.test("Reduce motion: the kept setting reaches the policy and its mark on the root", () => {
  const { policy, marked } = policyOver(false);
  applyReduceMotion("on", policy);
  assert(policy.reduced() && marked());
  applyReduceMotion("off", policy);
  assert(!policy.reduced() && !marked());
  const system = policyOver(true);
  applyReduceMotion("system", system.policy);
  assert(system.policy.reduced(), "System follows the system");
  applyReduceMotion("off", system.policy);
  assert(!system.policy.reduced(), "Off wins over the system");
});

Deno.test("Reduce motion: hostile: a kept value that is no choice follows the system", async () => {
  await expectPrototypeUntouched(() => {
    for (const kept of [...VALUE_EDGES, ...PROTOTYPE_WORDS, "ON", "reduce", undefined]) {
      const { policy } = policyOver(true);
      applyReduceMotion("off", policy);
      applyReduceMotion(kept, policy);
      assertEquals(policy.choice(), "system", String(typeof kept));
      assert(policy.reduced());
    }
  });
});

Deno.test("Reduce motion: the segmented control's value reads as a choice", () => {
  assertEquals(motionChoice("on"), "on");
  assertEquals(motionChoice("off"), "off");
  for (const value of ["system", "", "On", "constructor", "on "]) {
    assertEquals(motionChoice(value), "system", value);
  }
});

/**
 * A contrast policy over a system that asks for more contrast when `system` is true, and its root.
 */
function contrastOver(system: boolean): { policy: ContrastPolicy; marked: () => boolean } {
  let mark = false;
  const policy = new ContrastPolicy({
    query: { matches: system, addEventListener: () => {}, removeEventListener: () => {} },
    root: {
      toggleAttribute: (_name, force) => {
        mark = force;
        return force;
      },
    },
  });
  return { policy, marked: () => mark };
}

Deno.test("More contrast: the kept setting reaches the policy and its mark on the root (#2964)", () => {
  const { policy, marked } = contrastOver(false);
  applyMoreContrast("on", policy);
  assert(policy.more() && marked());
  applyMoreContrast("off", policy);
  assert(!policy.more() && !marked());
  // Off still follows a system that asks.
  const system = contrastOver(true);
  applyMoreContrast("off", system.policy);
  assert(system.policy.more() && system.marked());
});

Deno.test("More contrast: a kept value that is missing or no choice reads as off, never throws", async () => {
  await expectPrototypeUntouched(() => {
    for (const kept of [undefined, null, ...VALUE_EDGES, ...PROTOTYPE_WORDS, "ON", "yes", "оn"]) {
      const { policy, marked } = contrastOver(false);
      policy.choose("on");
      applyMoreContrast(kept, policy);
      assert(!policy.more() && !marked(), typeof kept);
    }
  });
});
