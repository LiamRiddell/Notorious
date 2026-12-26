import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import type { ChangelogRelease } from "./changelog.ts";
import { progressText } from "./roadmapProgress.ts";
import { expandRoadmap, readRoadmap } from "./roadmapSteps.ts";

const STEPS = {
  steps: [
    { version: "0.36.0", name: "See <what> changed", text: "Away & back." },
    { version: "0.37.0", name: "Shapes", text: "Right." },
    { version: "0.40.0", name: "Keyboard", text: "Walk." },
  ],
};
const PROGRESS = {
  parts: [
    { version: "0.36.0", done: 16, total: 32 },
    { version: "0.37.0", done: 5, total: 17 },
    { version: "0.40.0", done: 1, total: 1 },
  ],
};
const release = (version: string, day: string): ChangelogRelease => ({ version, day, groups: [] });
const ALPHA = release("0.35.3", "2026-12-22");
const drawn = (releases: ChangelogRelease[], progress: unknown = PROGRESS) =>
  expandRoadmap("<!--roadmaptimeline-->", { ...readRoadmap(STEPS, progress), releases });

Deno.test("expandRoadmap: the first step not out is the one being worked on, with its bar", () => {
  const page = drawn([release("0.35.4", "2026-12-23"), ALPHA]);
  assertStringIncludes(page, "0.36.0, working on it now");
  assertStringIncludes(
    page,
    '<progress max="32" value="16" aria-label="See &lt;what&gt; changed">',
  );
  assertStringIncludes(page, "16 of 32 parts done");
  assertStringIncludes(page, "0.37.0, started");
  assertStringIncludes(page, "One release since");
  assertStringIncludes(page, "Away &amp; back.");
  // One part is a step nobody has cut into its real parts yet, so it says planned and shows no bar.
  assertStringIncludes(page, "0.40.0, planned");
  assertEquals(page.split("<progress").length - 1, 2);
});

Deno.test("expandRoadmap: a step moves to released with its day, and the next one takes its place", () => {
  const page = drawn([release("0.36.0", "2027-01-04"), release("0.35.4", "2026-12-23"), ALPHA]);
  assertStringIncludes(page, '0.36.0, released <time datetime="2027-01-04">January 4, 2027</time>');
  assertStringIncludes(page, "changelog.html#v0.36.0");
  assertStringIncludes(page, "0.37.0, working on it now");
  assertEquals(page.includes("16 of 32"), false);
});

Deno.test("expandRoadmap: with no counts every step still has its place", () => {
  const page = drawn([ALPHA], { parts: [] });
  assertStringIncludes(page, "0.36.0, working on it now");
  assertEquals(page.includes("<progress"), false);
  assertEquals(page.includes("release since"), false);
});

Deno.test("readRoadmap: refuses a version named twice, more done than there is, and hostile versions", () => {
  const [first] = STEPS.steps;
  assertThrows(() => readRoadmap({ steps: [first, first] }, PROGRESS));
  assertThrows(() => readRoadmap(STEPS, { parts: [{ version: "0.36.0", done: 3, total: 2 }] }));
  assertThrows(() => readRoadmap(STEPS, { parts: [{ version: "__proto__", done: 0, total: 2 }] }));
  assertThrows(() => readRoadmap({ steps: [{ ...first, version: '0.36.0"><b>' }] }, PROGRESS));
});

Deno.test("progressText: two numbers for each version the roadmap names, and no word of a milestone", () => {
  const milestones = [
    { title: "0.36.0 Secret plans", open_issues: 16, closed_issues: 16, description: "private" },
    { title: "0.37.01 Look alike", open_issues: 1, closed_issues: 1 },
    { title: "Later", open_issues: 0, closed_issues: 59 },
  ];
  const text = progressText(milestones, STEPS);
  assertEquals(JSON.parse(text), { parts: [{ version: "0.36.0", done: 16, total: 32 }] });
  assertThrows(() => progressText({ message: "Not Found" }, STEPS));
  assertThrows(() => progressText([{ title: "0.36.0", open_issues: -1, closed_issues: 0 }], STEPS));
});
