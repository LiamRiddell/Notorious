/**
 * What a change reaches (#4159): its own feature files, every scenario, or none, and that any
 * doubt reaches all.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS } from "#test-kit";
import { reachOf, reachSince } from "../affected.ts";
import { type Scenario, ScenarioError } from "../gherkin.ts";
import { keptBy, loadSelected, ROOT } from "../load.ts";

Deno.test("affected: a changed feature file reaches itself, and the docs reach nothing", () => {
  assertEquals(reachOf([]), { all: false, features: [] });
  assertEquals(reachOf(["docs/adr/0685-x.md", "README.md", ".changeset/a.md"]), {
    all: false,
    features: [],
  });
  assertEquals(
    reachOf(["e2e/scenarios/vault/b.feature", "docs/a.md", "e2e/scenarios/board/a.feature"]),
    { all: false, features: ["e2e/scenarios/board/a.feature", "e2e/scenarios/vault/b.feature"] },
  );
});

Deno.test("affected: code a scenario runs on reaches every scenario", () => {
  for (
    const path of [
      "packages/vault/src/journal.ts",
      "apps/desktop/main.ts",
      "e2e/steps/board.ts",
      "e2e/runner/world.ts",
      "e2e/scenarios/vault/notes.md",
      "tools/pageDev.ts",
      "storybook/deno.json",
      "deno.json",
      "deno.lock",
    ]
  ) {
    const reach = reachOf(["e2e/scenarios/vault/b.feature", path]);
    assert(reach.all && reach.reason.includes(path), path);
  }
});

Deno.test("affected: look-alike and hostile paths reach nothing, and never throw", () => {
  const paths = [
    "deno.jsonc",
    "deno.lock.bak",
    "packagesx/a.ts",
    "docs/packages/a.ts",
    "",
    "\u0000",
  ];
  assertEquals(reachOf([...paths, ...PROTOTYPE_WORDS, ...PATH_ESCAPES]), {
    all: false,
    features: [],
  });
  const long = reachOf([`packages/${"a".repeat(100_000)}`]);
  assert(long.all && long.reason.length < 200);
});

Deno.test("affected: a change that cannot be read reaches every scenario", async () => {
  const reach = await reachSince(ROOT, "no-such-revision-of-any-kind");
  assert(reach.all && reach.reason.includes("could not be read"), JSON.stringify(reach));
  const here = await reachSince(ROOT, "HEAD");
  assert(here.all || Array.isArray(here.features));
});

Deno.test("load: --affected keeps what the change reaches, and words still must keep something", () => {
  const scenario = (name: string, path: string): Scenario => ({
    feature: "F",
    rule: null,
    name,
    path,
    line: 1,
    tags: ["@window"],
    steps: [],
  });
  const all = [
    scenario("a", "e2e/scenarios/vault/a.feature"),
    scenario("b", "e2e/scenarios/board/b.feature"),
  ];
  const names = (kept: Scenario[]) => kept.map((each) => each.name).join("");
  assertEquals(names(keptBy(all, [], null)), "ab");
  assertEquals(names(keptBy(all, [], { all: true, reason: "x" })), "ab");
  assertEquals(
    names(keptBy(all, [], { all: false, features: ["e2e/scenarios/board/b.feature"] })),
    "b",
  );
  assertEquals(names(keptBy(all, ["@window"], { all: false, features: [] })), "");
  assertThrows(() => keptBy(all, ["@nothing"], { all: false, features: [] }), ScenarioError);
});

Deno.test("load: an --affected that cannot be read is refused", async () => {
  for (const word of ["--affected=", "--affected=-x", "--affected=a..b", "--affectedly"]) {
    let refused: unknown;
    await loadSelected("core", [word], () => null).catch((error) => refused = error);
    assert(refused instanceof ScenarioError && refused.problem === "scenario.invalid", word);
  }
});
