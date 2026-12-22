/// <reference lib="dom" />
import { assertEquals } from "@std/assert";
import { livePropsOf } from "../overlay/describe.ts";

Deno.test("livePropsOf: only the props that choose a look are kept, as short words", () => {
  // The input mixes props that choose a look with text, handlers, objects and oversize values.
  const props = livePropsOf({
    memoizedProps: {
      variant: "outline",
      size: "sm",
      disabled: true,
      count: 3,
      icon: "check",
      children: "Save the board for Acme Corp",
      value: "secret vault text",
      label: "Private",
      onClick: () => {},
      style: { color: "red" },
      "aria-label": "Save",
      dangerouslySetInnerHTML: { __html: "<b>x</b>" },
      tone: "x".repeat(40),
      html: "<b>bold</b>",
      broken: Number.NaN,
      sym: Symbol("s"),
    },
  });
  assertEquals(props, {
    variant: "outline",
    size: "sm",
    disabled: "true",
    count: "3",
    icon: "check",
  });
});

Deno.test("livePropsOf: nothing, a primitive, an array and hostile names give nothing unsafe", () => {
  assertEquals(livePropsOf({}), undefined);
  assertEquals(livePropsOf({ memoizedProps: null }), undefined);
  assertEquals(livePropsOf({ memoizedProps: "text" }), undefined);
  assertEquals(livePropsOf({ memoizedProps: { children: "only words" } }), undefined);
  const hostile = JSON.parse('{"__proto__": "x", "constructor": "y", "a b": "z", "variant": "ok"}');
  assertEquals(livePropsOf({ memoizedProps: hostile }), { constructor: "y", variant: "ok" });
});

Deno.test("livePropsOf: at most sixteen props are kept", () => {
  const many: Record<string, string> = {};
  for (let index = 0; index < 40; index++) many[`prop${index}`] = "on";
  assertEquals(Object.keys(livePropsOf({ memoizedProps: many }) ?? {}).length, 16);
});
