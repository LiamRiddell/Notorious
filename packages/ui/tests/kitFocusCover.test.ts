/**
 * @module
 *
 * Holds the focus stories to the shipped sheet (#4181, ADR-0692): every class a person can press
 * has a `Kit/States` story that focuses it and reads its ring, or a reason in `kitStatesOwed.ts`.
 * The ring itself is read by the stories, in both themes, since no sheet says what is painted.
 */
import { assertEquals } from "@std/assert";
import { KIT_AMENDMENTS_CSS } from "../src/kitAmendments.ts";
import { interactiveClasses } from "../src/kitStateWalk.ts";
import { OWED_STATES, type OwedStates } from "../src/kitStatesOwed.ts";
import { STATE_PARTS } from "../stories/kitStateParts.tsx";
import * as stories from "../stories/kitStates.stories.tsx";

/**
 * The kit class a selector ends on, outside `:not(...)`.
 */
function classOf(selector: string): string | undefined {
  const last = selector.replace(/:not\([^)]*\)/g, "").trim().split(/[\s>+~]+/).at(-1) ?? "";
  return /\.(nui-[\w-]+)/.exec(last)?.[1];
}

/**
 * The part a story draws, when its arguments name one.
 */
function partOf(story: unknown): string | undefined {
  if (typeof story !== "object" || story === null) return undefined;
  const args: unknown = Reflect.get(story, "args");
  if (typeof args !== "object" || args === null) return undefined;
  const part: unknown = Reflect.get(args, "part");
  return typeof part === "string" ? part : undefined;
}

/**
 * The classes whose ring a `<Part>Focus` story of `module` reads.
 */
function focusedClasses(module: Readonly<Record<string, unknown>>): Set<string> {
  const covered = new Set<string>();
  for (const [name, drawn] of Object.entries(STATE_PARTS)) {
    if (partOf(module[`${name}Focus`]) !== name) continue;
    for (const selector of [drawn.control, drawn.ring ?? ""]) {
      const className = classOf(selector);
      if (className !== undefined) covered.add(className);
    }
  }
  return covered;
}

/**
 * The classes of `interactive` with neither a story nor a reason, and the reasons that no longer
 * hold. A class answered by another needs the other to have a story or a reason of its own.
 */
function focusGaps(
  interactive: Iterable<string>,
  covered: ReadonlySet<string>,
  owed: OwedStates,
): string[] {
  const known = new Set(interactive);
  const gaps: string[] = [];
  for (const className of known) {
    const reason = owed.get(className)?.focus;
    if (covered.has(className)) {
      if (reason !== undefined) gaps.push(`${className} stale`);
    } else if (reason === undefined) {
      gaps.push(`${className} focus`);
    } else if (reason.kind === "answered-by" && !covered.has(reason.by)) {
      const own = owed.get(reason.by)?.focus;
      if (own === undefined || own.kind === "answered-by") gaps.push(`${className} focus`);
    }
  }
  for (const [className, { focus }] of owed) {
    if (focus !== undefined && !known.has(className)) gaps.push(`${className} stale`);
  }
  return gaps.sort();
}

const owedAs = (focus: NonNullable<ReturnType<OwedStates["get"]>>["focus"]): OwedStates =>
  new Map([["nui-x", { ...(focus === undefined ? {} : { focus }) }]]);

Deno.test("a selector is read to the class it ends on", () => {
  assertEquals(classOf(".nui-dialog__footer .nui-button"), "nui-button");
  assertEquals(classOf(".nui-x:not(.nui-y)"), "nui-x");
  assertEquals(classOf(".nui-x > button"), undefined);
});

Deno.test("a class with no focus story and no reason is named", () => {
  assertEquals(focusGaps(["nui-x"], new Set(), new Map()), ["nui-x focus"]);
  assertEquals(focusGaps(["nui-x"], new Set(["nui-x"]), new Map()), []);
});

Deno.test("a reason excuses its class, and is stale once it has a story or is gone", () => {
  const owed = owedAs({ kind: "owed", reason: "Later." });
  assertEquals(focusGaps(["nui-x"], new Set(), owed), []);
  assertEquals(focusGaps(["nui-x"], new Set(["nui-x"]), owed), ["nui-x stale"]);
  assertEquals(focusGaps([], new Set(), owed), ["nui-x stale"]);
});

Deno.test("a class answered by another needs the other to be answered for", () => {
  const owed = owedAs({ kind: "answered-by", by: "nui-y", reason: "Inside it." });
  assertEquals(focusGaps(["nui-x"], new Set(), owed), ["nui-x focus"]);
  assertEquals(focusGaps(["nui-x"], new Set(["nui-y"]), owed), []);
});

Deno.test("a focus story that draws another part covers nothing", () => {
  assertEquals(focusedClasses({ ToolFocus: { args: { part: "Tab" } } }), new Set());
  assertEquals(focusedClasses({ ToolFocus: null, TabFocus: {} }), new Set());
});

Deno.test("every control of the shipped sheet has a focus story or says why not", async () => {
  const kit = await Deno.readTextFile(new URL("../src/kit/bundle.css", import.meta.url));
  const interactive = interactiveClasses(`${kit}\n${KIT_AMENDMENTS_CSS}`).keys();
  assertEquals(focusGaps(interactive, focusedClasses(stories), OWED_STATES), []);
});

Deno.test("the focus stories still to write only shrink", () => {
  const owed = [...OWED_STATES.values()].filter(({ focus }) => focus?.kind === "owed");
  assertEquals(owed.length, 42);
});
