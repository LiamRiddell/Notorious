/**
 * The find bar's state and steps (boardFind.ts, #210): the list in reading order, stepping with
 * wrap, a stale answer dropped, a board change asked for again, the current match kept by id,
 * closing and selecting all, and hostile queries read as text.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import { BridgeError } from "../src/bridge.ts";
import { unhandled } from "./reportsHeard.ts";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { FoundHits, ReplaceInput } from "@notorious/commands";
import {
  BoardFind,
  type FindHost,
  type FindView,
  type FoundPlace,
  REFRESH_MS,
  type ReplaceOutcome,
} from "../src/boardFind.ts";

/**
 * A host a test drives: answers are released by hand, and every effect is logged.
 */
class Host implements FindHost {
  readonly asked: { query: string; kinds: readonly string[] | null }[] = [];
  readonly gone: string[] = [];
  readonly selected: { blocks: readonly string[]; connectors: readonly string[] }[] = [];
  readonly said: string[] = [];
  readonly shown: ({ ids: readonly string[]; current: string | null } | null)[] = [];
  views: (FindView | null)[] = [];
  ended = 0;
  readonly replaced: ReplaceInput[] = [];
  outcome: ReplaceOutcome | null = null;
  places = new Map<string, FoundPlace>();
  #waiting: ((hits: FoundHits | null) => void)[] = [];
  #timers: { run: () => void; live: boolean }[] = [];

  search(query: string, kinds: readonly string[] | null): Promise<FoundHits | null> {
    this.asked.push({ query, kinds });
    return new Promise((resolve) => this.#waiting.push(resolve));
  }
  place(id: string): FoundPlace | undefined {
    return this.places.get(id);
  }
  publish(view: FindView | null): void {
    this.views.push(view);
  }
  show(found: { ids: readonly string[]; current: string | null } | null): void {
    this.shown.push(found);
  }
  go(id: string): void {
    this.gone.push(id);
  }
  select(blocks: readonly string[], connectors: readonly string[]): void {
    this.selected.push({ blocks, connectors });
  }
  replace(input: ReplaceInput): Promise<ReplaceOutcome | null> {
    this.replaced.push(input);
    return Promise.resolve(this.outcome);
  }
  endEdit(): void {
    this.ended++;
  }
  say(message: BoardMessage): void {
    this.said.push(messageText(message));
  }
  later(run: () => void, _ms: number): () => void {
    const timer = { run, live: true };
    this.#timers.push(timer);
    return () => {
      timer.live = false;
    };
  }
  /**
   * Answers the oldest question not yet answered.
   */
  async answer(ids: string[] | null, extra: Partial<FoundHits> = {}): Promise<void> {
    const resolve = this.#waiting.shift();
    assert(resolve !== undefined, "a question was waiting");
    resolve(ids === null ? null : { ids, total: ids.length, reading: 0, ...extra });
    await Promise.resolve();
    await Promise.resolve();
  }
  /**
   * Runs the timers still live.
   */
  tick(): void {
    const due = this.#timers.filter((timer) => timer.live);
    this.#timers = [];
    for (const timer of due) timer.run();
  }
  get live(): number {
    return this.#timers.filter((timer) => timer.live).length;
  }
}

/**
 * Three notes in reading order a, b, c (left to right on one row) and a connector below.
 */
function setUp(): { host: Host; find: BoardFind } {
  const host = new Host();
  host.places.set("a", { kind: "note", x: 0, y: 0, hidden: false });
  host.places.set("b", { kind: "note", x: 400, y: 0, hidden: false });
  host.places.set("c", { kind: "sticky", x: 800, y: 0, hidden: false });
  host.places.set("k", { kind: "connector", x: 0, y: 900, hidden: false });
  return { host, find: new BoardFind(host) };
}

Deno.test("BoardFind: typing lists the matches in reading order and nothing is current yet", async () => {
  const { host, find } = setUp();
  find.set("plan");
  assertEquals(find.view?.searching, true);
  await host.answer(["c", "a", "b"]);
  assertEquals(find.view?.matches.map((match) => match.id), ["a", "b", "c"]);
  assertEquals(find.view?.current, null);
  assertEquals(find.view?.searching, false);
  assertEquals(host.shown.at(-1), { ids: ["a", "b", "c"], current: null });
});

Deno.test("BoardFind: next and previous wrap, and each step goes to the match", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a", "b", "c"]);
  find.next();
  find.next();
  find.next();
  find.next();
  assertEquals(host.gone, ["a", "b", "c", "a"]);
  find.previous();
  assertEquals(host.gone.at(-1), "c");
  assertEquals(find.view?.current, 2);
});

Deno.test("BoardFind: previous with none current starts at the last", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a", "b", "c"]);
  find.previous();
  assertEquals(host.gone, ["c"]);
});

Deno.test("BoardFind: stepping with no matches, or with the bar closed, does nothing", async () => {
  const { host, find } = setUp();
  find.next();
  find.previous();
  find.set("plan");
  await host.answer([]);
  find.next();
  assertEquals(host.gone, []);
  assertEquals(find.view?.matches, []);
});

Deno.test("BoardFind: an answer to an older query is dropped", async () => {
  const { host, find } = setUp();
  find.set("old");
  find.set("new");
  await host.answer(["a"]);
  assertEquals(find.view?.matches, [], "the older answer is not listed");
  assertEquals(find.view?.searching, true, "the newer one is still awaited");
  await host.answer(["b"]);
  assertEquals(find.view?.matches.map((match) => match.id), ["b"]);
});

Deno.test("BoardFind: a query of spaces asks nothing and lists nothing", () => {
  const { host, find } = setUp();
  find.set("   \t ");
  assertEquals(host.asked, []);
  assertEquals(find.view?.query, "");
  assertEquals(find.view?.matches, []);
});

Deno.test("BoardFind: a filter narrows the kinds asked for, and 'all' asks for none in particular", async () => {
  const { host, find } = setUp();
  find.set("plan", "stickies");
  await host.answer([]);
  find.set("plan", "all");
  assertEquals(host.asked.map((each) => each.kinds?.includes("sticky") ?? "any"), [true, "any"]);
  assertEquals(host.asked[1]?.kinds, null);
});

Deno.test("BoardFind: a filter that is not one of the bar's reads as all content", () => {
  const { host, find } = setUp();
  find.set("plan", JSON.parse('"constructor"')); // a word from outside, not a filter
  assertEquals(find.view?.filter, "all");
  assertEquals(host.asked[0]?.kinds, null);
});

Deno.test("BoardFind: ids the board does not hold are left out; the total keeps the index's count", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["ghost", "a"], { total: 1500 });
  assertEquals(find.view?.matches.map((match) => match.id), ["a"]);
  assertEquals(find.view?.total, 1500);
});

Deno.test("BoardFind: a failed or missing answer lists nothing", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(null);
  assertEquals(find.view?.matches, []);
  assertEquals(find.view?.searching, false);
});

Deno.test("BoardFind: a search the core refuses lists nothing; any other failure is thrown on", async () => {
  const refusing = new Host();
  refusing.search = () => Promise.reject(new BridgeError("the search worker restarted"));
  const refused = new BoardFind(refusing);
  const quiet = await unhandled(() => refused.set("plan"));
  assertEquals(quiet, []);
  assertEquals(refused.view?.matches, []);
  assertEquals(refused.view?.searching, false);
  const buggy = new Host();
  buggy.search = () => Promise.reject(new TypeError("a bug in the page"));
  const thrown = await unhandled(() => new BoardFind(buggy).set("plan"));
  assertEquals(thrown.length, 1);
  assert(thrown[0] instanceof TypeError);
});

Deno.test("BoardFind: a board still being read is said to be indexing", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a"], { reading: 2 });
  assertEquals(find.view?.indexing, true);
});

Deno.test("BoardFind: an encrypted vault whose saved index is off is said, and only then", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a"]);
  assertEquals(find.view?.savedIndexOff, false);
  find.set("plans");
  await host.answer(["a"], { savedIndexOff: true });
  assertEquals(find.view?.savedIndexOff, true);
  find.set("plan");
  await host.answer(["a"], { savedIndexOff: false });
  assertEquals(find.view?.savedIndexOff, false);
  // An answer that failed says nothing about the index.
  find.set("planned");
  await host.answer(null);
  assertEquals(find.view?.savedIndexOff, false);
});

Deno.test("BoardFind: a change asks again, and the current match keeps its place by id", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a", "b", "c"]);
  find.next();
  find.next();
  assertEquals(find.view?.current, 1);
  find.changed();
  host.tick();
  host.places.set("z", { kind: "note", x: -200, y: 0, hidden: false });
  await host.answer(["z", "a", "b", "c"]);
  assertEquals(find.view?.matches.map((match) => match.id), ["z", "a", "b", "c"]);
  assertEquals(find.view?.current, 2, "still b");
});

Deno.test("BoardFind: when the current match is deleted, the one that took its place is current", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a", "b", "c"]);
  find.next();
  find.next();
  host.places.delete("b");
  find.changed();
  host.tick();
  await host.answer(["a", "b", "c"]);
  assertEquals(find.view?.matches.map((match) => match.id), ["a", "c"]);
  assertEquals(find.view?.current, 1);
});

Deno.test("BoardFind: when every match is deleted nothing is current", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a"]);
  find.next();
  host.places.clear();
  find.changed();
  host.tick();
  await host.answer(["a"]);
  assertEquals(find.view?.current, null);
  assertEquals(host.shown.at(-1), null, "no outline or dimming is left");
});

Deno.test("BoardFind: changes close together make one new question, and an empty query asks none", async () => {
  const { host, find } = setUp();
  find.changed();
  assertEquals(host.live, 0, "closed: nothing to refresh");
  find.set("plan");
  await host.answer(["a"]);
  find.changed();
  find.changed();
  find.changed();
  assertEquals(host.live, 1);
  host.tick();
  assertEquals(host.asked.length, 2);
  assert(REFRESH_MS > 0 && REFRESH_MS <= 200);
});

Deno.test("BoardFind: closing selects the current match and takes the outlines away", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a", "k"]);
  find.next();
  assertEquals(find.close(), true);
  assertEquals(host.selected, [{ blocks: ["a"], connectors: [] }]);
  assertEquals(host.shown.at(-1), null);
  assertEquals(find.view, null);
  assertEquals(find.close(), false, "closing a closed bar is no change");
});

Deno.test("BoardFind: closing on a connector selects the connector, and with none current selects nothing", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a", "k"]);
  find.previous();
  find.close();
  assertEquals(host.selected, [{ blocks: [], connectors: ["k"] }]);
  find.set("plan");
  await host.answer(["a"]);
  find.close();
  assertEquals(host.selected.length, 1);
});

Deno.test("BoardFind: select all selects blocks and connectors apart, then closes", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["k", "c", "a"]);
  find.selectAll();
  assertEquals(host.selected, [{ blocks: ["a", "c"], connectors: ["k"] }]);
  assertEquals(find.isOpen, false);
});

Deno.test("BoardFind: select all with no matches says so and selects nothing", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer([]);
  find.selectAll();
  assertEquals(host.selected, []);
  assertEquals(host.said.length, 1);
  assertEquals(find.isOpen, false);
});

Deno.test("BoardFind: a late answer after close is not listed, and dispose lets go of the timer", async () => {
  const { host, find } = setUp();
  find.set("plan");
  find.close();
  await host.answer(["a"]);
  assertEquals(find.view, null);
  find.set("plan");
  await host.answer(["a"]);
  find.changed();
  find.dispose();
  assertEquals(host.live, 0);
  assertEquals(find.view, null);
});

Deno.test("BoardFind: opening finishes an edit, brings the last query back, and a second press only re-focuses", async () => {
  const { host, find } = setUp();
  find.open();
  assertEquals(host.ended, 1);
  find.set("plan");
  await host.answer(["a"]);
  find.close();
  find.open();
  assertEquals(find.view?.query, "plan");
  const first = find.view?.opened ?? 0;
  const asks = host.asked.length;
  await host.answer(["a"]);
  find.open();
  assertEquals((find.view?.opened ?? 0) > first, true);
  assertEquals(host.asked.length, asks, "the same query is not asked again");
});

Deno.test("BoardFind: a match inside a hidden frame is listed as hidden", async () => {
  const { host, find } = setUp();
  host.places.set("h", { kind: "note", x: 10, y: 10, hidden: true });
  find.set("plan");
  await host.answer(["h"]);
  assertEquals(find.view?.matches[0]?.hidden, true);
});

Deno.test("BoardFind: hostile queries are text to the search and leave Object.prototype alone", async () => {
  await expectPrototypeUntouched(async () => {
    const { host, find } = setUp();
    for (const query of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      find.set(query);
      if (host.asked.length > 0 && find.view?.searching === true) await host.answer(["a"]);
      assert((find.view?.query.length ?? 0) <= 256, "the query is cut at 256");
      find.next();
    }
    assert(host.asked.every((each) => each.query.trim() !== ""));
    find.close();
  });
});

Deno.test("BoardFind: regex-shaped text is sent as typed", async () => {
  const { host, find } = setUp();
  for (const query of [".*", "(", "[a-", "a|b", "\\d+", "^$"]) {
    find.set(query);
    await host.answer([]);
  }
  assertEquals(host.asked.map((each) => each.query), [".*", "(", "[a-", "a|b", "\\d+", "^$"]);
});

/**
 * What a replace answers: three times in two items, one block left alone.
 */
const DONE: ReplaceOutcome = {
  replaced: { occurrences: 3, items: 2, skipped: 1 },
  skipped: [{
    id: "b",
    kind: "note",
    reason: "locked",
    by: { kind: "person", name: "Ana" },
  }],
};

Deno.test("BoardFind: the replace row, the replacement and the options are set with the query and kept", () => {
  const { find } = setUp();
  find.set("plan", "all", { replacing: true, replacement: "scheme", matchCase: true });
  assertEquals(find.view?.replacing, true);
  assertEquals(find.view?.replacement, "scheme");
  assertEquals(find.view?.matchCase, true);
  assertEquals(find.view?.wholeWord, false);
  // An option left out stays as it was.
  find.set("plans", "all", { wholeWord: true });
  assertEquals(find.view?.replacement, "scheme");
  assertEquals(find.view?.matchCase, true);
  assertEquals(find.view?.wholeWord, true);
  // They come back with the bar after it closes.
  find.close();
  find.open();
  assertEquals(find.view?.replacement, "scheme");
  assertEquals(find.view?.replacing, true);
});

Deno.test("BoardFind: opening for replace shows the row; plain open keeps it as it was", () => {
  const { find } = setUp();
  find.open("plan", true);
  assertEquals(find.view?.replacing, true);
  find.open("plan");
  assertEquals(find.view?.replacing, true);
  find.open("plan", false);
  assertEquals(find.view?.replacing, false);
});

Deno.test("BoardFind: a replacement is cut to what a replace takes and a broken character is replaced", () => {
  const { find } = setUp();
  find.set("plan", "all", { replacement: "x".repeat(20_000) });
  assertEquals(find.view?.replacement.length, 10_000);
  find.set("plan", "all", { replacement: "a\uD83Db" });
  assertEquals(find.view?.replacement, "a\uFFFDb");
});

Deno.test("BoardFind: a new query clears what the last replace said", async () => {
  const { host, find } = setUp();
  host.outcome = DONE;
  find.set("plan", "all", { replacement: "scheme" });
  await host.answer(["a", "b"]);
  await find.replace(true);
  assertEquals(find.view?.outcome, DONE);
  find.set("plans");
  assertEquals(find.view?.outcome, null);
});

Deno.test("BoardFind: Replace all asks for the words on the board, finishes an edit, says what changed", async () => {
  const { host, find } = setUp();
  host.outcome = DONE;
  find.set("plan", "stickies", { replacement: "scheme", wholeWord: true });
  await host.answer(["c"]);
  const ended = host.ended;
  await find.replace(true);
  assertEquals(host.replaced, [{
    find: "plan",
    replace: "scheme",
    wholeWord: true,
    types: ["stickies"],
  }]);
  assertEquals(host.ended, ended + 1);
  assertEquals(
    host.said.at(-1),
    "Replaced 3 times in 2 items. Left alone: a note locked by Ana.",
  );
  assertEquals(find.view?.outcome, DONE);
  assertEquals(find.view?.replacingNow, false);
});

Deno.test("BoardFind: Replace asks for the first occurrence in the current match and then goes to the next", async () => {
  const { host, find } = setUp();
  host.outcome = { replaced: { occurrences: 1, items: 1, skipped: 0 }, skipped: [] };
  find.set("plan", "all", { replacement: "scheme" });
  await host.answer(["a", "b", "c"]);
  find.next();
  find.next();
  assertEquals(host.gone, ["a", "b"]);
  await find.replace(false);
  assertEquals(host.replaced, [{
    find: "plan",
    replace: "scheme",
    first: true,
    ids: ["b", "c", "a"],
  }]);
  // The board changes; the list is asked for again with b gone, and c takes its place.
  find.changed();
  host.tick();
  await host.answer(["a", "c"]);
  assertEquals(find.view?.matches.map((match) => match.id), ["a", "c"]);
  assertEquals(host.gone.at(-1), "c", "the camera goes to the match that took its place");
});

Deno.test("BoardFind: a Replace that changed nothing does not move the camera on the next list", async () => {
  const { host, find } = setUp();
  host.outcome = { replaced: { occurrences: 0, items: 0, skipped: 0 }, skipped: [] };
  find.set("plan");
  await host.answer(["a", "b"]);
  find.next();
  await find.replace(false);
  assertEquals(host.said.at(-1), "Nothing to replace.");
  const went = host.gone.length;
  find.changed();
  host.tick();
  await host.answer(["a", "b"]);
  assertEquals(host.gone.length, went);
});

Deno.test("BoardFind: a refused replace leaves the bar as it was and says nothing more", async () => {
  const { host, find } = setUp();
  host.outcome = null;
  find.set("plan", "all", { replacement: "scheme" });
  await host.answer(["a"]);
  const said = host.said.length;
  await find.replace(true);
  assertEquals(host.said.length, said, "the page has already said why");
  assertEquals(find.view?.outcome, null);
  assertEquals(find.view?.replacingNow, false);
});

Deno.test("BoardFind: nothing to replace is said without asking the board", async () => {
  const { host, find } = setUp();
  find.set("plan", "links");
  await host.answer([]);
  await find.replace(true);
  assertEquals(host.replaced, []);
  assertEquals(host.said.at(-1), "Links and images are found but not replaced");
  find.set("plan", "all");
  await host.answer([]);
  await find.replace(false);
  assertEquals(host.replaced, []);
  assertEquals(host.said.at(-1), "No matches to replace");
  find.set("   ", "all");
  const said = host.said.length;
  await find.replace(true);
  assertEquals([host.replaced, host.said.length], [[], said], "spaces alone ask and say nothing");
  find.close();
  await find.replace(true);
  assertEquals(host.replaced, []);
});

Deno.test("BoardFind: a second replace while one is under way is ignored", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a"]);
  const first = find.replace(true);
  const second = find.replace(true);
  await Promise.all([first, second]);
  assertEquals(host.replaced.length, 1);
});

Deno.test("BoardFind: a replace the core fails on is a refusal; any other failure is thrown on", async () => {
  const { host, find } = setUp();
  find.set("plan");
  await host.answer(["a"]);
  host.replace = () => Promise.reject(new BridgeError("the core stopped"));
  const quiet = await unhandled(() => find.replace(true));
  assertEquals(quiet, []);
  assertEquals(find.view?.replacingNow, false);
  assertEquals(find.view?.outcome, null);
  // A bug in the page is not swallowed, and the bar does not stay working.
  const buggy = setUp();
  buggy.find.set("plan");
  await buggy.host.answer(["a"]);
  buggy.host.replace = () => Promise.reject(new TypeError("a bug in the page"));
  await assertRejects(() => buggy.find.replace(true), TypeError, "a bug in the page");
  assertEquals(buggy.find.view?.replacingNow, false);
});

Deno.test("BoardFind: hostile words and replacements are sent as text", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of [...PROTOTYPE_WORDS, "$1 $& .*", "<script>alert(1)</script>"]) {
      const { host, find } = setUp();
      host.outcome = DONE;
      find.set(word, "all", { replacement: word });
      await host.answer([]);
      await find.replace(true);
      assertEquals(host.replaced.at(-1)?.replace, word);
      assertEquals(host.replaced.at(-1)?.find, findQueryOf(word));
    }
  });
});

/**
 * The words as the bar reads them.
 */
function findQueryOf(word: string): string {
  return word.slice(0, 256);
}
