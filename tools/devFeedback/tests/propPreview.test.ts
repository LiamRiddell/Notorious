import { assertEquals, assertStringIncludes } from "@std/assert";
import {
  planPropPreview,
  type PreviewElement,
  previewNote,
  PropPreview,
} from "../overlay/propPreview.ts";

/**
 * A stand-in element that holds attributes and counts how often each is written.
 */
function fake(attributes: Record<string, string>): PreviewElement & {
  readonly held: Map<string, string>;
  writes: number;
} {
  const held = new Map(Object.entries(attributes));
  const element = {
    held,
    writes: 0,
    getAttribute: (name: string) => held.get(name) ?? null,
    hasAttribute: (name: string) => held.has(name),
    setAttribute: (name: string, value: string) => {
      element.writes += 1;
      held.set(name, value);
    },
  };
  return element;
}

const BUTTON = { "data-slot": "button", "data-variant": "default", "data-size": "default" };
const outline = { component: "Button", prop: "variant", value: "outline" };

Deno.test("planPropPreview: a prop the element carries is worn, with its dashed attribute", () => {
  const plan = planPropPreview(fake(BUTTON), [outline]);
  assertEquals([...plan.shown], [["data-variant", "outline"]]);
  assertEquals(plan.unshown, []);
  const icon = planPropPreview(fake({ "data-icon-size": "md" }), [
    { component: "Button", prop: "iconSize", value: "lg" },
  ]);
  assertEquals([...icon.shown], [["data-icon-size", "lg"]]);
});

Deno.test("planPropPreview: a prop the element lacks stays display only and is named", () => {
  const plan = planPropPreview(fake({ "data-slot": "button" }), [outline]);
  assertEquals(plan.shown.size, 0);
  assertEquals(plan.unshown.map((one) => one.reason), ["attribute"]);
  assertStringIncludes(previewNote(plan.unshown), "Button variant: outline");
  assertStringIncludes(previewNote(plan.unshown), "cannot show");
  assertEquals(previewNote([]), "");
});

Deno.test("planPropPreview: another component's prop is not worn on this element", () => {
  const plan = planPropPreview(fake(BUTTON), [{ component: "Badge", prop: "variant", value: "x" }]);
  assertEquals(plan.unshown.map((one) => one.reason), ["component"]);
  const menu = planPropPreview(fake({ "data-slot": "dropdown-menu", "data-size": "sm" }), [
    { component: "DropdownMenu", prop: "size", value: "lg" },
  ]);
  assertEquals(menu.shown.size, 1);
});

Deno.test("planPropPreview: hostile names and values are refused honestly, never written", () => {
  const element = fake({ ...BUTTON, "data-constructor": "a", "data-__proto__": "a" });
  const hostile = [
    { component: "Button", prop: "constructor", value: "outline" },
    { component: "Button", prop: "__proto__", value: "outline" },
    { component: "Button", prop: "toString", value: "outline" },
    { component: "Button", prop: "Variant", value: "outline" },
    { component: "Button", prop: "variant", value: 'out"line' },
    { component: "Button", prop: "variant", value: "a]b[c" },
    { component: "Button", prop: "variant", value: "two words" },
    { component: "Button", prop: "variant", value: "x".repeat(5_000) },
    { component: "Button", prop: "variant", value: "" },
    { component: "Button", prop: "variant", value: "<b>" },
    { component: "Button", prop: "variant", value: "\u043eutline-\u200b" },
    { component: "Button", prop: "variant", value: "line\nbreak" },
  ];
  const plan = planPropPreview(element, hostile);
  assertEquals(plan.shown.size, 1, "only the plain-word constructor prop passes");
  assertEquals([...plan.shown.keys()], ["data-constructor"]);
  assertEquals(plan.unshown.length, hostile.length - 1);
});

Deno.test("PropPreview: wear keeps the originals and restore puts them back exactly", () => {
  const element = fake(BUTTON);
  const preview = new PropPreview(element);
  preview.wear(planPropPreview(element, [outline]));
  assertEquals(element.held.get("data-variant"), "outline");
  assertEquals(preview.look.original.get("data-variant"), "default");
  assertEquals(preview.look.worn.get("data-variant"), "outline");
  // Another variation sets another prop: the first goes back, the second is worn.
  preview.wear(planPropPreview(element, [{ component: "Button", prop: "size", value: "lg" }]));
  assertEquals(element.held.get("data-variant"), "default");
  assertEquals(element.held.get("data-size"), "lg");
  // Original: nothing worn.
  preview.wear(planPropPreview(element, []));
  assertEquals(element.held.get("data-size"), "default");
  preview.wear(planPropPreview(element, [outline]));
  preview.restore();
  assertEquals(element.held.get("data-variant"), "default");
  assertEquals(preview.look.worn.size, 0);
  // A second restore changes nothing.
  const writes = element.writes;
  preview.restore();
  assertEquals(element.writes, writes);
});

Deno.test("PropPreview: wearing the same value twice keeps the first original", () => {
  const element = fake(BUTTON);
  const preview = new PropPreview(element);
  preview.wear(planPropPreview(element, [outline]));
  preview.wear(planPropPreview(element, [{ ...outline, value: "ghost" }]));
  preview.restore();
  assertEquals(element.held.get("data-variant"), "default");
});

Deno.test("PropPreview: a value the page rewrote while worn is the page's and is left alone", () => {
  const element = fake(BUTTON);
  const preview = new PropPreview(element);
  preview.wear(planPropPreview(element, [outline]));
  element.held.set("data-variant", "destructive");
  preview.restore();
  assertEquals(element.held.get("data-variant"), "destructive");
});

Deno.test("PropPreview: an attribute that vanished is not made up", () => {
  const element = fake(BUTTON);
  const preview = new PropPreview(element);
  const plan = planPropPreview(element, [outline]);
  element.held.delete("data-variant");
  preview.wear(plan);
  assertEquals(element.held.has("data-variant"), false);
  preview.restore();
  assertEquals(element.held.has("data-variant"), false);
});
