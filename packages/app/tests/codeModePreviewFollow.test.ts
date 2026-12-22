/**
 * @module
 * Tests for the board following the core's Code Mode runs (#3560): only a preview of this board is
 * drawn, runs that fail or go are not, joined runs keep every id, the outlines go the moment the run
 * leaves the feed or the board is left, and a scene that throws is handed to the watchdog without
 * stopping the rest of the stop.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot } from "../src/types.ts";
import {
  followPreviewDifference,
  NO_PREVIEW,
  type PreviewRun,
  previewSetsOf,
} from "../src/codeModePreviewFollow.ts";

const preview = (board: string | null, added: string[], changed: string[], removed: string[]) =>
  ({ phase: "preview", preview: { board, added, changed, removed } }) satisfies PreviewRun;

Deno.test("preview sets: only a preview of this board counts", () => {
  const runs: PreviewRun[] = [
    preview("b1", ["a"], ["c"], ["r"]),
    preview("b2", ["x"], [], []),
    { phase: "running" },
    { phase: "failed", preview: { board: "b1", added: ["f"], changed: [], removed: [] } },
    preview(null, ["n"], [], []),
  ];
  assertEquals(previewSetsOf(runs, "b1"), { added: ["a"], changed: ["c"], removed: ["r"] });
  assertEquals(previewSetsOf(runs, "other"), NO_PREVIEW);
  assertEquals(previewSetsOf(undefined, "b1"), NO_PREVIEW);
  assertEquals(previewSetsOf([], "b1"), NO_PREVIEW);
});

Deno.test("preview sets: two previews of one board are joined, and prototype names are ids (hostile)", () => {
  const sets = previewSetsOf([
    preview("b1", ["a"], [], []),
    preview("b1", [...PROTOTYPE_WORDS], [], ["r"]),
  ], "b1");
  assertEquals(sets.added.length, 1 + PROTOTYPE_WORDS.length);
  assertEquals(sets.removed, ["r"]);
});

Deno.test("follow: with no run the outlines are cleared and stopping clears them again and runs alongside", () => {
  const shown: unknown[] = [];
  let alongside = 0;
  const stop = followPreviewDifference(
    { showDifference: (sets) => (shown.push(sets), true) },
    () => "b1",
    () => void (alongside += 1),
  );
  stop();
  assertEquals(shown, [NO_PREVIEW, NO_PREVIEW]);
  assertEquals(alongside, 1);
});

Deno.test("follow: a scene that throws is handed to the watchdog and the stop still runs alongside (fault injection)", () => {
  const handed: unknown[] = [];
  const kept = globalThis.reportError;
  globalThis.reportError = (error: unknown) => void handed.push(error);
  let alongside = 0;
  try {
    const stop = followPreviewDifference(
      {
        showDifference: () => {
          throw new RangeError("scene is gone");
        },
      },
      () => "b1",
      () => void (alongside += 1),
    );
    stop();
  } finally {
    globalThis.reportError = kept;
  }
  assertEquals(handed.length, 2);
  assertEquals(alongside, 1);
});

const SNAPSHOT: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};

Deno.test("follow: the outlines show when a preview run arrives and go the moment it leaves the feed", () => {
  const shown: unknown[] = [];
  useAppStore.setState({ app: { ...SNAPSHOT, codeModeRuns: [] } });
  const stop = followPreviewDifference(
    { showDifference: (sets: unknown) => (shown.push(sets), true) },
    () => "b1",
    () => {},
  );
  const run = { id: 1, agent: "Rae", phase: "preview" as const, lines: 2, lastLine: "done" };
  useAppStore.setState({
    app: {
      ...SNAPSHOT,
      codeModeRuns: [{
        ...run,
        preview: { board: "b1", added: [], changed: ["c"], removed: ["r"] },
      }],
    },
  });
  assertEquals(shown.at(-1), { added: [], changed: ["c"], removed: ["r"] });
  // The run leaves the feed (ended and aged out, canceled or its client gone).
  useAppStore.setState({ app: { ...SNAPSHOT, codeModeRuns: [] } });
  assertEquals(shown.at(-1), NO_PREVIEW);
  // After the stop nothing more is shown.
  stop();
  const told = shown.length;
  useAppStore.setState({
    app: {
      ...SNAPSHOT,
      codeModeRuns: [{ ...run, preview: { board: "b1", added: ["a"], changed: [], removed: [] } }],
    },
  });
  assertEquals(shown.length, told);
  useAppStore.setState({ app: null });
});
