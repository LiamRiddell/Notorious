/**
 * What the gateway does with a script session (ADR-0413 decision 16, #1776): the scope text a
 * session is kept under changes when what the key may do changes and not otherwise, a run whose
 * changes were not applied ends the session it kept and says so, and an agent is told in plain
 * words whether its session was kept or why it ended. Hostile: look-alike and prototype names in a
 * scope, and a report with nothing in it.
 */
import { assertEquals, assertNotEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SessionEndReason, SessionReport, TransactedRun } from "@notorious/mcp-code-mode";
import { endedWithRun, scopeText, type SessionEnder, sessionWords } from "../src/runSession.ts";

const REASONS: readonly SessionEndReason[] = [
  "idle",
  "age",
  "scope",
  "revoked",
  "ended",
  "failed",
  "lost",
  "evicted",
  "closed",
];

/**
 * A run of a given outcome, with a session report.
 */
function runWith(ok: boolean, session: SessionReport | undefined): TransactedRun {
  return {
    ok,
    change: null,
    result: {
      ok,
      output: "",
      omitted: 0,
      calls: 0,
      startMs: 0,
      cpuMs: 0,
      wallMs: 0,
      ...(session === undefined ? {} : { session }),
    },
  };
}

/**
 * A runner that records which sessions it was told to end.
 */
function recorder(): SessionEnder & { readonly ended: unknown[] } {
  const ended: unknown[] = [];
  return {
    ended,
    endSessions: (match, reason) => {
      ended.push({ match, reason });
      return 1;
    },
  };
}

Deno.test("the scope text changes with what the key may do, and not with the order it was given in", () => {
  const boards: readonly string[] = ["b", "a"];
  const base = { readOnly: false, boards };
  assertEquals(scopeText(base), scopeText({ ...base, boards: ["a", "b"] }));
  assertNotEquals(scopeText(base), scopeText({ ...base, readOnly: true }));
  assertNotEquals(scopeText(base), scopeText({ ...base, boards: ["a"] }));
  assertNotEquals(scopeText(base), scopeText({ readOnly: false, boards: "all" }));
  assertNotEquals(scopeText(base), scopeText({ ...base, vault: "v" }));
  assertNotEquals(scopeText(base), scopeText({ ...base, groups: ["core"] }));
  assertEquals(
    scopeText({ ...base, groups: ["x", "y"] }),
    scopeText({ ...base, groups: ["y", "x"] }),
  );
});

Deno.test("hostile: prototype words and look-alikes in a scope are only text, and differ", () => {
  const lookAlike = `b${String.fromCodePoint(0x430)}rd`;
  const names = [...PROTOTYPE_WORDS, lookAlike, "bard"];
  const texts = new Set(names.map((name) => scopeText({ readOnly: false, boards: [name] })));
  assertEquals(texts.size, new Set(names).size);
  // A scope with an empty list is not the scope of every board.
  assertNotEquals(
    scopeText({ readOnly: false, boards: [] }),
    scopeText({ readOnly: false, boards: "all" }),
  );
});

Deno.test("a run that was not applied ends the session it kept, and the answer says it ended", () => {
  const runner = recorder();
  const kept = { continued: true, kept: true };
  const out = endedWithRun(runWith(false, kept), runner, "key-1", "talk");
  assertEquals(out.result.session, { continued: true, kept: false, ended: "failed" });
  assertEquals(runner.ended, [{ match: { key: "key-1", session: "talk" }, reason: "failed" }]);
});

Deno.test("a run that was applied, one with no session and one that kept none are left as they are", () => {
  const runner = recorder();
  const kept = { continued: false, kept: true };
  const applied = runWith(true, kept);
  assertEquals(endedWithRun(applied, runner, "k", "s"), applied);
  const plain = runWith(false, undefined);
  assertEquals(endedWithRun(plain, runner, "k", "s"), plain);
  const none = runWith(false, { continued: false, kept: false, ended: "failed" });
  assertEquals(endedWithRun(none, runner, "k", "s"), none);
  assertEquals(runner.ended, []);
});

Deno.test("an agent is told whether its session was kept, and why one ended, in plain words", () => {
  assertStringIncludes(sessionWords({ continued: false, kept: true }), "Session opened");
  assertStringIncludes(
    sessionWords({ continued: true, kept: true }),
    "your earlier variables were there",
  );
  assertEquals(sessionWords({ continued: false, kept: false }), "No session was kept.");
  for (const reason of REASONS) {
    const stopped = sessionWords({ continued: true, kept: false, ended: reason });
    assertStringIncludes(stopped, "The session ended:");
    const reopened = sessionWords({ continued: false, kept: true, ended: reason });
    assertStringIncludes(reopened, "Your earlier session had ended:");
    assertStringIncludes(reopened, "opened a new one");
  }
  // Each reason reads differently, so an agent can tell them apart.
  const phrases = REASONS.map((reason) =>
    sessionWords({ continued: false, kept: false, ended: reason })
  );
  assertEquals(new Set(phrases).size, REASONS.length);
});
