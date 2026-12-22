import { assert, assertEquals } from "@std/assert";
import { FEEDBACK_LIMITS, type FeedbackView } from "../../devFeedback/schema.ts";
import { capture } from "../../devFeedback/tests/fixtures.ts";
import {
  answerStaysOnRequest,
  groundedNote,
  isTestFile,
  requestText,
  significantWords,
  unrelatedTestEdits,
  withoutCheckClaims,
} from "../focus.ts";

const REQUEST = "Move the title bar items to sit right after Search";
const LINT_ANSWER =
  "I fixed the lint error in `packages/plugin-drawings/tests/strokeInkChoice.test.ts`. " +
  "I haven't re-run lint or the tests. I removed the `stroke` function, which nothing called.";

Deno.test("words: camelCase and punctuation split, short and common words drop", () => {
  assertEquals(
    [...significantWords("Move the titleBar-items, please")].sort(),
    ["items", "move", "title"],
  );
  assertEquals(significantWords("").size, 0);
  // Prototype names are words like any other, never a lookup.
  assert(significantWords("constructor __proto__ toString").has("constructor"));
});

Deno.test("request text: the comment, the owner's replies and the element, never the agent's lines", () => {
  // A thread with the owner's comment and reply and the agent's own progress line in its history.
  const view: FeedbackView = {
    id: "fb-000001-abcdef",
    number: 1,
    status: "claimed",
    generation: 0,
    receivedAt: "2026-12-10T10:00:00.000Z",
    kind: "comment",
    text: REQUEST,
    capture: capture(REQUEST),
    history: [
      {
        kind: "replied",
        by: "owner",
        text: "and keep the toolbar left",
        at: "2026-12-10T10:01:00.000Z",
      },
      {
        kind: "progress",
        by: "agent",
        text: "Fixing unrelated lint",
        at: "2026-12-10T10:02:00.000Z",
      },
    ],
    eventCount: 2,
  };
  // The agent's lines are not the request, or an off topic summary could justify itself.
  const text = requestText(view);
  assert(text.includes("title bar") && text.includes("toolbar left") && text.includes("Save"));
  assert(!text.includes("unrelated lint"));
});

Deno.test("off topic edits: an unrelated test file is found, a related one or an asked one is not", () => {
  const edited = [
    "packages/app/src/titleBar.tsx",
    "packages/plugin-drawings/tests/strokeInkChoice.test.ts",
    "packages/app/tests/titleBar.test.ts",
  ];
  // The owner's incident: a lint tidy in another package's test, beside the real edit.
  assertEquals(unrelatedTestEdits(REQUEST, edited), [
    "packages/plugin-drawings/tests/strokeInkChoice.test.ts",
  ]);
  // A request that is about tests may touch them.
  assertEquals(unrelatedTestEdits("Add a test for the title bar order", edited), []);
  // Windows separators and hostile names are read the same way and never throw.
  assertEquals(unrelatedTestEdits(REQUEST, ["packages\\x\\tests\\a.test.ts"]).length, 1);
  assertEquals(unrelatedTestEdits(REQUEST, ["", "../../etc/passwd", "\0"]), []);
  assert(isTestFile("a/b.spec.tsx") && !isTestFile("a/contest.ts") && !isTestFile("a/b.ts"));
});

Deno.test("answers: one about the request stays, one about something else does not", () => {
  assert(answerStaysOnRequest(REQUEST, "I moved the title bar items after the Search button."));
  assert(!answerStaysOnRequest(REQUEST, LINT_ANSWER));
  assert(!answerStaysOnRequest(REQUEST, ""));
});

Deno.test("check claims: sentences about checks are dropped, the rest kept", () => {
  assertEquals(
    withoutCheckClaims(
      "I moved the items. Lint passed and the format check is clean. I haven't run the tests. The order now follows Search.",
    ),
    "I moved the items. The order now follows Search.",
  );
  assertEquals(withoutCheckClaims("Done"), "Done");
  assertEquals(withoutCheckClaims(""), "");
  // A sentence that only mentions a word like format is not a claim.
  assertEquals(
    withoutCheckClaims("The date format is unchanged."),
    "The date format is unchanged.",
  );
});

Deno.test("note: the incident's summary is replaced, the real checks and files are stated", () => {
  const note = groundedNote({
    request: REQUEST,
    answer: LINT_ANSWER,
    files: ["packages/app/src/titleBar.tsx"],
    checks: "Checks: format passed, lint passed, type check passed",
    putBack: ["packages/plugin-drawings/tests/strokeInkChoice.test.ts"],
  });
  assert(note.includes("did not match your request"));
  assert(!note.includes("haven't") && !note.includes("lint error"));
  assert(note.includes("Files touched: packages/app/src/titleBar.tsx."));
  assert(
    note.includes("Put back, because your request did not need them: packages/plugin-drawings"),
  );
  assert(note.endsWith("Checks: format passed, lint passed, type check passed."));
});

Deno.test("note: an answer about the request is kept, check claims removed, and the limit holds", () => {
  const kept = groundedNote({
    request: REQUEST,
    answer: "I moved the title bar items right after Search. Lint passed.",
    files: [],
    checks: "",
    putBack: [],
  });
  assertEquals(kept, "I moved the title bar items right after Search.\nNo files changed.");
  const long = groundedNote({
    request: REQUEST,
    answer: `title bar items ${"x".repeat(10_000)}`,
    files: Array.from({ length: 30 }, (_, index) => `packages/app/src/f${index}.ts`),
    checks: "Checks: nothing to check",
    putBack: [],
  });
  assert(long.length <= FEEDBACK_LIMITS.note);
  assert(long.includes("and 24 more"));
});

Deno.test("note: no words, or only a claim about checks, is Done and the loop's own lines follow", () => {
  for (const answer of ["", "   ", "Lint passed and the type check is clean."]) {
    assertEquals(
      groundedNote({
        request: REQUEST,
        answer,
        files: ["packages/app/src/titleBar.tsx"],
        checks: "Checks: lint passed",
        putBack: [],
      }),
      "Done.\nFiles touched: packages/app/src/titleBar.tsx.\nChecks: lint passed.",
    );
  }
});

Deno.test("legitimate runs: a test beside the changed code stays, a short comment judges no answer, semicolons and curly quotes are read", () => {
  // The heading's test sits in the package of the heading's file, so it is that change's test.
  assertEquals(
    unrelatedTestEdits("the heading is too small", [
      "packages/app/src/header.ts",
      "packages/app/tests/header.test.ts",
    ]),
    [],
  );
  // A test in a package nothing else was edited in is still found.
  assertEquals(
    unrelatedTestEdits("the heading is too small", [
      "packages/app/src/header.ts",
      "packages/ui/tests/other.test.ts",
    ]),
    ["packages/ui/tests/other.test.ts"],
  );
  // "too small" has no three significant words, so any answer is kept.
  assert(answerStaysOnRequest("too small", "Increased the font size of the heading."));
  assertEquals(
    withoutCheckClaims("Changed the date format to UTC; the test passes. It didn’t run lint."),
    "Changed the date format to UTC;",
  );
});
