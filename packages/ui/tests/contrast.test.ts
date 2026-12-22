import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  ContrastPolicy,
  isMoreContrast,
  MORE_CONTRAST_ATTRIBUTE,
  MORE_CONTRAST_CHOICES,
  type MotionRoot,
  type SystemMotionQuery,
} from "../motion.ts";

/**
 * A system query whose answer a test changes, telling its listeners as `matchMedia` does.
 */
class FakeQuery implements SystemMotionQuery {
  matches: boolean;
  readonly listeners = new Set<() => void>();
  constructor(matches: boolean) {
    this.matches = matches;
  }
  addEventListener(_type: "change", listener: () => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "change", listener: () => void): void {
    this.listeners.delete(listener);
  }
  change(matches: boolean): void {
    this.matches = matches;
    for (const listener of this.listeners) listener();
  }
}

/**
 * A root that remembers whether it carries the attribute.
 */
class FakeRoot implements MotionRoot {
  readonly marked = new Set<string>();
  toggleAttribute(name: string, force: boolean): boolean {
    if (force) this.marked.add(name);
    else this.marked.delete(name);
    return force;
  }
}

Deno.test("contrast policy: off follows the system, and the root is marked while more contrast is in force", () => {
  const query = new FakeQuery(false);
  const root = new FakeRoot();
  const policy = new ContrastPolicy({ query, root });
  assertEquals([policy.more(), policy.choice(), root.marked.has(MORE_CONTRAST_ATTRIBUTE)], [
    false,
    "off",
    false,
  ]);
  query.change(true);
  assertEquals([policy.more(), root.marked.has(MORE_CONTRAST_ATTRIBUTE)], [true, true]);
  query.change(false);
  assertEquals([policy.more(), root.marked.has(MORE_CONTRAST_ATTRIBUTE)], [false, false]);
  // A page that starts with the system asking is marked at once.
  const asking = new FakeRoot();
  assertEquals(new ContrastPolicy({ query: new FakeQuery(true), root: asking }).more(), true);
  assert(asking.marked.has(MORE_CONTRAST_ATTRIBUTE));
});

Deno.test("contrast policy: on is more contrast whatever the system says, and off goes back to the system", () => {
  const query = new FakeQuery(false);
  const root = new FakeRoot();
  const policy = new ContrastPolicy({ query, root });
  policy.choose("on");
  assertEquals([policy.more(), policy.choice(), root.marked.has(MORE_CONTRAST_ATTRIBUTE)], [
    true,
    "on",
    true,
  ]);
  // The system turning it on and off changes nothing while the setting is on.
  query.change(true);
  query.change(false);
  assertEquals(policy.more(), true);
  policy.choose("off");
  assertEquals([policy.more(), root.marked.has(MORE_CONTRAST_ATTRIBUTE)], [false, false]);
  // Off with the system asking is still more contrast: the setting never lowers the system's.
  query.change(true);
  policy.choose("on");
  policy.choose("off");
  assertEquals(policy.more(), true);
});

Deno.test("contrast policy: listeners hear of a change once, never of a choice that changes nothing, and stop when told", () => {
  const policy = new ContrastPolicy({ query: new FakeQuery(false), root: new FakeRoot() });
  let heard = 0;
  const stop = policy.subscribe(() => heard++);
  policy.choose("off");
  assertEquals(heard, 0);
  policy.choose("on");
  policy.choose("on");
  assertEquals(heard, 1);
  policy.choose("off");
  assertEquals(heard, 2);
  stop();
  policy.choose("on");
  assertEquals(heard, 2);
});

Deno.test("contrast policy: a page with no system query and no root still answers", () => {
  const policy = new ContrastPolicy({ query: null, root: null });
  assertEquals(policy.more(), false);
  policy.choose("on");
  assertEquals(policy.more(), true);
});

Deno.test("contrast policy: hostile choices are refused by name and change nothing", () => {
  const policy = new ContrastPolicy({ query: new FakeQuery(false), root: new FakeRoot() });
  policy.choose("on");
  const hostile = [...VALUE_EDGES, ...PROTOTYPE_WORDS, "ON", "On", "оn", "true", "system", ""];
  for (const choice of hostile) {
    assertThrows(() => policy.choose(choice), Error, "off or on");
    assertEquals(isMoreContrast(choice), false);
  }
  assertEquals([policy.choice(), policy.more()], ["on", true]);
  assertEquals(MORE_CONTRAST_CHOICES, ["off", "on"]);
});
