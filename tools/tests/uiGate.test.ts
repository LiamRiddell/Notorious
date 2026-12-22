/**
 * @module
 * The UI gate's logic: which files are UI files, which stories a change reaches, how findings are
 * judged against the baseline, and that the baseline can only shrink (ADR-0570).
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  type Baseline,
  baselineText,
  BLOCKING_RULES,
  type GateFinding,
  type GateReport,
  grown,
  isUiFile,
  judge,
  MOST_STORIES,
  readBaseline,
  readReport,
  relativeImports,
  seedBaseline,
  shrunk,
  spread,
  storiesFor,
  violationKey,
} from "../uiGate.ts";
import { SKIP_VARIABLE, skipNotice } from "../uiGateRun.ts";
import { RULE_CATALOG } from "../uiCheck/core/rules/ruleSet.ts";

function finding(overrides: Partial<GateFinding> = {}): GateFinding {
  return {
    rule: "native-disabled",
    category: "accessibility",
    severity: "error",
    path: "div > button",
    message: "m",
    hint: "h",
    variant: "light",
    target: "kit-parts--card",
    ...overrides,
  };
}

function report(findings: GateFinding[], targets: string[] = ["kit-parts--card"]): GateReport {
  return { findings, failures: [], targets };
}

Deno.test("isUiFile: component, story, kit and style files of the real folders count; tests, docs and other packages do not", () => {
  assert(isUiFile("packages/app/src/home/Home.tsx"));
  assert(isUiFile("packages/app/stories/agentAddress.stories.tsx"));
  assert(isUiFile("packages/canvas/stories/zoom.stories.tsx"));
  assert(isUiFile("packages/plugin-stickies/stories/sticky.stories.tsx"));
  assert(isUiFile("packages/plugin-stickies/src/Sticky.tsx"));
  assert(isUiFile("packages/ui/stories/kit.stories.tsx"));
  assert(isUiFile("packages/ui/kit.ts"));
  assert(isUiFile("packages/canvas/src/layer.css"));
  assert(isUiFile("packages\\app\\src\\home\\Home.tsx"));
  assert(!isUiFile("packages/app/src/home/Home.test.ts"));
  assert(!isUiFile("packages/app/tests/home.test.ts"));
  assert(!isUiFile("packages/core/src/storage.ts"));
  assert(!isUiFile("docs/architecture/ui-check.md"));
  assert(!isUiFile("packages/ui/README.md"));
  assert(!isUiFile("packages/ui/src/kit/index.d.ts"));
  assert(!isUiFile(""));
  // Look-alike folder names and traversal never count.
  assert(!isUiFile("xpackages/app/src/a.tsx"));
  assert(!isUiFile("tools/packages/app/src/a.tsx"));
  assert(!isUiFile("packages/app/storiesX/a.tsx"));
});

const REAL_ENTRIES = {
  "app-agent-address--basic": { importPath: "../packages/app/stories/agentAddress.stories.tsx" },
  "app-other--basic": { importPath: "../packages/app/stories/other.stories.tsx" },
  "canvas-zoom--basic": { importPath: "../packages/canvas/stories/zoom.stories.tsx" },
  "kit-parts--card": { importPath: "../packages/ui/stories/kit.stories.tsx" },
  "kit-states--rest": { importPath: "../packages/ui/stories/kitStates.stories.tsx" },
};

Deno.test("storiesFor: a changed story is kept, a component reaches the story named for it in its own package, a kit file the kit's stories, an unrelated file nothing", () => {
  const ids = (files: string[], sources = {}) => storiesFor(files, REAL_ENTRIES, 40, sources).ids;
  assertEquals(ids(["packages/app/stories/other.stories.tsx"]), ["app-other--basic"]);
  assertEquals(ids(["packages/app/src/agent/AgentAddress.tsx"]), ["app-agent-address--basic"]);
  // The same name in another package reaches nothing.
  assertEquals(ids(["packages/canvas/src/AgentAddress.tsx"]), []);
  assertEquals(ids(["packages/ui/kit.ts"]), ["kit-parts--card", "kit-states--rest"]);
  assertEquals(ids(["packages/core/src/a.ts", "README.md"]), []);
  assertEquals(storiesFor([], REAL_ENTRIES), { ids: [], total: 0 });
});

Deno.test("storiesFor: a component reaches the stories that import it or name it, after the stories named for it", () => {
  const sources = {
    "packages/app/stories/agentAddress.stories.tsx":
      'import { Shared } from "../src/shared/SharedPart.tsx";',
    "packages/app/stories/other.stories.tsx": "renders SharedPart through a harness",
    "packages/canvas/stories/zoom.stories.tsx":
      'import { Shared } from "../../app/src/shared/SharedPart.tsx";',
  };
  const shared = storiesFor(["packages/app/src/shared/SharedPart.tsx"], REAL_ENTRIES, 40, sources);
  // The canvas story imports it across packages, which does not count; the app stories do.
  assertEquals(shared.ids, ["app-agent-address--basic", "app-other--basic"]);
  const both = storiesFor(
    ["packages/app/src/other.tsx", "packages/app/src/shared/SharedPart.tsx"],
    REAL_ENTRIES,
    1,
    sources,
  );
  assertEquals(both, { ids: ["app-other--basic"], total: 2 });
  assertEquals(storiesFor(["packages/app/src/shared/SharedPart.tsx"], REAL_ENTRIES).ids, []);
});

Deno.test("spread samples evenly and deterministically, and returns everything when it fits", () => {
  const items = Array.from({ length: 100 }, (_, index) => index);
  assertEquals(spread(items, 4), [0, 25, 50, 75]);
  assertEquals(spread(items, 4), spread(items, 4));
  assertEquals(spread([1, 2, 3], 5), [1, 2, 3]);
  assertEquals(spread(items, 0), []);
  assertEquals(spread([], 3), []);
});

Deno.test("relativeImports reads from, import() and side effect imports, and leaves packages and look-alikes", () => {
  const source = `import a from "./A.tsx";
export { b } from '../b/B';
const c = await import("./c.ts");
import "../../x/Style.css";
import d from "@notorious/ui";
import e from "node:path";`;
  assertEquals(relativeImports("packages/app/src/h/H.stories.tsx", source), [
    "packages/app/src/h/A",
    "packages/app/src/b/B",
    "packages/app/src/h/c",
    "packages/app/x/Style",
  ]);
  assertEquals(relativeImports("a/B.stories.tsx", ""), []);
  assertEquals(relativeImports("a/B.stories.tsx", 'import "../../../../x";').length, 1);
});

Deno.test("storiesFor: past the cap a kit change samples the kit's stories across the list and says how many there were", () => {
  const entries: Record<string, { importPath: string }> = {};
  for (let i = 0; i < MOST_STORIES * 3; i++) {
    entries[`kit-parts--s${String(i).padStart(4, "0")}`] = {
      importPath: "../packages/ui/stories/kit.stories.tsx",
    };
  }
  const result = storiesFor(["packages/ui/kit.ts"], entries);
  assertEquals(result.ids.length, MOST_STORIES);
  assertEquals(result.total, MOST_STORIES * 3);
  // Not the first forty alphabetically: the sample reaches the end of the list.
  assert(result.ids.at(-1) !== "kit-parts--s0039");
  assert(Number(result.ids.at(-1)?.slice(-4)) > MOST_STORIES * 2);
});

Deno.test("storiesFor: hostile entries and prototype names are read as plain data", () => {
  const entries = JSON.parse(
    '{"__proto__":{"importPath":"../packages/app/stories/a.stories.tsx"},"x":{"importPath":""}}',
  );
  assertEquals(storiesFor(["packages/app/stories/a.stories.tsx"], entries).total, 1);
});

function baselineOf(violations: Record<string, string[]>, extra: Partial<Baseline> = {}): Baseline {
  return { complete: false, seeded: Object.keys(violations), violations, ...extra };
}

Deno.test("judge: a new blocking error blocks, a known one does not, the rest report", () => {
  const known = finding({ path: "a" });
  const fresh = finding({ path: "b" });
  const soft = finding({ rule: "target-size", path: "c" });
  const warning = finding({ severity: "warning", path: "d" });
  const verdict = judge(
    report([known, fresh, soft, warning]),
    baselineOf({ "kit-parts--card": [violationKey(known)] }),
  );
  assertEquals(verdict.blocking, [fresh]);
  assertEquals(verdict.known, 1);
  assertEquals(verdict.report, [soft, warning]);
  assertEquals(verdict.stale, []);
});

Deno.test("judge: one defect in light and dark is one blocking finding, a known one is known in both, other variants only report", () => {
  const variants = ["light", "dark"].map((variant) => finding({ variant, path: "z" }));
  assertEquals(judge(report(variants), baselineOf({ "kit-parts--card": [] })).blocking.length, 1);
  const known = baselineOf({ "kit-parts--card": ["native-disabled|z"] });
  assertEquals(judge(report(variants), known).known, 2);
  const narrow = judge(report([finding({ variant: "narrow" })]), known);
  assertEquals(narrow.blocking, []);
  assertEquals(narrow.report.length, 1);
});

Deno.test("judge: a story the baseline does not cover only reports until the baseline is complete", () => {
  const verdict = judge(report([finding()]), baselineOf({}));
  assertEquals(verdict.blocking, []);
  assertEquals(verdict.unseeded, ["kit-parts--card"]);
  const complete = judge(report([finding()]), baselineOf({}, { complete: true }));
  assertEquals(complete.blocking.length, 1);
  assertEquals(complete.unseeded, []);
});

Deno.test("judge: a baseline entry of a drawn story that no finding matches is stale, one of a story not drawn is not", () => {
  const verdict = judge(
    report([], ["kit-parts--card"]),
    baselineOf({
      "kit-parts--card": ["native-disabled|gone"],
      "kit-parts--other": ["native-disabled|elsewhere"],
    }),
  );
  assertEquals(verdict.stale, [{ story: "kit-parts--card", key: "native-disabled|gone" }]);
});

Deno.test("judge: every blocking rule is a rule the check has, and a hostile story name is only data", () => {
  const ids = new Set(RULE_CATALOG.map((entry) => entry.id));
  const configured = new Set(["token-color", "token-radius"]);
  for (const rule of BLOCKING_RULES) assert(ids.has(rule) || configured.has(rule), rule);
  const hostile = finding({ target: "__proto__", path: "constructor" });
  const covered = baselineOf({}, { seeded: ["__proto__"] });
  assertEquals(judge(report([hostile], ["__proto__"]), covered).blocking.length, 1);
});

Deno.test("shrunk takes stale entries off and adds nothing", () => {
  const baseline = baselineOf({ a: ["x", "y"], b: ["z"] });
  const smaller = shrunk(baseline, [{ story: "a", key: "x" }, { story: "q", key: "new" }]);
  assertEquals(smaller.violations, { a: ["y"], b: ["z"] });
  assertEquals(smaller.seeded, baseline.seeded);
});

Deno.test("grown refuses a violation added to a covered story, a lost story, and a complete turned off", () => {
  const base = baselineOf({ a: ["x"], b: [] });
  assertEquals(grown(base, baselineOf({ a: ["x"], b: [] })), []);
  assertEquals(grown(base, baselineOf({ a: ["x", "y"], b: [] })), ["a: y"]);
  assertEquals(grown(base, baselineOf({ a: [] }, { seeded: ["a"] })), ["seeded: b was taken off"]);
  // A story the base did not cover gains its violations once, when it is seeded.
  assertEquals(grown(base, baselineOf({ a: ["x"], b: [], c: ["new"] })), []);
  const complete = baselineOf({ a: ["x"] }, { complete: true });
  assertEquals(grown(complete, baselineOf({ a: ["x"], c: ["new"] }, { complete: true })), [
    "c: new",
  ]);
  assertEquals(grown(complete, baselineOf({ a: ["x"] })), ["complete: true turned false"]);
});

Deno.test("the baseline's text round trips, is sorted and drops empty stories", () => {
  const text = baselineText(baselineOf({ b: ["2", "1"], a: [], c: ["3", "3"] }));
  const read = readBaseline(text);
  assertEquals(read.violations, { b: ["1", "2"], c: ["3"] });
  assertEquals(read.seeded, ["a", "b", "c"]);
  assertEquals(baselineText(read), text);
});

Deno.test("readBaseline and readReport refuse what is not theirs", () => {
  assertThrows(() => readBaseline('{"version":2,"violations":{}}'));
  assertThrows(() => readBaseline('{"version":1,"violations":{"a":"x"}}'));
  assertThrows(() => readBaseline("[]"));
  assertThrows(() => readReport("{}", []));
  assertThrows(() => readReport('{"findings":[{"rule":1}],"failures":[]}', []));
  assertEquals(readReport('{"findings":[],"failures":[],"targets":3}', ["s"]).targets, ["s"]);
});

Deno.test("seedBaseline adds the stories not seeded yet, only blocking errors in the gate variants, and changes no seeded story", () => {
  const first = report([
    finding({ path: "a" }),
    finding({ path: "a", variant: "dark" }),
    finding({ path: "n", variant: "narrow" }),
    finding({ rule: "target-size" }),
    finding({ severity: "warning", path: "w" }),
    finding({ target: "other", path: "b" }),
    finding({ target: "unreached", path: "u" }),
  ]);
  const withFailure = {
    ...first,
    failures: [{ target: "unreached", variant: "all", reason: "deadline" }],
  };
  const runs = [{ report: withFailure, stories: ["kit-parts--card", "other", "unreached"] }];
  const seeded = seedBaseline(baselineOf({ done: ["x|y"] }), runs);
  assertEquals(seeded.violations, {
    done: ["x|y"],
    "kit-parts--card": ["native-disabled|a"],
    other: ["native-disabled|b"],
  });
  assertEquals([...seeded.seeded].sort(), ["done", "kit-parts--card", "other"]);
  // Seeding again changes nothing: every story is already seeded.
  assertEquals(seedBaseline(seeded, runs), seeded);
});

Deno.test("the opt out is loud and names itself", () => {
  const notice = skipNotice().join("\n");
  assert(notice.includes(SKIP_VARIABLE));
  assert(notice.includes("DID NOT RUN"));
});
