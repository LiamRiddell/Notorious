/**
 * @module
 * A vault's templates in its export (#228, ADR-0232): each written once as JSON in `templates` at
 * the export's top, named after the template, made safe and numbered when two read the same; a
 * project or board named `templates` numbered beside the folder; a project's export and a vault
 * with none write none. Hostile: names that would leave the folder, name a device, or are
 * script-shaped; prototype words.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  type ExportBoard,
  exportCollection,
  type ExportTemplate,
  TEMPLATE_FILE_FORMAT,
  templateJson,
  TEMPLATES_FOLDER,
} from "../module.ts";

/**
 * A board with nothing on it, named `name`.
 */
function board(name: string): ExportBoard {
  return { name, blocks: [], connectors: [], results: new Map() };
}

/**
 * A template named `name`, its fragment standing in for a copy's.
 */
function template(name: string, description = ""): ExportTemplate {
  return { name, description, fragment: { format: "notorious.fragment", blocks: [name] } };
}

Deno.test("template export: each template once in templates at the top, as JSON a paste reads", () => {
  const templates = [template("Retro", "Went well"), template("Weekly plan")];
  for (const format of ["canvas", "markdown", "csv"] as const) {
    const files = exportCollection(
      "My vault",
      [{ folders: [], board: board(TEMPLATES_FOLDER) }],
      format,
      undefined,
      [],
      templates,
    );
    const saved = files.filter((file) => file.name.startsWith(`My vault/${TEMPLATES_FOLDER}/`));
    // A board named like the folder is numbered beside it, never written into it.
    assertEquals(saved.map((file) => file.name), [
      "My vault/templates/Retro.json",
      "My vault/templates/Weekly plan.json",
    ], format);
    assertEquals(JSON.parse(saved[0]?.text ?? "null"), {
      format: TEMPLATE_FILE_FORMAT,
      version: 1,
      name: "Retro",
      description: "Went well",
      fragment: { format: "notorious.fragment", blocks: ["Retro"] },
    });
  }
  // A project's export, and a vault with none, write none.
  const project = exportCollection("Japan", [{ folders: [], board: board("Plan") }], "canvas");
  assert(!project.some((file) => file.name.includes(`/${TEMPLATES_FOLDER}/`)));
  assert(templateJson(template("A")).endsWith("}\n"));
});

Deno.test("template export: hostile names stay in the folder, and names that read the same are numbered", async () => {
  const hostile = ["../../etc/passwd", "CON", "..", "<script>alert(1)</script>", "Plan", "plan"];
  const files = exportCollection(
    "V",
    [{ folders: [], board: board("B") }],
    "canvas",
    undefined,
    [],
    hostile.map((name) => template(name)),
  );
  // Every one written, none twice whatever its case, each in the folder and none a device.
  const names = files.filter((file) => file.name.startsWith("V/templates/")).map((file) =>
    file.name.slice("V/templates/".length)
  );
  assertEquals(names.length, hostile.length);
  assertEquals(new Set(names.map((name) => name.toLowerCase())).size, hostile.length);
  for (const name of names) {
    assert(!name.includes("/") && !name.includes("\\") && name.endsWith(".json"), name);
    assert(!/^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name), name);
  }
  await expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS.map((word) => template(word));
    const written = exportCollection("V", [], "canvas", undefined, [], words);
    assertEquals(
      written.filter((file) => file.name.startsWith("V/templates/")).length,
      words.length,
    );
  });
});
