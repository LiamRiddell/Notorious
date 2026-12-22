/**
 * @module
 * The Mind map built-in template while mind maps are held back (ADR-0549): `vault.template.list`
 * leaves it out, `vault.template.read` and the copy refuse it as `feature.unreleased`, the other
 * built-ins are untouched, and with the feature on all of it is back. Hostile: a look-alike or
 * prototype name is no held template and gets the ordinary answer.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { InvalidOperationError } from "@notorious/validation/errors";
import { copyBuiltInTemplate, listTemplates, readAnyTemplate } from "../src/templates.ts";

const HELD = (feature: string) => feature !== "connectors.mindMap";
const OPEN = () => true;
const NO_TEMPLATES = { templates: [] };

Deno.test("held, the list leaves out the Mind map template and keeps the others", () => {
  const held = listTemplates(NO_TEMPLATES, HELD).builtIn.map((built) => built.id);
  const open = listTemplates(NO_TEMPLATES, OPEN).builtIn.map((built) => built.id);
  assert(open.includes("builtin-mind-map"));
  assert(!held.includes("builtin-mind-map"));
  assertEquals(held, open.filter((id) => id !== "builtin-mind-map"));
});

Deno.test("held, reading or copying the Mind map template is refused as feature.unreleased", async () => {
  const read = await assertRejects(
    () => readAnyTemplate({ readTemplate: () => Promise.resolve("") }, "builtin-mind-map", HELD),
    InvalidOperationError,
  );
  assertEquals(read.code, "feature.unreleased");
  const copy = await assertRejects(
    () =>
      copyBuiltInTemplate(
        { addTemplate: () => Promise.resolve([]) },
        "builtin-mind-map",
        null,
        () => "t",
        HELD,
      ),
    InvalidOperationError,
  );
  assertEquals(copy.code, "feature.unreleased");
});

Deno.test("with the feature on, the Mind map template reads as before, and others always do", async () => {
  const thread = { readTemplate: () => Promise.resolve("") };
  assert((await readAnyTemplate(thread, "builtin-mind-map", OPEN)).includes("mapRoot"));
  assert((await readAnyTemplate(thread, "builtin-kanban", HELD)).length > 2);
});

Deno.test("hostile: look-alike and prototype names are not the held template", async () => {
  for (
    const name of [
      "builtin-mind-map ",
      "BUILTIN-MIND-MAP",
      "builtin-mind-map\u200b",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const thread = { readTemplate: () => Promise.resolve("from the vault") };
    assertEquals(await readAnyTemplate(thread, name, HELD), "from the vault");
  }
});

const EXAMPLES_HELD = (feature: string) => feature !== "templates.examples";
const BUILT_INS = [
  "builtin-brainstorm",
  "builtin-retrospective",
  "builtin-kanban",
  "builtin-flowchart",
  "builtin-mind-map",
];

Deno.test("examples held (ADR-0564), the list leaves out every built-in and keeps the vault's own", () => {
  const own = { id: "t1", name: "Mine", description: "", blocks: 1 };
  const held = listTemplates({ templates: [own] }, EXAMPLES_HELD);
  assertEquals(held.builtIn, []);
  assertEquals(held.templates, [own]);
  assertEquals(listTemplates(NO_TEMPLATES, OPEN).builtIn.map((built) => built.id), BUILT_INS);
});

Deno.test("examples held, reading or copying any built-in is refused as feature.unreleased", async () => {
  for (const id of BUILT_INS) {
    const read = await assertRejects(
      () => readAnyTemplate({ readTemplate: () => Promise.resolve("") }, id, EXAMPLES_HELD),
      InvalidOperationError,
    );
    assertEquals(read.code, "feature.unreleased", id);
    const copy = await assertRejects(
      () =>
        copyBuiltInTemplate(
          { addTemplate: () => Promise.resolve([]) },
          id,
          null,
          () => "t",
          EXAMPLES_HELD,
        ),
      InvalidOperationError,
    );
    assertEquals(copy.code, "feature.unreleased", id);
  }
});

Deno.test("examples held, a template of the vault is still read and look-alike names are the vault's", async () => {
  for (const name of ["t1", "builtin-kanban ", "BUILTIN-KANBAN", ...PROTOTYPE_WORDS]) {
    const thread = { readTemplate: () => Promise.resolve("from the vault") };
    assertEquals(await readAnyTemplate(thread, name, EXAMPLES_HELD), "from the vault");
  }
});
