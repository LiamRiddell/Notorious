/// <reference lib="dom" />
import { assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type ButtonRow,
  isPrimaryVariant,
  type PlacedButton,
  rowOrderProblems,
} from "../harness/buttonOrder.ts";

/**
 * A button 80 wide and 36 high, starting `left` pixels in, on the line that starts at `top`.
 */
function placed(
  label: string,
  variant: string,
  left: number,
  top = 0,
): PlacedButton {
  return { label, variant, left, right: left + 80, top, bottom: top + 36 };
}

/**
 * A row read left to right, or mirrored.
 */
function row(buttons: readonly PlacedButton[], direction = "ltr"): ButtonRow {
  return { direction, buttons };
}

Deno.test("button order: the primary last, on the right, keeps the rule", () => {
  const kept = row([
    placed("Cancel", "outline", 0),
    placed("Save", "default", 88),
  ]);
  assertEquals(rowOrderProblems(kept), []);
  const three = row([
    placed("Close vault", "outline", 0),
    placed("Try again", "outline", 88),
    placed("Locate", "default", 176),
  ]);
  assertEquals(rowOrderProblems(three), []);
});

Deno.test("button order: a primary on the left of a left to right row is named", () => {
  const broken = row([
    placed("Save", "default", 0),
    placed("Cancel", "outline", 88),
  ]);
  const problems = rowOrderProblems(broken);
  assertEquals(problems.length, 1);
  assertStringIncludes(
    problems[0] ?? "",
    '"Save" (default) comes before "Cancel" (outline)',
  );
  assertStringIncludes(problems[0] ?? "", "left to right");
});

Deno.test("button order: a mirrored row wants the primary on the left", () => {
  const mirrored = [
    placed("Save", "default", 0),
    placed("Cancel", "outline", 88),
  ];
  assertEquals(rowOrderProblems(row(mirrored, "rtl")), []);
  const unmirrored = [
    placed("Cancel", "outline", 0),
    placed("Save", "default", 88),
  ];
  const problems = rowOrderProblems(row(unmirrored, "rtl"));
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0] ?? "", "right to left");
});

Deno.test("button order: a destructive primary is held to the rule as ink is", () => {
  assertEquals(isPrimaryVariant("destructive"), true);
  const broken = row([
    placed("Remove", "destructive", 0),
    placed("Cancel", "outline", 88),
  ]);
  assertEquals(rowOrderProblems(broken).length, 1);
});

Deno.test("button order: a row with no primary, one button or nothing has no problem", () => {
  assertEquals(rowOrderProblems(row([])), []);
  assertEquals(rowOrderProblems(row([placed("Save", "default", 0)])), []);
  const quiet = row([
    placed("Copy", "outline", 0),
    placed("Undo", "ghost", 88),
  ]);
  assertEquals(rowOrderProblems(quiet), []);
  // Two primaries side by side break nothing between them.
  const both = row([
    placed("Keep", "default", 0),
    placed("Delete", "destructive", 88),
  ]);
  assertEquals(rowOrderProblems(both), []);
});

Deno.test("button order: a button wrapped to the next line is not after the primary", () => {
  const wrapped = row([
    placed("Save", "default", 300, 0),
    placed("Cancel", "outline", 0, 44),
  ]);
  assertEquals(rowOrderProblems(wrapped), []);
});

Deno.test("button order: a box that cannot be placed is left out, never a crash", () => {
  // A box with an edge that is not a number, an endless edge or no width, each after the primary.
  const odd: PlacedButton[] = [
    {
      label: "NaN",
      variant: "outline",
      left: NaN,
      right: 80,
      top: 0,
      bottom: 36,
    },
    {
      label: "Infinite",
      variant: "outline",
      left: 0,
      right: Infinity,
      top: 0,
      bottom: 36,
    },
    {
      label: "Flat",
      variant: "outline",
      left: 100,
      right: 100,
      top: 0,
      bottom: 36,
    },
    placed("Save", "default", 0),
  ];
  assertEquals(rowOrderProblems(row(odd)), []);
});

Deno.test("button order: hostile variants and directions are read as words only", () => {
  for (const word of [...PROTOTYPE_WORDS, "DEFAULT", " default", "dеfault"]) {
    assertEquals(isPrimaryVariant(word), false, word);
    const after = row(
      [placed("Save", "default", 0), placed(word, word, 88)],
      word,
    );
    // Anything but rtl reads left to right, and a word that is not a primary is an other.
    assertEquals(rowOrderProblems(after).length, 1, word);
  }
  const long = "<img src=x onerror=alert(1)>".repeat(1_000);
  const problems = rowOrderProblems(
    row([placed(long, "default", 0), placed("x", "ghost", 88)]),
  );
  assertEquals(problems.length, 1);
});
