/**
 * @module
 * The page's reading of a Code Mode run (#3559): a well-formed run reads, and a run that is too
 * long, holds a lone surrogate, names no phase or carries too many block ids is refused, so a core
 * that sends something odd is never drawn.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { CODE_MODE_RUN, MAX_RUN_BLOCK_IDS } from "../src/codeModeRunsView.ts";

const RUN = { id: 1, agent: "Rae", phase: "running", lines: 0, lastLine: "" };

Deno.test("code mode run: a well-formed run reads, with or without a preview", () => {
  assert(check(CODE_MODE_RUN, RUN).ok);
  const preview = { board: null, added: ["a"], changed: [], removed: [] };
  assert(check(CODE_MODE_RUN, { ...RUN, phase: "preview", preview }).ok);
});

Deno.test("code mode run: hostile runs are refused", () => {
  const refused: unknown[] = [
    { ...RUN, lastLine: "x".repeat(201) },
    { ...RUN, lastLine: "\ud800" },
    { ...RUN, phase: "paused" },
    { ...RUN, id: 0 },
    { ...RUN, lines: -1 },
    {
      ...RUN,
      phase: "preview",
      preview: {
        board: null,
        added: Array(MAX_RUN_BLOCK_IDS + 1).fill("a"),
        changed: [],
        removed: [],
      },
    },
    { ...RUN, agent: 5 },
    null,
  ];
  for (const run of refused) assertEquals(check(CODE_MODE_RUN, run).ok, false, JSON.stringify(run));
});
