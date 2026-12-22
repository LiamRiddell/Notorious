/**
 * @module
 *
 * Tests of the `timer-cleanup` style rule (#3148, pitfall P26): a timer started in an effect is
 * cleared by the cleanup the effect returns, and an end handler checks what ended.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  blankComments,
  checkTimerCleanup,
  closeOf,
  timerCleanupIsChecked,
} from "../style/timerCleanup.ts";
import { DESIGN_RULE_ERROR_FROM, planned } from "../style/designPlan.ts";
import { expectPrototypeUntouched } from "#test-kit";

/**
 * A chrome file the rule reads.
 */
const CHROME = "packages/app/src/exitingPanel.tsx";

/**
 * The lines of a source, joined.
 */
function source(...lines: string[]): string {
  return lines.join("\n");
}

Deno.test("timer cleanup: the holding pattern passes for each kind of timer", () => {
  const holding = source(
    "useEffect(() => {",
    "  const id = setTimeout(() => setOpen(false), 200);",
    "  return () => clearTimeout(id);",
    "}, []);",
    "useLayoutEffect(() => {",
    "  const tick = setInterval(poll, 1000);",
    "  const frame = window.requestAnimationFrame(draw);",
    "  return () => { clearInterval(tick); cancelAnimationFrame(frame); };",
    "}, []);",
  );
  assertEquals(checkTimerCleanup(CHROME, holding), []);
});

Deno.test("timer cleanup: an effect that returns no cleanup is named with the pattern", () => {
  const found = checkTimerCleanup(
    CHROME,
    source("useEffect(() => {", "  setTimeout(close, 200);", "}, []);"),
  );
  assertEquals(found.length, 1);
  assertEquals(found[0]?.rule, "timer-cleanup");
  assertEquals(found[0]?.line, 2);
  assertStringIncludes(found[0]?.message ?? "", "returns no cleanup");
  assertStringIncludes(found[0]?.message ?? "", "return () => clearTimeout(id)");
});

Deno.test("timer cleanup: a cleanup that clears another kind of timer does not hold", () => {
  const found = checkTimerCleanup(
    CHROME,
    source(
      "useEffect(() => {",
      "  const id = setInterval(poll, 1000);",
      "  return () => clearTimeout(id);",
      "}, []);",
    ),
  );
  assertEquals(found.length, 1);
  assertStringIncludes(found[0]?.message ?? "", "never calls clearInterval");
});

Deno.test("timer cleanup: hostile, a clear in a branch is not a clear", () => {
  // Three ways to clear on only some paths: in an if of the cleanup, behind &&, and returned from an if.
  const inBranchOfCleanup = checkTimerCleanup(
    CHROME,
    source(
      "useEffect(() => {",
      "  const id = setTimeout(close, 200);",
      "  return () => { if (open) { clearTimeout(id); } };",
      "}, []);",
    ),
  );
  assertEquals(inBranchOfCleanup.length, 1);
  assertStringIncludes(inBranchOfCleanup[0]?.message ?? "", "only in a branch of the cleanup");
  const behindAnd = checkTimerCleanup(
    CHROME,
    source(
      "useEffect(() => {",
      "  const id = setTimeout(close, 200);",
      "  return () => { open && clearTimeout(id); };",
      "}, []);",
    ),
  );
  assertEquals(behindAnd.length, 1);
  const returnedFromBranch = checkTimerCleanup(
    CHROME,
    source(
      "useEffect(() => {",
      "  const id = setTimeout(close, 200);",
      "  if (open) {",
      "    return () => clearTimeout(id);",
      "  }",
      "}, []);",
    ),
  );
  assertEquals(returnedFromBranch.length, 1);
  assertStringIncludes(returnedFromBranch[0]?.message ?? "", "from an if or a callback");
});

Deno.test("timer cleanup: a timer cleared in its own branch, or by a sibling effect, holds", () => {
  const ownBranch = source(
    "useEffect(() => {",
    "  if (!supported) {",
    "    const timer = setTimeout(end, 200);",
    "    return () => clearTimeout(timer);",
    "  }",
    "  return () => animation.cancel();",
    "}, []);",
  );
  assertEquals(checkTimerCleanup(CHROME, ownBranch), []);
  const sibling = source(
    "useEffect(() => {",
    "  const timer = setTimeout(done, 100);",
    "  timers.current.add(timer);",
    "}, [shown]);",
    "useEffect(() => {",
    "  const pending = timers.current;",
    "  return () => pending.forEach((timer) => clearTimeout(timer));",
    "}, []);",
  );
  assertEquals(checkTimerCleanup(CHROME, sibling), []);
});

Deno.test("timer cleanup: a one-shot a cleanup starts, and timers outside effects, are not read", () => {
  const afterUnmount = source(
    "useEffect(() => {",
    "  takeFocus();",
    "  return () => {",
    "    requestAnimationFrame(() => restoreFocus());",
    "  };",
    "}, []);",
  );
  assertEquals(checkTimerCleanup(CHROME, afterUnmount), []);
  const handler = source(
    "function Panel() {",
    "  const onClick = () => { setTimeout(close, 200); };",
    "  return <button onClick={onClick} />;",
    "}",
  );
  assertEquals(checkTimerCleanup(CHROME, handler), []);
});

Deno.test("timer cleanup: comments and strings do not count as code", () => {
  const text = source(
    "// useEffect(() => { setTimeout(close, 200); }, []);",
    "/* useEffect(() => {",
    "  setTimeout(close, 200);",
    "}); */",
    'const note = "useEffect(() => { setTimeout(x, 1); })";',
  );
  assertEquals(checkTimerCleanup(CHROME, text), []);
  assertEquals(blankComments("a // b\nc /* d\ne */ f").split("\n").map((line) => line.length), [
    6,
    6,
    6,
  ]);
  assertEquals(blankComments('x = "// not a comment"'), 'x = "// not a comment"');
});

Deno.test("timer cleanup: an end handler with no check of what ended is named", () => {
  const inline = source(
    "<div onAnimationEnd={() => setLeaving(false)} />",
    "<div onTransitionEnd={() => { setLeaving(false); }} />",
    'box.addEventListener("animationend", () => liftPanelsIn(box));',
  );
  const found = checkTimerCleanup(CHROME, inline);
  assertEquals(found.map((finding) => finding.line), [1, 2, 3]);
  assertStringIncludes(found[0]?.message ?? "", "event.propertyName");
  const guarded = source(
    "<div onAnimationEnd={(event) => {",
    "  if (event.target !== event.currentTarget) return;",
    "  setLeaving(false);",
    "}} />",
    "<div onTransitionEnd={(event) => event.propertyName === 'opacity' && finish()} />",
    "<div onTransitionEnd={finish} />",
    'box.addEventListener("animationend", onEnd);',
  );
  assertEquals(checkTimerCleanup(CHROME, guarded), []);
});

Deno.test("timer cleanup: hostile text never crashes the rule or the walker", async () => {
  const hostile = [
    "",
    "useEffect(",
    "useEffect(() => {",
    "useEffect(() => { setTimeout(",
    "onAnimationEnd={",
    'addEventListener("animationend",',
    "useEffect(() => { return (; }, [])",
    "‮ useEffect(() => { setTimeout(x, 1); }); ‬",
    "useEffect(() => {" + "{".repeat(10_000),
    "`".repeat(5_001),
    "constructor __proto__ toString setTimeout(",
  ];
  for (const text of hostile) assert(Array.isArray(checkTimerCleanup(CHROME, text)));
  assertEquals(checkTimerCleanup(CHROME, "x".repeat(2_000_001)), []);
  assertEquals(closeOf("(((", 0), -1);
  assertEquals(closeOf("(a)", 0), 2);
  assertEquals(closeOf("(a]", 0), -1);
  assertEquals(checkTimerCleanup(CHROME, JSON.parse("null")), []);
  await expectPrototypeUntouched(() =>
    checkTimerCleanup(CHROME, "__proto__.constructor.setTimeout(")
  );
});

Deno.test("timer cleanup: only chrome sources that are not tests or stories are read", () => {
  assert(timerCleanupIsChecked("packages/app/src/panel.tsx"));
  assert(timerCleanupIsChecked("packages/ui/src/menuFitDom.ts"));
  assert(timerCleanupIsChecked("packages/plugin-presence/src/layer.tsx"));
  assert(!timerCleanupIsChecked("packages/app/src/panel.test.ts"));
  assert(!timerCleanupIsChecked("packages/app/src/panel.stories.tsx"));
  assert(!timerCleanupIsChecked("packages/core/src/worker.ts"));
  assert(!timerCleanupIsChecked("docs/readme.md"));
  assert(!timerCleanupIsChecked(JSON.parse("null")));
});

Deno.test("timer cleanup: a finding is a warning until its dated plan ends, then an error", () => {
  assertEquals(DESIGN_RULE_ERROR_FROM["timer-cleanup"], "2027-02-01");
  const found = checkTimerCleanup(CHROME, "useEffect(() => { setTimeout(a, 1); }, []);");
  assertEquals(planned(found, "2027-01-31")[0]?.severity, "warning");
  assertEquals(planned(found, "2027-02-01")[0]?.severity, undefined);
});
