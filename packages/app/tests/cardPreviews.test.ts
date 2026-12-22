/**
 * @module
 * The cached preview pictures on Home's cards (#160, ADR-0266): `CardPreviews` reads a board's
 * picture once, through the command's answer checked again, shows none for a board that has none,
 * runs at most four reads at once, keeps at most 120 addresses and lets the least recently used go,
 * and lets everything go when closed. Hostile: a core that answers anything but a preview, a
 * picture of the other look, base64 that is not base64, boards named like inherited properties,
 * and a core that throws or never answers while the page closes.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { BridgeError } from "../src/bridge.ts";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ADDRESSES_KEPT, CardPreviews, READS_AT_ONCE } from "../src/cardPreviews.ts";

/**
 * A preview as the core answers one.
 */
function preview(look: "light" | "dark" = "light", fields: Record<string, unknown> = {}): unknown {
  return {
    preview: {
      look,
      seq: 3,
      area: { x: 0, y: 0, w: 640, h: 384 },
      width: 640,
      height: 384,
      data: "iVBORw0K",
      ...fields,
    },
  };
}

/**
 * Previews over a stand-in core: each read is answered by `answer`, each address is numbered, and
 * what was made and let go is kept.
 */
function previews(answer: (board: string, look: string) => Promise<unknown>) {
  // What the page made and let go, what the core was asked, and how many reads ran at once.
  const made: string[] = [];
  const revoked: string[] = [];
  const reads: string[] = [];
  let running = 0;
  let most = 0;
  const subject = new CardPreviews({
    read: async (board, look) => {
      reads.push(`${look}:${board}`);
      running++;
      most = Math.max(most, running);
      try {
        return await answer(board, look);
      } finally {
        running--;
      }
    },
    address: (data) => {
      if (data.includes("!")) return null;
      const url = `blob:picture/${made.length}`;
      made.push(url);
      return url;
    },
    revoke: (url) => void revoked.push(url),
  });
  return { subject, made, revoked, reads, most: () => most };
}

Deno.test("card previews: a board with a picture gets an address, read once", async () => {
  const { subject, reads, made } = previews(() => Promise.resolve(preview()));
  assertEquals(await subject.request("b1", "light"), "blob:picture/0");
  assertEquals(await subject.request("b1", "light"), "blob:picture/0");
  assertEquals(subject.peek("b1", "light"), "blob:picture/0");
  assertEquals([reads, made.length], [["light:b1"], 1]);
});

Deno.test("card previews: a board with none, or only in the other look, keeps its miniature", async () => {
  const { subject } = previews((_, look) =>
    Promise.resolve(look === "dark" ? { preview: null } : preview("dark"))
  );
  assertEquals(await subject.request("b1", "dark"), null);
  // The core answered the dark picture for a light request: refused, not shown.
  assertEquals(await subject.request("b2", "light"), null);
  assertEquals(subject.peek("b1", "dark"), null);
});

Deno.test("card previews: looks are kept apart and a board asked twice at once is read once", async () => {
  const { subject, reads } = previews((_, look) =>
    Promise.resolve(preview(look === "dark" ? "dark" : "light"))
  );
  const [one, two, light] = await Promise.all([
    subject.request("b1", "dark"),
    subject.request("b1", "dark"),
    subject.request("b1", "light"),
  ]);
  assertEquals(one, two);
  assert(light !== one, "the light picture is another address");
  assertEquals(reads.toSorted(), ["dark:b1", "light:b1"]);
});

Deno.test("card previews: at most four reads run at once and every board is answered", async () => {
  const waiting: (() => void)[] = [];
  const { subject, most } = previews(() =>
    new Promise((resolve) => waiting.push(() => resolve(preview())))
  );
  const answers = Array.from({ length: 12 }, (_, at) => subject.request(`b${at}`, "light"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assertEquals(waiting.length, READS_AT_ONCE);
  while (waiting.length > 0) {
    waiting.shift()?.();
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  const urls = await Promise.all(answers);
  assertEquals(urls.filter((url) => url !== null).length, 12);
  assert(most() <= READS_AT_ONCE, `most ${most()}`);
});

Deno.test("card previews: past 120 addresses the least recently used goes", async () => {
  const { subject, revoked } = previews(() => Promise.resolve(preview()));
  for (let at = 0; at < ADDRESSES_KEPT; at++) await subject.request(`b${at}`, "light");
  assertEquals(subject.size, ADDRESSES_KEPT);
  // b0 is used again, so b1 is the oldest when the next picture arrives.
  assert(subject.peek("b0", "light") !== null);
  await subject.request("extra", "light");
  assertEquals(subject.size, ADDRESSES_KEPT);
  assertEquals(revoked, ["blob:picture/1"]);
  assertEquals(subject.peek("b1", "light"), null);
  assert(subject.peek("b0", "light") !== null);
});

Deno.test("card previews: close lets every address go and answers nothing more", async () => {
  const { subject, made, revoked, reads } = previews(() => Promise.resolve(preview()));
  await subject.request("b1", "light");
  await subject.request("b2", "light");
  subject.close();
  assertEquals(revoked.toSorted(), made.toSorted());
  assertEquals(await subject.request("b3", "light"), null);
  assertEquals(reads.length, 2, "no read after close");
  assertEquals(subject.size, 0);
});

Deno.test("card previews: a read that ends after close leaves no address alive", async () => {
  let finish: () => void = () => {};
  const { subject, made, revoked } = previews(() =>
    new Promise((resolve) => {
      finish = () => resolve(preview());
    })
  );
  const late = subject.request("b1", "light");
  await new Promise((resolve) => setTimeout(resolve, 1));
  subject.close();
  finish();
  assertEquals(await late, null);
  assertEquals(revoked.toSorted(), made.toSorted());
});

Deno.test("card previews: close frees the reads that were waiting for a place", async () => {
  const { subject } = previews(() => new Promise(() => {}));
  const waiting = Array.from({ length: 8 }, (_, at) => subject.request(`b${at}`, "light"));
  await new Promise((resolve) => setTimeout(resolve, 1));
  subject.close();
  // The four queued behind the four running end with none; the running four never answer.
  const queued = await Promise.all(waiting.slice(READS_AT_ONCE));
  assertEquals(queued, [null, null, null, null]);
});

Deno.test("card previews: hostile: a core that throws or answers nonsense is no picture", async () => {
  const answers: unknown[] = [
    null,
    "preview",
    [],
    42,
    {},
    { preview: "x" },
    preview("light", { data: "not base64!!" }),
    preview("light", { width: 5_000 }),
    preview("light", { area: { x: Number.NaN, y: 0, w: 1, h: 1 } }),
    preview("light", { data: "<script>alert(1)</script>" }),
  ];
  for (const [at, answer] of answers.entries()) {
    const { subject } = previews(() => Promise.resolve(answer));
    assertEquals(await subject.request(`b${at}`, "light"), null, `answer ${at}`);
  }
  const { subject } = previews(() => Promise.reject(new BridgeError("the vault was moved")));
  assertEquals(await subject.request("b", "light"), null);
});

Deno.test("card previews: hostile: boards named like inherited properties and odd text are ordinary ids", async () => {
  const { subject } = previews(() => Promise.resolve(preview()));
  for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES.slice(0, 12)]) {
    const url = await subject.request(name, "light");
    assert(url !== null, JSON.stringify(name));
    assertEquals(subject.peek(name, "light"), url);
  }
  // The key keeps look and board apart even for a board named with the separator.
  assertEquals(subject.peek("light\u0000x", "dark"), null);
});

Deno.test("card previews: hostile: a picture whose address cannot be made is none, and is not asked again", async () => {
  const { subject, reads } = previews(() => Promise.resolve(preview("light", { data: "AAAA" })));
  assert(await subject.request("b", "light") !== null);
  const bad = previews(() => Promise.resolve(preview("light", { data: "AA!A" })));
  assertEquals(await bad.subject.request("b", "light"), null);
  assertEquals(await bad.subject.request("b", "light"), null);
  assertEquals(bad.reads.length, 1, "a miss is remembered");
  assertEquals(reads.length, 1);
});

Deno.test("card previews: a board with no picture is put among those painted in the background, once (#160)", async () => {
  // A board that has no picture asks the core to paint one, once, whatever the look.
  const asked: string[] = [];
  const subject = new CardPreviews({
    read: () => Promise.resolve({ preview: null }),
    address: () => "blob:x",
    revoke: () => {},
    paint: (board) => {
      asked.push(board);
      return Promise.resolve({ queued: true });
    },
  });
  assertEquals(await subject.request("b1", "light"), null);
  assertEquals(await subject.request("b1", "dark"), null);
  assertEquals(asked, ["b1"], "once for a board, whatever the look");
  const withPicture = new CardPreviews({
    read: () => Promise.resolve(preview()),
    address: () => "blob:y",
    revoke: () => {},
    paint: (board) => {
      asked.push(`never ${board}`);
      return Promise.resolve(null);
    },
  });
  assertEquals(await withPicture.request("b2", "light"), "blob:y");
  assertEquals(asked, ["b1"]);
});

Deno.test("card previews: a paint request that fails or throws is no error to the card (#160)", async () => {
  const subject = new CardPreviews({
    read: () => Promise.resolve({ preview: null }),
    address: () => null,
    revoke: () => {},
    paint: () => Promise.reject(new BridgeError("core out of reach")),
  });
  assertEquals(await subject.request("b1", "light"), null);
  // A port that throws at once is a bug of the page's own, not the core's refusal: thrown on.
  const throwing = new CardPreviews({
    read: () => Promise.resolve({ preview: null }),
    address: () => null,
    revoke: () => {},
    paint: () => {
      throw new TypeError("sync");
    },
  });
  await assertRejects(() => throwing.request("b1", "light"), TypeError, "sync");
});

Deno.test("card previews: a read that fails for a reason that is not the core's is thrown on", async () => {
  const { subject } = previews(() => Promise.reject(new TypeError("a bug in the page")));
  await assertRejects(() => subject.request("b", "light"), TypeError, "a bug in the page");
});

Deno.test("card previews: invalidating a board lets its addresses go, tells its watchers and reads again (#160)", async () => {
  let answers = 0;
  const { subject, made, revoked } = previews(() => {
    answers++;
    return Promise.resolve(answers === 1 ? { preview: null } : preview());
  });
  assertEquals(await subject.request("b1", "light"), null);
  let told = 0;
  const stop = subject.watch("b1", () => told++);
  subject.invalidate("b1");
  assertEquals(told, 1);
  assertEquals(await subject.request("b1", "light"), "blob:picture/0");
  subject.invalidate("b1");
  assertEquals(revoked, ["blob:picture/0"]);
  assertEquals(made.length, 1);
  stop();
  subject.invalidate("b1");
  assertEquals(told, 2, "a stopped watcher hears nothing more");
  subject.invalidate("other");
  subject.invalidate("__proto__");
});

Deno.test("card previews: a closed set ignores invalidation (#160)", () => {
  const { subject } = previews(() => Promise.resolve(preview()));
  let told = 0;
  subject.watch("b1", () => told++);
  subject.close();
  subject.invalidate("b1");
  assertEquals(told, 0);
});

Deno.test("card previews: a board is settled once the core has answered, with a picture or none (#3238)", async () => {
  const { subject } = previews((board) =>
    Promise.resolve(board === "none" ? { preview: null } : preview())
  );
  assertEquals(subject.settled("b1", "light"), false, "not before it is asked");
  const asking = subject.request("b1", "light");
  assertEquals(subject.settled("b1", "light"), false, "not while the read is in flight");
  await asking;
  assertEquals(subject.settled("b1", "light"), true);
  assertEquals(subject.settled("b1", "dark"), false, "each look on its own");
  await subject.request("none", "light");
  assertEquals(subject.settled("none", "light"), true, "no picture is an answer too");
  subject.invalidate("b1");
  assertEquals(subject.settled("b1", "light"), false, "a new picture is a new read");
});

Deno.test("card previews: hostile: a read that fails, a closed set and odd ids are never left loading (#3238)", async () => {
  const failing = previews(() => Promise.reject(new BridgeError("a full disk")));
  assertEquals(await failing.subject.request("b", "light"), null);
  assertEquals(failing.subject.settled("b", "light"), true);
  const closing = previews(() => new Promise(() => {}));
  const waiting = closing.subject.request("b", "light");
  closing.subject.close();
  // A read the core never answers is not awaited by close; a later ask answers none at once.
  assertEquals(await closing.subject.request("c", "light"), null);
  assertEquals(closing.subject.settled("c", "light"), false);
  void waiting;
  const { subject } = previews(() => Promise.resolve(preview()));
  for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES.slice(0, 12)]) {
    assertEquals(subject.settled(name, "light"), false, JSON.stringify(name));
    await subject.request(name, "light");
    assertEquals(subject.settled(name, "light"), true, JSON.stringify(name));
  }
});

/**
 * A read the test answers by hand: `answer` resolves the read of the board asked, in order.
 */
function heldReads() {
  const waiting: ((answer: unknown) => void)[] = [];
  const read = () => new Promise<unknown>((resolve) => void waiting.push(resolve));
  return { read, answer: (index: number, value: unknown) => waiting[index]?.(value) };
}

Deno.test("card previews: an old read that ends after an invalidation never overwrites the new answer, and its address is let go (#3262)", async () => {
  const held = heldReads();
  const { subject, made, revoked } = previews(held.read);
  const old = subject.request("b1", "light");
  await Promise.resolve();
  subject.invalidate("b1");
  const fresh = subject.request("b1", "light");
  await Promise.resolve();
  // The new read answers first, then the old one ends late.
  held.answer(1, preview());
  assertEquals(await fresh, "blob:picture/0");
  held.answer(0, preview());
  assertEquals(await old, null, "a stale answer is none to its asker, who was told to read again");
  assertEquals(subject.peek("b1", "light"), "blob:picture/0", "the new answer is the one kept");
  assertEquals(revoked, ["blob:picture/1"], "the stale address was let go, not leaked");
  assertEquals(made.length, 2);
});

Deno.test("card previews: an old read's end leaves the newer read shared (#3262)", async () => {
  const held = heldReads();
  const { subject, reads } = previews(held.read);
  const old = subject.request("b1", "light");
  await Promise.resolve();
  subject.invalidate("b1");
  const fresh = subject.request("b1", "light");
  await Promise.resolve();
  held.answer(0, preview());
  await old;
  // The old read ended; the new one is still in flight and is asked for once, not read again.
  const again = subject.request("b1", "light");
  assertEquals(again, fresh);
  held.answer(1, preview());
  await again;
  assertEquals(reads.length, 2);
});

Deno.test("card previews: a read that failed with the core out of reach is asked again, never kept as none (#3262)", async () => {
  let down = true;
  const { subject } = previews(() =>
    down ? Promise.reject(new BridgeError("out of reach")) : Promise.resolve(preview())
  );
  assertEquals(await subject.request("b1", "light"), null);
  assertEquals(subject.settled("b1", "light"), true, "the card is not left loading");
  down = false;
  assertEquals(await subject.request("b1", "light"), "blob:picture/0", "the next ask reads again");
  // A board that truly has no picture stays none and is not read again.
  const none = previews(() => Promise.resolve({ preview: null }));
  assertEquals(await none.subject.request("b2", "light"), null);
  assertEquals(await none.subject.request("b2", "light"), null);
  assertEquals(none.reads.length, 1);
});

Deno.test("card previews: hostile: invalidating over and over while reads end in any order keeps one address per board (#3262)", async () => {
  const held = heldReads();
  const { subject, made, revoked } = previews(held.read);
  const asked: Promise<string | null>[] = [];
  for (let round = 0; round < 20; round++) {
    asked.push(subject.request("__proto__", "light"));
    await Promise.resolve();
    subject.invalidate("__proto__");
  }
  asked.push(subject.request("__proto__", "light"));
  await Promise.resolve();
  // At most four reads run at once, so the rest start as the ones before them end.
  for (let index = 0; index <= 20; index++) {
    for (let turn = 0; turn < 8; turn++) await Promise.resolve();
    held.answer(index, preview());
  }
  await Promise.all(asked);
  assertEquals(subject.size, 1);
  assertEquals(made.length - revoked.length, 1, "every other address was let go");
});
