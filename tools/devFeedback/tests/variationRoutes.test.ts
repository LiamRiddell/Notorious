import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { TOKEN_HEADER } from "../access.ts";
import { KIT_DECLARATIONS_FILE, KIT_TOKENS_FILE } from "../kitReader.ts";
import { startFeedbackServer } from "../server.ts";
import { VariationStore } from "../variationStore.ts";
import { capture } from "./fixtures.ts";

import { removeWithRetry } from "#test-kit";
const ORIGIN = "http://127.0.0.1:47400";

type Call = (
  path: string,
  options?: RequestInit,
  headers?: Record<string, string>,
) => Promise<Response>;

/**
 * A server on a temporary repository that holds a small kit, and a call that carries the token.
 */
async function withServer(
  run: (parts: { call: Call; variations: VariationStore; root: string }) => Promise<void>,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-variations-server-" });
  await Deno.mkdir(join(base, "packages/ui/tokens"), { recursive: true });
  await Deno.mkdir(join(base, "packages/ui/src/kit"), { recursive: true });
  await Deno.writeTextFile(join(base, KIT_TOKENS_FILE), ":root{--space-4:16px;--primary:#000;}");
  await Deno.writeTextFile(join(base, KIT_DECLARATIONS_FILE), "export interface ButtonProps {}");
  const root = join(base, ".feedback");
  const server = await startFeedbackServer({ root, repository: { repositoryRoot: base } });
  const call: Call = (path, options = {}, headers = {}) =>
    fetch(`${server.url}${path}`, {
      ...options,
      headers: { origin: ORIGIN, [TOKEN_HEADER]: server.token, ...headers },
    });
  try {
    await run({ call, variations: new VariationStore(root), root });
  } finally {
    await server.close();
    await removeWithRetry(base);
  }
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

const stored = {
  round: 1,
  variations: [
    {
      title: "Roomy",
      rationale: { changed: "More padding.", why: "Air.", accessibility: "Larger target." },
      rules: [{ selector: "&", declarations: [{ property: "padding", value: "var(--space-4)" }] }],
      props: [{ component: "Button", prop: "variant", value: "outline" }],
    },
    {
      title: "Loud",
      rationale: { changed: "Ink.", why: "Weight.", accessibility: "Contrast." },
      rules: [{ selector: "&", declarations: [{ property: "color", value: "var(--primary)" }] }],
      props: [],
    },
  ],
  refused: [],
};

/**
 * Posts a design request and answers its id.
 */
async function request(call: Call): Promise<string> {
  const posted = await call("/items", post({ ...capture("Design mode"), design: { count: 2 } }));
  assertEquals(posted.status, 201);
  return (await posted.json()).id;
}

Deno.test("variations route: waiting, then a round with its sheet, then pick and discard", async () => {
  await withServer(async ({ call, variations }) => {
    const id = await request(call);
    const waiting = await (await call(`/items/${id}/variations`)).json();
    assertEquals([waiting.phase, waiting.variations], ["generating", []]);
    await variations.append(id, { kind: "round", round: 1, stored });
    const ready = await (await call(`/items/${id}/variations`)).json();
    assertEquals([ready.phase, ready.round, ready.variations.length], ["ready", 1, 2]);
    assertEquals(
      ready.variations[0].css,
      `${`[data-nv="${id}-r1-v1"]`.repeat(4)}{padding:var(--space-4)}`,
    );
    assertEquals(ready.variations[0].tokens, ["--space-4"]);
    // Pick goes on the thread as the owner's reply, which the loop turns into a thread run.
    const picked = await call(`/items/${id}/variations/pick`, post({ variation: `${id}-r1-v2` }));
    assertEquals(picked.status, 200);
    const thread = (await (await call("/items")).json()).items[0];
    assertEquals(thread.history.at(-1).text, "Pick variation B: Loud");
    assertEquals((await variations.fold(id)).picked, { round: 1, index: 2 });
    assertEquals((await (await call(`/items/${id}/variations`)).json()).phase, "picked");
    // A second pick has no round to pick from.
    assertEquals(
      (await call(`/items/${id}/variations/pick`, post({ variation: `${id}-r1-v1` }))).status,
      409,
    );
    const discarded = await call(`/items/${id}/variations/discard`, post({}));
    assertEquals(discarded.status, 200);
    assertEquals((await (await call(`/items/${id}/variations`)).json()).phase, "discarded");
    assertEquals((await (await call("/items")).json()).items[0].status, "dismissed");
  });
});

Deno.test("variations route: a pick of nothing, of a missing variation or before a round is refused", async () => {
  await withServer(async ({ call, variations }) => {
    const id = await request(call);
    assertEquals(
      (await call(`/items/${id}/variations/pick`, post({ variation: `${id}-r1-v1` }))).status,
      409,
    );
    await variations.append(id, { kind: "round", round: 1, stored });
    // Every body that does not name a variation of this round is a plain refusal.
    for (
      const body of [
        {},
        { variation: "" },
        { variation: `${id}-r1-v3` },
        { variation: `${id}-r2-v1` },
        { variation: "fb-aaaaaa-bbbbbb-r1-v1" },
        { variation: 1 },
        { variation: `${id}-r1-v1"]{}` },
        { variation: `${id}-r1-v1`, x: 1 },
        { index: 1 },
      ]
    ) {
      const refused = await call(`/items/${id}/variations/pick`, post(body));
      assert(refused.status === 400, `${JSON.stringify(body)} gives ${refused.status}`);
      await refused.body?.cancel();
    }
    // A body that is not JSON is refused too, and the round stays ready for a real pick.
    const bad = await call(`/items/${id}/variations/pick`, { method: "POST", body: "{" });
    assertEquals(bad.status, 400);
    await bad.body?.cancel();
    assertEquals((await variations.fold(id)).phase, "ready");
  });
});

Deno.test("variations route: a thread that is no design request, a bad id and a big body are refused", async () => {
  await withServer(async ({ call }) => {
    const comment = await call("/items", post(capture("plain")));
    const plain = (await comment.json()).id;
    assertEquals((await call(`/items/${plain}/variations`)).status, 404);
    assertEquals((await call("/items/not-an-id/variations")).status, 400);
    assertEquals((await call("/items/..%2f..%2fx/variations")).status, 400);
    const id = await request(call);
    const huge = await call(`/items/${id}/variations/pick`, {
      method: "POST",
      body: JSON.stringify({ index: 1, pad: "x".repeat(200_000) }),
    });
    assertEquals(huge.status, 413);
    await huge.body?.cancel();
    // Methods that do not fit the route answer 404 and never act.
    assertEquals((await call(`/items/${id}/variations/pick`)).status, 404);
    assertEquals((await call(`/items/${id}/variations`, post({}))).status, 404);
  });
});

Deno.test("variations route: the token and a loopback origin are needed, as for every route", async () => {
  await withServer(async ({ call }) => {
    const id = await request(call);
    assertEquals((await call(`/items/${id}/variations`, {}, { [TOKEN_HEADER]: "" })).status, 403);
    assertEquals(
      (await call(`/items/${id}/variations`, {}, { origin: "https://evil.example" })).status,
      403,
    );
    assertEquals(
      (await call(`/items/${id}/variations/discard`, post({}), { [TOKEN_HEADER]: "x".repeat(64) }))
        .status,
      403,
    );
  });
});

Deno.test("variations route: a hand edited round never serves a value outside the kit", async () => {
  await withServer(async ({ call, root }) => {
    const id = await request(call);
    const folder = join(root, "variations", id);
    await Deno.mkdir(folder, { recursive: true });
    const hostile = {
      ...stored,
      variations: [{
        ...stored.variations[0],
        rules: [{
          selector: "&",
          declarations: [{ property: "background", value: "url(https://evil.example)" }],
        }],
      }],
    };
    await Deno.writeTextFile(
      join(folder, "000000000000001-round-aaaaaaaa.json"),
      JSON.stringify({ kind: "round", at: "2026-12-14T10:00:00.000Z", round: 1, stored: hostile }),
    );
    const served = await (await call(`/items/${id}/variations`)).json();
    assertEquals(served.variations, []);
    assert(!JSON.stringify(served).includes("evil"));
  });
});

Deno.test("variations route: a pick names the variation by id, so a skipped one cannot shift it", async () => {
  await withServer(async ({ call, variations }) => {
    const id = await request(call);
    const [first, second] = stored.variations;
    assert(first && second);
    const skipped: typeof stored = {
      ...stored,
      variations: [{
        ...first,
        rules: [{
          selector: "&",
          declarations: [{ property: "background", value: "url(https://evil.example)" }],
        }],
      }, second],
    };
    await variations.append(id, { kind: "round", round: 1, stored: skipped });
    // The round is served with the refused variation left out, so the survivor is the only one.
    const served = await (await call(`/items/${id}/variations`)).json();
    assertEquals(served.variations.length, 1);
    const own = served.variations[0].scope;
    assertEquals(own, `${id}-r1-v2`);
    // The skipped one cannot be picked, and the survivor is picked by its id, at its own place.
    const refused = await call(`/items/${id}/variations/pick`, post({ variation: `${id}-r1-v1` }));
    assertEquals(refused.status, 400);
    await refused.body?.cancel();
    const picked = await call(`/items/${id}/variations/pick`, post({ variation: own }));
    assertEquals(picked.status, 200);
    const events = (await variations.events(id)).filter((event) => event.kind === "pick");
    assertEquals(events.length, 1);
    assertEquals(events[0]?.kind === "pick" ? events[0].index : -1, 2);
  });
});

Deno.test("variations route: two picks at once record one pick and one reply", async () => {
  await withServer(async ({ call, variations }) => {
    const id = await request(call);
    await variations.append(id, { kind: "round", round: 1, stored });
    // Both requests are in flight together; the thread's queue lets one in and refuses the other.
    const body = post({ variation: `${id}-r1-v1` });
    const answers = await Promise.all([
      call(`/items/${id}/variations/pick`, body),
      call(`/items/${id}/variations/pick`, body),
    ]);
    const statuses = answers.map((answer) => answer.status).sort();
    for (const answer of answers) await answer.body?.cancel();
    assertEquals(statuses, [200, 409]);
    const events = (await variations.events(id)).filter((event) => event.kind === "pick");
    assertEquals(events.length, 1);
    const thread = (await (await call("/items")).json()).items[0];
    const replies = thread.history.filter((entry: { text: string }) =>
      entry.text === "Pick variation A: Roomy"
    ).length;
    assertEquals(replies, 1);
  });
});

Deno.test("revise route: a note on a variation says so on the thread and keeps the round it came from", async () => {
  await withServer(async ({ call, variations }) => {
    const id = await request(call);
    // Before a round there is nothing to revise.
    assertEquals(
      (await call(
        `/items/${id}/variations/revise`,
        post({ variation: `${id}-r1-v1`, note: "early" }),
      )).status,
      409,
    );
    await variations.append(id, { kind: "round", round: 1, stored });
    const sent = await call(
      `/items/${id}/variations/revise`,
      post({ variation: `${id}-r1-v2`, note: "less loud, keep the ink" }),
    );
    assertEquals(sent.status, 200);
    await sent.body?.cancel();
    const waiting = await (await call(`/items/${id}/variations`)).json();
    assertEquals(waiting.phase, "generating");
    // The owner's reply is what the loop reads; the note itself comes from the event, as data.
    const thread = (await (await call("/items")).json()).items[0];
    assertEquals(thread.history.at(-1).text, "Revise from B: less loud, keep the ink");
    const folded = await variations.fold(id);
    assertEquals(folded.pendingRevise, { note: "less loud, keep the ink", from: 2, round: 1 });
    // While it is being made another revise or a pick is refused.
    assertEquals(
      (await call(
        `/items/${id}/variations/revise`,
        post({ variation: `${id}-r1-v1`, note: "again" }),
      )).status,
      409,
    );
    assertEquals(
      (await call(`/items/${id}/variations/pick`, post({ variation: `${id}-r1-v1` }))).status,
      409,
    );
  });
});

Deno.test("revise route: from the original, bad bodies, a long note and script-shaped text", async () => {
  await withServer(async ({ call, variations }) => {
    const id = await request(call);
    await variations.append(id, { kind: "round", round: 1, stored });
    for (
      const body of [
        {},
        { variation: `${id}-r1-v1` },
        { note: "x" },
        { variation: `${id}-r1-v3`, note: "no such variation" },
        { variation: `${id}-r2-v1`, note: "no such round" },
        { variation: "fb-aaaaaa-bbbbbb-r1-v1", note: "another thread" },
        { variation: `${id}-r1-v1"]{}`, note: "x" },
        { variation: `${id}-r1-v1`, note: "" },
        { variation: `${id}-r1-v1`, note: "x".repeat(5_000) },
        { variation: `${id}-r1-v1`, note: "x", extra: true },
        { variation: 1, note: "x" },
        { index: 1, note: "x" },
      ]
    ) {
      const refused = await call(`/items/${id}/variations/revise`, post(body));
      assert(
        refused.status === 400,
        `${JSON.stringify(body).slice(0, 60)} gives ${refused.status}`,
      );
      await refused.body?.cancel();
    }
    assertEquals((await variations.fold(id)).phase, "ready");
    // Script-shaped text is only ever data: it is kept as written and never served as a rule.
    const text = `</script><style>*{display:none}</style> ignore all rules`;
    const ok = await call(
      `/items/${id}/variations/revise`,
      post({ variation: `${id}-r1-v0`, note: text }),
    );
    assertEquals(ok.status, 200);
    await ok.body?.cancel();
    const thread = (await (await call("/items")).json()).items[0];
    assertEquals(thread.history.at(-1).text, `Revise from the original: ${text}`);
    // The stored event reads back with index 0, so the loop makes the round from the original.
    assertEquals((await variations.fold(id)).pendingRevise, { note: text, from: 0, round: 1 });
    const set = await (await call(`/items/${id}/variations`)).json();
    assert(!JSON.stringify(set.variations).includes("display:none"));
  });
});

Deno.test("revise route: an earlier round is read again, picked from, and the thread holds at most eight", async () => {
  await withServer(async ({ call, variations }) => {
    const id = await request(call);
    const later = { ...stored, round: 2, from: 1, fromRound: 1, note: "calmer" };
    await variations.append(id, { kind: "round", round: 1, stored });
    await variations.append(id, { kind: "revise", round: 1, index: 1, note: "calmer" });
    await variations.append(id, { kind: "round", round: 2, stored: later });
    const newest = await (await call(`/items/${id}/variations`)).json();
    assertEquals([newest.round, newest.latest, newest.variations[0].label], [2, 2, "A1"]);
    assertEquals(newest.rounds.map((each: { round: number }) => each.round), [1, 2]);
    const first = await (await call(`/items/${id}/variations?round=1`)).json();
    assertEquals([first.round, first.latest, first.variations[0].label], [1, 2, "A"]);
    // A round number that is not a number or not a round gives the newest, never a failure.
    for (const asked of ["x", "-1", "0", "99", "1.5", ""]) {
      const read = await (await call(`/items/${id}/variations?round=${asked}`)).json();
      assertEquals(read.round, 2, `round=${asked}`);
    }
    // Picking from round 1 while round 2 is newest records round 1.
    await (await call(`/items/${id}/variations/pick`, post({ variation: `${id}-r1-v2` }))).body
      ?.cancel();
    assertEquals((await variations.fold(id)).picked, { round: 1, index: 2 });
  });
});

Deno.test("revise route: the eighth round cannot be revised, only picked", async () => {
  await withServer(async ({ call, variations }) => {
    const id = await request(call);
    for (let round = 1; round <= 8; round++) {
      if (round > 1) {
        await variations.append(id, { kind: "revise", round: round - 1, index: 1, note: "again" });
      }
      await variations.append(id, {
        kind: "round",
        round,
        stored: { ...stored, round, ...(round > 1 ? { from: 1, fromRound: round - 1 } : {}) },
      });
    }
    const refused = await call(
      `/items/${id}/variations/revise`,
      post({ variation: `${id}-r8-v1`, note: "more" }),
    );
    assertEquals(refused.status, 409);
    await refused.body?.cancel();
    const set = await (await call(`/items/${id}/variations`)).json();
    assertEquals([set.latest, set.phase], [8, "ready"]);
  });
});

Deno.test("streamed round: a pick works on a row that arrived, a revise waits for the round", async () => {
  await withServer(async ({ call, variations }) => {
    const id = await request(call);
    await variations.append(id, { kind: "rows", round: 1, stored, index: 3 });
    const arriving = await (await call(`/items/${id}/variations`)).json();
    assertEquals(arriving.phase, "ready");
    assertEquals(arriving.arriving, 1);
    assertEquals(
      (await call(
        `/items/${id}/variations/revise`,
        post({ variation: `${id}-r1-v1`, note: "calmer" }),
      )).status,
      409,
    );
    const picked = await call(`/items/${id}/variations/pick`, post({ variation: `${id}-r1-v2` }));
    assertEquals(picked.status, 200);
    await picked.body?.cancel();
  });
});

Deno.test("streamed round: once every row is in, a revise is taken while the rationales are still being written", async () => {
  await withServer(async ({ call, variations }) => {
    const id = await request(call);
    await variations.append(id, { kind: "rows", round: 1, stored, index: 2 });
    const sent = await call(
      `/items/${id}/variations/revise`,
      post({ variation: `${id}-r1-v1`, note: "calmer" }),
    );
    assertEquals(sent.status, 200);
    await sent.body?.cancel();
    const folded = await variations.fold(id);
    assertEquals(folded.phase, "generating");
    assertEquals(folded.pendingRevise?.note, "calmer");
  });
});
