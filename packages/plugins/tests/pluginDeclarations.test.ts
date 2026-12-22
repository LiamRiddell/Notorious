/**
 * Each plugin versioned in its own package (#1717, ADR-0406 §4 and §5): with every package's model
 * entry joined as the app joins them, the table keeps only what is read before composition, and a
 * declaration is refused by name when it claims a kind, a type, a command or a prefix another
 * plugin owns, names a command outside the three surfaces, has a step from a version its data
 * never reaches, declares a release or a version of no form, is a second declaration of its
 * plugin, or is older than the release or data version this device last ran (a downgrade).
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import {
  commandsOf,
  declarationOf,
  declarationProblem,
  kindsOf,
  pluginCommands,
  type PluginDeclaration,
  pluginOfCommand,
  pluginOfKind,
  pluginRelease,
  PLUGINS,
  pluginVersion,
  releaseBefore,
} from "../module.ts";

/**
 * The voting plugin's joined declaration, changed by `changes`: a second declaration of it.
 */
function voting(changes: Partial<PluginDeclaration>): PluginDeclaration {
  return { ...present(declarationOf("voting"), "the voting plugin's entry"), ...changes };
}

Deno.test("plugin declarations: the table keeps only what is read before composition", () => {
  for (const manifest of PLUGINS) {
    assertEquals(
      Object.keys(manifest).sort(),
      ["availability", "codePackage", "core", "defaultOn", "dependsOn", "features", "group", "id"],
      manifest.id,
    );
  }
});

Deno.test("plugin declarations: each package's entry is joined with its release and kinds", () => {
  for (const manifest of PLUGINS.filter((plugin) => plugin.codePackage !== null)) {
    const declared = declarationOf(manifest.id);
    assert(declared !== undefined, `${manifest.id} joined`);
    assertEquals(pluginVersion(manifest.id), declared.version);
    assertEquals(pluginRelease(manifest.id), declared.release);
  }
  assertEquals(pluginOfKind("table"), "tables");
  assertEquals(pluginOfKind("note"), "notes", "a core plugin's kind is the core's");
  assertEquals(kindsOf("links"), ["linkCard", "boardLink"]);
  assertEquals(pluginOfCommand("board.table.add_row"), "tables");
  assertEquals(pluginOfCommand("board.block.add"), undefined, "a core command");
  assertEquals(commandsOf("notes").names, []);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(pluginOfKind(word), undefined, word);
    assertEquals(pluginOfCommand(word), undefined, word);
    assertEquals(declarationOf(word), undefined, word);
  }
});

Deno.test("plugin declarations: what another plugin owns is refused by name", () => {
  // Each case changes the voting plugin's own declaration in one way and names the refusal.
  const cases: readonly [Partial<PluginDeclaration>, string][] = [
    [{ blockKinds: ["table"] }, "claims the kind table, which tables owns"],
    [{ blockKinds: ["note"] }, "claims the kind note, which notes owns"],
    [{ commands: pluginCommands(["board.table.add_row"]) }, "which the tables plugin owns"],
    [{ commands: pluginCommands([], ["board.table."]) }, "which the tables plugin owns"],
    [{ commands: pluginCommands([], ["board."]) }, "under which the"],
    [{ commands: pluginCommands([], ["board.vote"]) }, "ends in no dot"],
    [{ commands: pluginCommands([], ["window.vote."]) }, "starts with no surface"],
    [{ commands: pluginCommands(["Board.Vote"]) }, "of no form"],
    [{ steps: [1] }, "never reaches"],
    [{ version: 3, steps: [3] }, "never reaches"],
    [{ version: 3, steps: [1, 1] }, "two steps from one version"],
    [{ release: "1.0" }, "release of no form"],
    [{ release: "01.0.0" }, "release of no form"],
    [{ version: 0 }, "data version of no form"],
    [{ version: 1.5 }, "data version of no form"],
    [{ blockKinds: ["__proto__"] }, "kind of no form"],
    [{}, "second declaration"],
  ];
  for (const [changes, words] of cases) {
    const problem = declarationProblem(voting(changes));
    assert(problem?.includes(words), `${JSON.stringify(changes)}: ${problem}`);
  }
  assertEquals(declarationProblem(voting({})), "is a second declaration of its plugin");
  const own = declarationOf("voting");
  assert(own !== undefined);
  assertEquals(declarationProblem(own), null, "the joined declaration is its own");
});

Deno.test("plugin declarations: a release older than the one this device ran is a downgrade", () => {
  const own = declarationOf("voting");
  assert(own !== undefined);
  // The releases come from the declaration, so a release bump of every package moves none of them.
  const [major = 0, minor = 0] = own.release.split(".").map(Number);
  const newer = `${major}.${minor + 1}.0`;
  assertEquals(declarationProblem(own, { release: own.release, version: own.version }), null);
  assert(declarationProblem(own, { release: newer, version: own.version })?.includes("older than"));
  assert(
    declarationProblem(own, { release: own.release, version: own.version + 1 })?.includes(
      "older than",
    ),
  );
  assert(releaseBefore("0.9.9", "0.10.0"));
  assert(!releaseBefore("0.10.0", "0.9.9"));
  assert(!releaseBefore("x", "0.1.0"));
});

Deno.test("plugin declarations: a plugin that is no package's, or no plugin at all, is refused", () => {
  assertEquals(declarationProblem(voting({ plugin: "__proto__" })), "names no plugin");
  assertEquals(
    declarationProblem(voting({ plugin: "notes" })),
    "is of a plugin with no package of its own",
  );
});
