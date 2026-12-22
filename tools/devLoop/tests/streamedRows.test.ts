import { assertEquals, assertStringIncludes } from "@std/assert";
import { RATIONALE_WORDS, type StoredRound } from "../../devFeedback/variations.ts";
import { VariationStore } from "../../devFeedback/variationStore.ts";
import { StreamedRows } from "../streamedRows.ts";
import { watchForPick } from "../stopWatch.ts";
import { temporaryStore } from "../../devFeedback/tests/fixtures.ts";

const ID = "fb-000001-abcdef";
const KIT = { tokens: new Set(["--space-4", "--space-2", "--radius-lg"]) };

const variation = (title: string, value: string, property = "padding", prop = "outline") => ({
  title,
  reason: "A calmer rhythm with a larger target.",
  props: [{ component: "Button", prop: "variant", value: prop }],
  rules: [{ selector: "&", declarations: [{ property, value }] }],
});

const rationale = (word: string) => ({
  changed: `${word} changed.`,
  why: `${word} why.`,
  accessibility: "none",
});

const REPLY = JSON.stringify({
  variations: [
    variation("Roomy padding", "var(--space-4)"),
    variation("Tight padding", "var(--space-2)", "padding", "ghost"),
    variation("Softer corners", "var(--radius-lg)", "border-radius", "solid"),
  ],
  rationales: [rationale("one"), rationale("two"), rationale("three")],
});

async function rowsOver(expected = 3) {
  const folder = await Deno.makeTempDir({ prefix: "devloop-rows-" });
  const store = new VariationStore(folder);
  const shown: number[] = [];
  const rows = new StreamedRows({
    store,
    threadId: ID,
    expected,
    kit: KIT,
    previewable: undefined,
    round: (variations, refused): StoredRound => ({ round: 1, variations, refused }),
    shown: (count) => Promise.resolve(shown.push(count)),
  });
  return { folder, store, rows, shown };
}

Deno.test("streamed rows: each variation is stored as it completes, then its rationale fills in", async () => {
  const { folder, store, rows, shown } = await rowsOver();
  try {
    const seen: Array<{ rows: number; arriving: number | undefined; why: string }> = [];
    for (let at = 0; at < REPLY.length; at += 9) {
      rows.feed(REPLY.slice(at, at + 9));
      await rows.settle();
      const folded = await store.fold(ID);
      const last = folded.rounds.at(-1);
      if (last !== undefined) {
        seen.push({
          rows: last.variations.length,
          arriving: folded.arriving,
          why: last.variations[0]?.rationale.why ?? "",
        });
      }
    }
    // Rows grew 1, 2, 3 while two were on the way, then one, then none; the first row's rationale came last.
    assertEquals([...new Set(seen.map((each) => each.rows))], [1, 2, 3]);
    assertEquals(seen[0]?.arriving, 2);
    assertEquals(seen[0]?.why, RATIONALE_WORDS.pending);
    assertEquals(seen.at(-1)?.why, "one why.");
    // Every row is in but the round is not closed until the reply ends.
    assertEquals(seen.at(-1)?.arriving, 0);
    assertEquals(shown.at(0), 1);
    const folded = await store.fold(ID);
    assertEquals(folded.phase, "ready");
    assertEquals(folded.rounds.length, 1);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("streamed rows: a variation the checks refuse is named and left out, and the rationale after it still reaches the right row", async () => {
  const { folder, store, rows } = await rowsOver();
  try {
    const bad = variation("Hidden", "none", "display");
    const reply = JSON.stringify({
      variations: [
        variation("Roomy padding", "var(--space-4)"),
        bad,
        variation("Tight padding", "var(--space-2)", "padding", "ghost"),
      ],
      rationales: [rationale("one"), rationale("two"), rationale("three")],
    });
    rows.feed(reply);
    await rows.settle();
    const round = (await store.fold(ID)).rounds.at(-1);
    assertEquals(round?.variations.map((each) => each.title), ["Roomy padding", "Tight padding"]);
    assertEquals(round?.variations[1]?.rationale.why, "three why.");
    assertStringIncludes(round?.refused[0] ?? "", "Variation 2 was left out");
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("streamed rows: text that is not a variation, a hostile object and more than were asked for store nothing", async () => {
  const { folder, store, rows } = await rowsOver(1);
  try {
    rows.feed(
      '{"variations":[{"title":1},{"title":"x","rules":"no","props":[]},{"__proto__":{"a":1}}',
    );
    rows.feed(`,${JSON.stringify(variation("Roomy padding", "var(--space-4)"))}`);
    rows.feed(
      `,${
        JSON.stringify(variation("Tight padding", "var(--space-2)", "padding", "ghost"))
      }],"rationales":[`,
    );
    await rows.settle();
    const round = (await store.fold(ID)).rounds.at(-1);
    assertEquals(round?.variations.map((each) => each.title), ["Roomy padding"]);
    assertEquals(rows.count, 1);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("streamed rows: a reply that breaks partway keeps the rows shown, and a refusal after them says the rest failed", async () => {
  const { folder, store, rows } = await rowsOver();
  try {
    rows.feed(REPLY.slice(0, REPLY.indexOf('"Tight padding"')));
    await rows.settle();
    assertEquals((await store.fold(ID)).arriving, 2);
    await store.append(ID, { kind: "refused", reason: "The reply ended early." });
    const folded = await store.fold(ID);
    assertEquals(folded.phase, "ready");
    assertEquals(folded.arriving, undefined);
    assertEquals(folded.reason, "The reply ended early.");
    assertEquals(folded.rounds.at(-1)?.variations.length, 1);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("streamed rows: the round event closes the streamed round and keeps a pick made on a row that had arrived", async () => {
  const { folder, store, rows } = await rowsOver();
  try {
    rows.feed(REPLY.slice(0, REPLY.indexOf('"Tight padding"')));
    await rows.settle();
    await store.append(ID, { kind: "pick", round: 1, index: 1 });
    assertEquals((await store.fold(ID)).phase, "picked");
    // The finished reply, as the loop stores it once the whole of it is read.
    const whole = JSON.parse(REPLY);
    const stored: StoredRound = {
      round: 1,
      variations: whole.variations.map((each: object, index: number) => ({
        ...each,
        rationale: whole.rationales[index],
      })),
      refused: [],
    };
    await store.append(ID, { kind: "round", round: 1, stored });
    // The pick stands: it was made on a row that is still in the closed round.
    const folded = await store.fold(ID);
    assertEquals(folded.phase, "picked");
    assertEquals(folded.picked, { round: 1, index: 1 });
    assertEquals(folded.rounds.length, 1);
    assertEquals(folded.rounds[0]?.variations.length, 3);
    assertEquals(folded.arriving, undefined);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("streamed rows: closed() says which rationales never arrived, and keeps the ones that did", async () => {
  const { folder, rows } = await rowsOver();
  try {
    rows.feed(REPLY.slice(0, REPLY.indexOf('"rationales"')));
    await rows.settle();
    const whole = rows.closed();
    assertEquals(whole.variations.length, 3);
    for (const row of whole.variations) assertEquals(row.rationale.why, RATIONALE_WORDS.missing);
    rows.feed(REPLY.slice(REPLY.indexOf('"rationales"'), REPLY.indexOf('"rationales"') + 90));
    rows.feed(REPLY.slice(REPLY.indexOf('"rationales"') + 90));
    await rows.settle();
    assertEquals(rows.closed().variations[0]?.rationale.why, "one why.");
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("watch for pick: a pick recorded on the thread aborts the reply, and a thread with none does not", async () => {
  const { store, root, done } = await temporaryStore();
  try {
    const id = ID;
    const variations = new VariationStore(root);
    const controller = new AbortController();
    const stop = watchForPick(store, id, controller);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await variations.append(id, { kind: "rows", round: 1, index: 3, stored: await oneRound() });
    await new Promise((resolve) => setTimeout(resolve, 400));
    assertEquals(controller.signal.aborted, false);
    await variations.append(id, { kind: "pick", round: 1, index: 1 });
    for (let wait = 0; wait < 30 && !controller.signal.aborted; wait++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assertEquals(controller.signal.aborted, true);
    stop();
  } finally {
    await done();
  }
});

Deno.test("watch for pick: a revise on the rows already in aborts the first reply, and not the reply that writes the revised round", async () => {
  const { store, root, done } = await temporaryStore();
  try {
    const variations = new VariationStore(root);
    await variations.append(ID, { kind: "rows", round: 1, index: 1, stored: await oneRound() });
    const first = new AbortController();
    const stopFirst = watchForPick(store, ID, first);
    const revised = new AbortController();
    const stopRevised = watchForPick(store, ID, revised, 2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await variations.append(ID, { kind: "revise", round: 1, index: 1, note: "calmer" });
    for (let wait = 0; wait < 30 && !first.signal.aborted; wait++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assertEquals(first.signal.aborted, true);
    assertEquals(revised.signal.aborted, false);
    stopFirst();
    stopRevised();
  } finally {
    await done();
  }
});

/**
 * A stored round of one variation, as a streamed round holds its first row.
 */
function oneRound(): Promise<StoredRound> {
  const { folder, rows, store } = { folder: "", rows: null, store: null };
  void folder;
  void rows;
  void store;
  return Promise.resolve({
    round: 1,
    variations: [{
      ...variation("Roomy padding", "var(--space-4)"),
      rationale: rationale("one"),
    }],
    refused: [],
  });
}
