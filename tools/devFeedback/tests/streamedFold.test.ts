import { assertEquals } from "@std/assert";
import { foldVariations, type VariationEvent } from "../variationFold.ts";

const AT = "2026-12-21T10:00:00.000Z";

function look(title: string) {
  return {
    title,
    rationale: { changed: "c", why: "w", accessibility: "a" },
    rules: [{ selector: "&", declarations: [{ property: "padding", value: "var(--space-2)" }] }],
    props: [],
  };
}

function round(titles: readonly string[]) {
  return { round: 1, variations: titles.map(look), refused: [] };
}

const rows = (titles: readonly string[], expected = 3): VariationEvent => ({
  kind: "rows",
  at: AT,
  round: 1,
  stored: round(titles),
  index: expected,
});

Deno.test("streamed rows: the rows so far are a ready round with the rest still arriving", () => {
  const folded = foldVariations([rows(["A"])]);
  assertEquals(folded.phase, "ready");
  assertEquals(folded.rounds.length, 1);
  assertEquals(folded.arriving, 2);
  assertEquals(foldVariations([rows(["A", "B"])]).arriving, 1);
  assertEquals(foldVariations([rows(["A"]), rows(["A", "B", "C"])]).arriving, 0);
});

Deno.test("streamed rows: later rows replace the same round, and the closing round ends the arriving", () => {
  const folded = foldVariations([
    rows(["A"]),
    rows(["A", "B"]),
    { kind: "round", at: AT, round: 1, stored: round(["A", "B", "C"]) },
  ]);
  assertEquals(folded.rounds.length, 1);
  assertEquals(folded.rounds[0]?.variations.length, 3);
  assertEquals(folded.arriving, undefined);
  assertEquals(folded.phase, "ready");
});

Deno.test("streamed rows: a pick on a row that arrived survives the closing round", () => {
  const folded = foldVariations([
    rows(["A", "B"]),
    { kind: "pick", at: AT, round: 1, index: 2 },
    { kind: "round", at: AT, round: 1, stored: round(["A", "B", "C"]) },
  ]);
  assertEquals(folded.phase, "picked");
  assertEquals(folded.picked, { round: 1, index: 2 });
});

Deno.test("streamed rows: a pick on a row the closing round lacks is dropped, never pointing at nothing", () => {
  const folded = foldVariations([
    rows(["A", "B", "C"]),
    { kind: "pick", at: AT, round: 1, index: 3 },
    { kind: "round", at: AT, round: 1, stored: round(["A", "B"]) },
  ]);
  assertEquals(folded.phase, "ready");
  assertEquals(folded.picked, undefined);
});

Deno.test("streamed rows: a reply that fails partway keeps the rows and says the rest failed", () => {
  const folded = foldVariations([
    rows(["A", "B"]),
    { kind: "refused", at: AT, reason: "The rest of the reply failed." },
  ]);
  assertEquals(folded.phase, "ready");
  assertEquals(folded.arriving, undefined);
  assertEquals(folded.reason, "The rest of the reply failed.");
  assertEquals(folded.rounds[0]?.variations.length, 2);
});

Deno.test("streamed rows: rows that arrive after a discard are ignored", () => {
  const folded = foldVariations([{ kind: "discard", at: AT }, rows(["A"])]);
  assertEquals(folded.phase, "discarded");
  assertEquals(folded.rounds.length, 0);
});

Deno.test("streamed rows: a revise asked for while the rationales are pending waits through the closing round", () => {
  const folded = foldVariations([
    rows(["A", "B", "C"]),
    { kind: "revise", at: AT, round: 1, index: 2, note: "calmer" },
    { kind: "round", at: AT, round: 1, stored: round(["A", "B", "C"]) },
  ]);
  assertEquals(folded.phase, "generating");
  assertEquals(folded.pendingRevise, { note: "calmer", from: 2, round: 1 });
  assertEquals(folded.arriving, undefined);
});

Deno.test("streamed rows: the rows of the revised round answer the revise, and one of an older round do not", () => {
  const second = { ...round(["X"]), round: 2 };
  const answered = foldVariations([
    rows(["A", "B", "C"]),
    { kind: "revise", at: AT, round: 1, index: 1, note: "n" },
    { kind: "round", at: AT, round: 1, stored: round(["A", "B", "C"]) },
    { kind: "rows", at: AT, round: 2, stored: second, index: 3 },
  ]);
  assertEquals(answered.phase, "ready");
  assertEquals(answered.pendingRevise, undefined);
  assertEquals(answered.rounds.length, 2);
  assertEquals(answered.arriving, 2);
  const older = foldVariations([
    rows(["A", "B"]),
    { kind: "revise", at: AT, round: 1, index: 1, note: "n" },
    rows(["A", "B", "C"]),
  ]);
  assertEquals(older.phase, "generating");
  assertEquals(older.pendingRevise?.round, 1);
});
