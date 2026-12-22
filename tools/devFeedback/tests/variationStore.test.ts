import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { foldVariations, variationSetOf } from "../variationFold.ts";
import { VariationStore } from "../variationStore.ts";
import { VARIATIONS_FOLDER } from "../variationStore.ts";
import { type VariationKit } from "../variations.ts";
import { roundLabels } from "../variationSet.ts";
import { temporaryStore } from "./fixtures.ts";

const THREAD = "fb-abc123-0a1b2c";
const KIT: VariationKit = { tokens: new Set(["--space-4", "--primary"]) };

const round = (number: number, note?: string) => ({
  round: number,
  ...(note === undefined ? {} : { note, from: 1 }),
  variations: [{
    title: "Roomy",
    rationale: { changed: "More padding.", why: "Air.", accessibility: "Larger target." },
    rules: [{ selector: "&", declarations: [{ property: "padding", value: "var(--space-4)" }] }],
    props: [],
  }],
  refused: [],
});

Deno.test("fold: a round is ready, a pick is picked, applied closes it, discard ends it", async () => {
  const { root, done } = await temporaryStore();
  try {
    const store = new VariationStore(root);
    assertEquals((await store.fold(THREAD)).phase, "none");
    await store.append(THREAD, { kind: "round", round: 1, stored: round(1) });
    assertEquals((await store.fold(THREAD)).phase, "ready");
    await store.append(THREAD, { kind: "pick", round: 1, index: 1 });
    const picked = await store.fold(THREAD);
    assertEquals([picked.phase, picked.picked], ["picked", { round: 1, index: 1 }]);
    await store.append(THREAD, { kind: "applied", round: 1, index: 1 });
    assertEquals((await store.fold(THREAD)).phase, "applied");
    await store.append(THREAD, { kind: "discard" });
    assertEquals((await store.fold(THREAD)).phase, "discarded");
  } finally {
    await done();
  }
});

Deno.test("fold: a pick before a round, a second pick and an applied without a pick change nothing", () => {
  const at = "2026-12-14T10:00:00.000Z";
  const events = [
    { kind: "pick", at, round: 1, index: 1 },
    { kind: "applied", at, round: 1, index: 1 },
    { kind: "round", at, round: 1, stored: round(1) },
    { kind: "applied", at, round: 1, index: 1 },
    { kind: "refused", at, reason: "late" },
  ] as const;
  assertEquals(foldVariations(events.slice(0, 2)).phase, "none");
  assertEquals(foldVariations(events.slice(0, 4)).phase, "ready");
  // A refusal after a round is the latest word.
  const refused = foldVariations(events);
  assertEquals([refused.phase, refused.reason], ["refused", "late"]);
});

Deno.test("fold: a revise waits for its round, and a later round clears it", () => {
  const at = "2026-12-14T10:00:00.000Z";
  const base = [{ kind: "round", at, round: 1, stored: round(1) }] as const;
  const revised = foldVariations([...base, { kind: "revise", at, index: 1, note: "tighter" }]);
  assertEquals([revised.phase, revised.pendingRevise], ["generating", {
    note: "tighter",
    from: 1,
    round: 1,
  }]);
  const next = foldVariations([
    ...base,
    { kind: "revise", at, index: 1, note: "tighter" },
    { kind: "round", at, round: 2, stored: round(2, "tighter") },
  ]);
  assertEquals([next.phase, next.rounds.length, next.pendingRevise], ["ready", 2, undefined]);
});

Deno.test("store: a hand edited, hostile or half written file is skipped, never shown", async () => {
  const { root, done } = await temporaryStore();
  try {
    const store = new VariationStore(root);
    await store.append(THREAD, { kind: "round", round: 1, stored: round(1) });
    const folder = join(root, VARIATIONS_FOLDER, THREAD);
    await Deno.writeTextFile(join(folder, "000000000000009-round-bad.json"), "{");
    await Deno.writeTextFile(
      join(folder, "000000000000010-round-bad.json"),
      JSON.stringify({ kind: "round", at: "x", __proto__: { a: 1 } }),
    );
    await Deno.writeTextFile(join(folder, "notes.txt"), "not an event");
    const folded = await store.fold(THREAD);
    assertEquals([folded.phase, folded.rounds.length], ["ready", 1]);
  } finally {
    await done();
  }
});

Deno.test("store: a thread id that is not an item id never becomes a path", async () => {
  const { root, done } = await temporaryStore();
  try {
    const store = new VariationStore(root);
    for (
      const bad of ["../x", "fb-../..", "", "a/b", "fb-abc123-0a1b2c/../../x", "FB-ABC123-0A1B2C"]
    ) {
      let refused = false;
      try {
        await store.append(bad, { kind: "discard" });
      } catch (error) {
        refused = error instanceof Error;
      }
      assert(refused, `${bad} is refused`);
    }
  } finally {
    await done();
  }
});

Deno.test("variationSetOf: the page reads the newest round with its sheet, judged against the kit", () => {
  const folded = foldVariations([
    { kind: "round", at: "2026-12-14T10:00:00.000Z", round: 1, stored: round(1) },
    { kind: "round", at: "2026-12-14T10:00:01.000Z", round: 2, stored: round(2, "tighter") },
  ]);
  const set = variationSetOf(THREAD, folded, KIT);
  assertEquals([set.phase, set.round, set.note, set.from], ["ready", 2, "tighter", 1]);
  assertEquals(set.variations[0]?.scope, `${THREAD}-r2-v1`);
  assert(set.variations[0]?.css.startsWith(`[data-nv="${THREAD}-r2-v1"]`));
  // Judged against a kit that lacks the token, nothing is served.
  assertEquals(variationSetOf(THREAD, folded, { tokens: new Set() }).variations, []);
});

Deno.test("fold: a round that arrives after a discard is ignored", () => {
  const stored = { round: 2, variations: [], refused: [] };
  const folded = foldVariations([
    { kind: "discard", at: "2026-12-14T10:00:00.000Z" },
    { kind: "round", at: "2026-12-14T10:00:01.000Z", round: 2, stored },
  ]);
  assertEquals(folded.phase, "discarded");
});

const revisedRound = (number: number, from: number, fromRound: number, note: string) => ({
  ...round(number, note),
  from,
  fromRound,
  variations: [round(number).variations[0], round(number).variations[0]].flatMap((one) =>
    one === undefined ? [] : [one]
  ),
});

Deno.test("rounds: every round is kept, labeled after what it was made from, and any can be shown", () => {
  const events = [
    { at: "2026-12-14T10:00:00.000Z", kind: "round", round: 1, stored: round(1) },
    { at: "2026-12-14T10:01:00.000Z", kind: "revise", round: 1, index: 1, note: "calmer" },
    {
      at: "2026-12-14T10:02:00.000Z",
      kind: "round",
      round: 2,
      stored: revisedRound(2, 1, 1, "calmer"),
    },
    { at: "2026-12-14T10:03:00.000Z", kind: "revise", round: 2, index: 2, note: "rounder" },
    {
      at: "2026-12-14T10:04:00.000Z",
      kind: "round",
      round: 3,
      stored: revisedRound(3, 2, 2, "rounder"),
    },
  ] as const;
  const folded = foldVariations(events);
  assertEquals([folded.phase, folded.rounds.length], ["ready", 3]);
  const newest = variationSetOf(THREAD, folded, KIT);
  assertEquals([newest.round, newest.latest], [3, 3]);
  assertEquals(newest.variations.map((one) => one.label), ["A21", "A22"]);
  assertEquals(newest.rounds.map((each) => [each.round, each.note, each.fromLabel]), [
    [1, undefined, undefined],
    [2, "calmer", "A"],
    [3, "rounder", "A2"],
  ]);
  // An earlier round is read again with its own scope, so its look can be worn.
  const first = variationSetOf(THREAD, folded, KIT, 1);
  assertEquals([first.round, first.latest, first.variations.map((one) => one.label)], [1, 3, [
    "A",
  ]]);
  assert(first.variations[0]?.scope.endsWith("-r1-v1"));
  // A round that does not exist falls back to the newest instead of failing.
  assertEquals(variationSetOf(THREAD, folded, KIT, 99).round, 3);
});

Deno.test("rounds: a revise from the original is labeled O, and a refused revise leaves the rounds ready", () => {
  const original = foldVariations([
    { at: "2026-12-14T10:00:00.000Z", kind: "round", round: 1, stored: round(1) },
    { at: "2026-12-14T10:01:00.000Z", kind: "revise", round: 1, index: 0, note: "start over" },
  ]);
  assertEquals(original.phase, "generating");
  assertEquals(original.pendingRevise, { note: "start over", from: 0, round: 1 });
  const refused = foldVariations([
    { at: "2026-12-14T10:00:00.000Z", kind: "round", round: 1, stored: round(1) },
    { at: "2026-12-14T10:01:00.000Z", kind: "revise", round: 1, index: 1, note: "calmer" },
    { at: "2026-12-14T10:02:00.000Z", kind: "refused", reason: "The reply was not valid JSON." },
  ]);
  // The owner still has round 1 and is told why the new one did not come.
  assertEquals([refused.phase, refused.rounds.length, refused.pendingRevise], [
    "ready",
    1,
    undefined,
  ]);
  assertEquals(variationSetOf(THREAD, refused, KIT).reason, "The reply was not valid JSON.");
  // A refusal with no round at all is still a whole refusal.
  assertEquals(
    foldVariations([{ at: "2026-12-14T10:00:00.000Z", kind: "refused", reason: "No." }]).phase,
    "refused",
  );
  // A revise only counts on a ready round: before one, after a pick and after a discard it does nothing.
  const none = foldVariations([
    { at: "2026-12-14T10:00:00.000Z", kind: "revise", round: 1, index: 1, note: "early" },
  ]);
  assertEquals([none.phase, none.pendingRevise], ["none", undefined]);
});

Deno.test("roundLabels: letters, then the label of the base with the place, and bad bases fall back", () => {
  const variations = [round(1).variations[0], round(1).variations[0], round(1).variations[0]]
    .flatMap((one) => one === undefined ? [] : [one]);
  assertEquals(roundLabels([{ round: 1, variations }]), [["A", "B", "C"]]);
  assertEquals(
    roundLabels([
      { round: 1, variations },
      { round: 2, from: 2, fromRound: 1, variations },
      { round: 3, from: 3, fromRound: 2, variations },
      { round: 4, from: 0, variations },
    ]),
    [["A", "B", "C"], ["B1", "B2", "B3"], ["B31", "B32", "B33"], ["O1", "O2", "O3"]],
  );
  // A base that is not there (an edited file) falls back to letters, made different by a prime.
  assertEquals(roundLabels([{ round: 1, variations }, { round: 2, from: 9, variations }])[1], [
    "A\u2032",
    "B\u2032",
    "C\u2032",
  ]);
  assertEquals(roundLabels([]), []);
});

Deno.test("roundLabels: two rounds made from the same base never share a label", () => {
  const variations = [round(1).variations[0], round(1).variations[0]]
    .flatMap((one) => one === undefined ? [] : [one]);
  const labels = roundLabels([
    { round: 1, variations },
    { round: 2, from: 2, fromRound: 1, variations },
    { round: 3, from: 2, fromRound: 1, variations },
    { round: 4, from: 0, variations },
    { round: 5, from: 0, variations },
  ]);
  assertEquals(labels, [["A", "B"], ["B1", "B2"], ["B1\u2032", "B2\u2032"], ["O1", "O2"], [
    "O1\u2032",
    "O2\u2032",
  ]]);
  const all = labels.flat();
  assertEquals(new Set(all).size, all.length);
});

Deno.test("fold: an unapplied pick brings the round back with its reason, and only a pick can be unapplied", () => {
  const at = "2026-12-14T10:00:00.000Z";
  const base = [{ kind: "round", at, round: 1, stored: round(1) }] as const;
  const unapplied = {
    kind: "unapplied",
    at,
    round: 1,
    index: 1,
    reason: "Nothing was written.",
  } as const;
  // Without a pick it changes nothing.
  assertEquals(foldVariations([...base, unapplied]).reason, undefined);
  const back = foldVariations([...base, { kind: "pick", at, round: 1, index: 1 }, unapplied]);
  assertEquals([back.phase, back.picked, back.reason], [
    "ready",
    undefined,
    "Nothing was written.",
  ]);
  // The owner can pick again, and a later applied then closes it.
  const again = foldVariations([
    ...base,
    { kind: "pick", at, round: 1, index: 1 },
    unapplied,
    { kind: "pick", at, round: 1, index: 1 },
    { kind: "applied", at, round: 1, index: 1 },
  ]);
  assertEquals(again.phase, "applied");
});

Deno.test("variation store: events written in the same millisecond fold in the order they were written", async () => {
  const folder = await Deno.makeTempDir({ prefix: "variation-order-" });
  try {
    const store = new VariationStore(folder);
    const id = "fb-000001-abcdef";
    for (let index = 0; index < 30; index++) {
      await store.append(id, { kind: "pick", round: 1, index: (index % 5) + 1 });
    }
    const events = await store.events(id);
    assertEquals(
      events.map((event) => event.index),
      Array.from({ length: 30 }, (_, index) => (index % 5) + 1),
    );
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
