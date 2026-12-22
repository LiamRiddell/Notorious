import { assertEquals } from "@std/assert";
import { pickableOf, type PickTarget } from "../overlay/pick.ts";

/**
 * A stand-in for an element: its tag, and the nearest ancestor each selector finds.
 */
interface Fake extends PickTarget<Fake> {
  readonly tagName: string;
}

function element(
  tagName: string,
  found: { control?: Fake | null; slot?: Fake | null } = {},
): Fake {
  return {
    tagName: tagName.toUpperCase(),
    closest: (selector: string) =>
      selector.includes("button") ? (found.control ?? null) : (found.slot ?? null),
  };
}

Deno.test("pickableOf: the label or icon inside a control means the control", () => {
  const button = element("button");
  assertEquals(pickableOf(element("span", { control: button })), button);
  assertEquals(pickableOf(element("svg", { control: button })), button);
  assertEquals(pickableOf(element("path", { control: button })), button);
});

Deno.test("pickableOf: a part of a kit component with no control means the component's root", () => {
  const root = element("div");
  assertEquals(pickableOf(element("span", { slot: root })), root);
});

Deno.test("pickableOf: anything else, and a part with nothing around it, means itself", () => {
  const heading = element("h2", { control: element("a") });
  assertEquals(pickableOf(heading), heading, "a heading in a link stays the heading");
  const alone = element("span");
  assertEquals(pickableOf(alone), alone);
  const canvas = element("canvas", { control: element("button") });
  assertEquals(pickableOf(canvas), canvas);
  // Script-shaped or prototype-named tags are only compared as text.
  for (const tag of ["__proto__", "constructor", "toString", "SCRIPT"]) {
    const hostile = element(tag, { control: element("button") });
    assertEquals(pickableOf(hostile), hostile);
  }
});
