/**
 * Which tags the runner honors (#4159). Any other would be how a scenario is passed over.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { tagRefusalOf } from "../tags.ts";

Deno.test("tags: every tag but the three is refused, and a held one until it can run", () => {
  assertEquals(tagRefusalOf("@window"), null);
  assertEquals(tagRefusalOf("@both-themes"), null);
  const held = tagRefusalOf("@held:connectors.insertBlock") ?? "";
  assert(held.includes("@held:connectors.insertBlock, which the runner cannot run yet"), held);
  for (
    const tag of [
      "@crash",
      "@skip",
      "@windows",
      "@Window",
      "@both-theme",
      "@held",
      "@held:",
      "@upheld:x",
      "@w\u0456ndow",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const said = tagRefusalOf(tag) ?? "";
    assert(said.includes(`${tag}, and the only tags are @window, @both-themes and`), said);
  }
});
