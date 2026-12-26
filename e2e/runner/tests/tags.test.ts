/**
 * Which tags the runner honors (#4159). Any other would be how a scenario is passed over.
 */
import { assert, assertEquals } from "@std/assert";
import { FEATURES, PLUGINS } from "@notorious/plugins";
import { PROTOTYPE_WORDS } from "#test-kit";
import { tagRefusalOf } from "../tags.ts";

Deno.test("tags: every tag but the three is refused", () => {
  assertEquals(tagRefusalOf("@window"), null);
  assertEquals(tagRefusalOf("@both-themes"), null);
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

Deno.test("tags: the id of every feature held back today is honored", () => {
  const held = FEATURES.filter((feature) => feature.release === "unreleased");
  assert(held.length > 0, "No feature is held back, so nothing here is proved");
  for (const { id } of held) assertEquals(tagRefusalOf(`@held:${id}`), null, id);
});

Deno.test("tags: the id of every plugin held back today is honored, and of no other", () => {
  const held = PLUGINS.filter((plugin) => plugin.availability === "unreleased");
  assert(held.length > 0, "No plugin is held back, so nothing here is proved");
  for (const plugin of PLUGINS) {
    const refused = tagRefusalOf(`@held:${plugin.id}`) !== null;
    assertEquals(refused, !held.includes(plugin), plugin.id);
  }
});

Deno.test("tags: a held tag that names nothing held back today is refused", () => {
  for (
    const id of [
      "nobody.knows",
      "Arranging.separate",
      "arranging",
      "arranging.separate ",
      "arranging.separate.more",
      "Layers",
      "layers ",
      "layers.",
      "l\u0430yers",
      "arr\u0430nging.separate",
      "a".repeat(10_000),
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const said = tagRefusalOf(`@held:${id}`) ?? "";
    assert(said.includes(`@held:${id}, and no feature held back in`), said);
    assert(said.includes("packages/plugins/src/featureTable.ts"), said);
    assert(said.includes("packages/plugins/src/pluginTable.ts"), said);
  }
});
