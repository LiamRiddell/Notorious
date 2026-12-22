/**
 * @module
 * What Details says when Code Mode stopped a script (ADR-0490): the words of the code from the
 * catalog, which say first that the person's work is safe, and nothing for a code that has none
 * of its own, a prototype name or a code made up to look like one.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { CrashLogEntry } from "@notorious/protocol/crashLog";
import { translate } from "../src/language.ts";
import { codeMeaning, crashRows, type CrashWords } from "../src/crashFacts.ts";
import { entryFacts } from "../src/crashLogFacts.ts";

const WORDS: CrashWords = { say: translate, dateTime: () => "" };

Deno.test("code mode stop words: a script killed at its wall time says the work is safe", () => {
  const said = codeMeaning("codemode.killed", translate);
  assertStringIncludes(said, "Your work is safe.");
  assertStringIncludes(said, "five minutes");
});

Deno.test("code mode stop words: a child that ended on its own says the work is safe", () => {
  assertStringIncludes(codeMeaning("codemode.isolate", translate), "Your work is safe.");
});

Deno.test("code mode stop words: a code with no words of its own, or none, adds nothing", () => {
  assertEquals(codeMeaning("worker.failed", translate), "");
  assertEquals(codeMeaning(undefined, translate), "");
  assertEquals(codeMeaning("", translate), "");
  // Look-alikes of a registered code, and names every object has, are not codes.
  for (
    const code of [
      "codemode.killed ",
      "CODEMODE.KILLED",
      "codemode.killed" + String.fromCharCode(0x200b),
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(codeMeaning(code, translate), "", JSON.stringify(code));
  }
});

Deno.test("code mode stop words: Details shows the row for an entry of a stopped script, and only then", () => {
  const entry: CrashLogEntry = {
    id: "20261120T120000000Z-agent-k3j9x0qa",
    at: "2026-11-20T12:00:00.000Z",
    version: "0.18.0",
    part: "agent",
    code: "codemode.killed",
    did: "none",
    often: { today: 1, week: 1, month: 1 },
    technical: "Code Mode ended a script at its wall time by ending its process",
  };
  const rows = Object.fromEntries(crashRows(entryFacts(entry), WORDS));
  assertStringIncludes(rows["What it means"] ?? "", "Your work is safe.");
  assertEquals(rows["What stopped"], "An agent's request");
  const other = Object.fromEntries(
    crashRows(entryFacts({ ...entry, code: "worker.failed" }), WORDS),
  );
  assertEquals(other["What it means"], undefined);
});
