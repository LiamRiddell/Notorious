/**
 * @module
 * The icon rule's pieces in the kit (ADR-0473): the one line weight, the five sizes, the fill
 * form as the only other drawing, and the marks the base library draws going through the same
 * adapter as every other icon.
 */
import { assert, assertEquals, assertNotEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  hasIcon,
  ICON_BOX,
  ICON_LINE,
  ICON_LINE_SHARE,
  ICON_SIZES,
  ICON_SOURCE,
  iconLineWidth,
  iconSvg,
  SCALE,
} from "../module.ts";
import { Icon } from "../react.ts";
import { CheckIcon, ChevronRightIcon, CircleIcon, XIcon } from "../src/react/baseIcons.tsx";
import { ICON_MAP } from "../src/iconMap.ts";

Deno.test("icon rule: the line is a sixteenth of the box, as Phosphor regular draws it", () => {
  assertEquals(SCALE["scale-icon-line"], 0.0625);
  assertEquals(ICON_LINE_SHARE, 0.0625);
  assertEquals(ICON_LINE, 60);
  assertEquals(ICON_LINE, ICON_BOX / 16);
  assertEquals(iconLineWidth(24), 1.5);
  assertEquals(iconLineWidth(20), 1.25);
  assertEquals(iconLineWidth(16), 1);
  assertEquals(iconLineWidth(14), 0.88);
});

Deno.test("icon rule: the set draws one weight at rest and the fill form when active", () => {
  assertEquals(ICON_SOURCE.rest, "regular");
  assertEquals(ICON_SOURCE.active, "fill");
  // The checkbox's two marks are the only drawings at another weight.
  const bold = Object.entries(ICON_MAP).filter(([, key]) => key.includes("@"));
  assertEquals(bold.map(([name]) => name).sort(), ["check-mark", "indeterminate-mark"]);
  assertNotEquals(iconSvg({ name: "star" }), iconSvg({ name: "star", filled: true }));
});

Deno.test("icon rule: the five sizes are 14, 16, 18, 20 and 24, and an icon draws at one of them", () => {
  assertEquals({ ...ICON_SIZES }, { xs: 14, sm: 16, md: 18, lg: 20, xl: 24 });
  for (const name of ["xs", "sm", "md", "lg", "xl"] as const) {
    const html = renderToStaticMarkup(<Icon name="search" size={name} />);
    assertStringIncludes(html, `width="${ICON_SIZES[name]}"`);
    assertStringIncludes(html, `size-[var(--icon-${name})]`);
  }
});

Deno.test("icon rule: the React Icon takes filled, and a class that cannot change its size", () => {
  const filled = renderToStaticMarkup(<Icon name="star" size="sm" filled />);
  assertStringIncludes(filled, `data-filled="true"`);
  assert(!renderToStaticMarkup(<Icon name="star" size="sm" />).includes("data-filled"));
  assertStringIncludes(renderToStaticMarkup(<Icon name="star" className="ml-auto" />), "ml-auto");
});

Deno.test("icon rule: the base library's marks are the kit's own drawings, at token sizes", () => {
  for (const name of ["check", "chevron-right", "dot", "x"]) assert(hasIcon(name), name);
  const marks = [
    [CheckIcon, "check", 16],
    [ChevronRightIcon, "chevron-right", 16],
    [CircleIcon, "dot", 14],
    [XIcon, "x", 16],
  ] as const;
  for (const [Mark, name, px] of marks) {
    const html = renderToStaticMarkup(<Mark className="ml-auto size-2 fill-current" />);
    assertStringIncludes(html, `data-icon="${name}"`);
    assertStringIncludes(html, `width="${px}"`);
    assertStringIncludes(html, "ml-auto");
    // A size class from the base is dropped: the mark is drawn at its token's size.
    assert(!html.includes("size-2"), name);
  }
});

Deno.test("icon rule: hostile names and classes draw the quiet square, never markup", () => {
  for (const word of PROTOTYPE_WORDS) {
    const html = renderToStaticMarkup(<Icon name={word} size="sm" />);
    assertStringIncludes(html, `data-icon="unknown"`);
  }
  const html = renderToStaticMarkup(<CheckIcon className={`"><script>alert(1)</script>`} />);
  assert(!html.includes("<script>"));
});
