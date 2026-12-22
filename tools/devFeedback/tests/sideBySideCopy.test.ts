import { assertEquals, assertStringIncludes } from "@std/assert";
import { blankTags, COPY_NODE_LIMIT, copyRefusal } from "../overlay/sideBySideCopy.ts";

Deno.test("copyRefusal: the page itself and a huge element are refused in plain words, the rest is copied", () => {
  for (const name of ["html", "body", "head"]) {
    assertStringIncludes(copyRefusal(name, 1) ?? "", "whole page");
  }
  assertEquals(copyRefusal("button", 1), null);
  assertEquals(copyRefusal("div", COPY_NODE_LIMIT), null);
  assertStringIncludes(
    copyRefusal("div", COPY_NODE_LIMIT + 1) ?? "",
    `${COPY_NODE_LIMIT + 1} nodes`,
  );
  // Hostile names are only words here: a prototype name or a look alike is copied like any tag.
  for (const name of ["__proto__", "constructor", "bоdy", "BODY", ""]) {
    assertEquals(copyRefusal(name, 3), null);
  }
});

Deno.test("blankTags: only the tags a copy draws empty are named, once each in a fixed order", () => {
  assertEquals(blankTags(["div", "span", "button"]), []);
  assertEquals(blankTags(["video", "div", "canvas", "canvas"]), ["canvas", "video"]);
  assertEquals(blankTags([]), []);
  assertEquals(blankTags(["IFRAME", "__proto__"]), []);
});
