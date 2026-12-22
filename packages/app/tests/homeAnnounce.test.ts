/**
 * @module
 * What Home says aloud when its list changes (`homeAnnounce.ts`, #1732): a new sort, Starred only,
 * and boards added or removed, said once and only for a change a person would want to hear.
 * Hostile: prototype names as board ids and names, an empty list, and the same boards in another
 * array never say anything or throw.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { announcementFor, type ListSnapshot, sameBoards, wordsAfter } from "../src/homeAnnounce.ts";
import type { TreeEntry } from "../src/types.ts";

const board = (id: string, name = id): TreeEntry => ({
  id,
  name,
  kind: "board",
  parent: null,
  index: 0,
  documentId: id,
});
const list = (
  ids: readonly string[],
  sort: ListSnapshot["sort"] = "opened",
  starredOnly = false,
) => ({
  sort,
  starredOnly,
  boards: ids.map((id) => board(id)),
});
// The words are the message ids and their values, so each case reads which words were chosen.
const say = (id: string, values?: Record<string, unknown>) =>
  values === undefined ? id : `${id} ${JSON.stringify(values)}`;

Deno.test("announcementFor: a new sort says the sort and how many boards", () => {
  assertEquals(
    announcementFor(list(["a", "b"]), list(["b", "a"], "name"), say),
    'home.announce.sorted {"sort":"home.sort.name","count":2}',
  );
});

Deno.test("announcementFor: Starred only says whether only starred boards show, and the count", () => {
  assertEquals(
    announcementFor(list(["a", "b"]), list(["a"], "opened", true), say),
    'home.announce.starredOnly {"count":1}',
  );
  assertEquals(
    announcementFor(list(["a"], "opened", true), list(["a", "b"]), say),
    'home.announce.allBoards {"count":2}',
  );
});

Deno.test("announcementFor: a board added or removed is named, more are counted", () => {
  // One board is named; two or more are counted; a mixed change says the new count.
  assertEquals(
    announcementFor(
      list(["a"]),
      { ...list(["a"]), boards: [board("a"), board("b", "Budget")] },
      say,
    ),
    'home.announce.added {"name":"Budget"}',
  );
  assertEquals(
    announcementFor(list(["a"]), list(["a", "b", "c"]), say),
    'home.announce.addedMany {"count":2}',
  );
  assertEquals(
    announcementFor({ ...list(["a"]), boards: [board("a", "Trip")] }, list([]), say),
    'home.announce.removed {"name":"Trip"}',
  );
  assertEquals(
    announcementFor(list(["a", "b", "c"]), list(["a"]), say),
    'home.announce.removedMany {"count":2}',
  );
  assertEquals(
    announcementFor(list(["a", "b"]), list(["b", "c"]), say),
    'home.announce.changed {"count":2}',
  );
});

Deno.test("announcementFor: the same boards say nothing, in another array or order of nothing new", () => {
  assertEquals(announcementFor(list(["a", "b"]), list(["a", "b"]), say), null);
  assertEquals(announcementFor(list([]), list([]), say), null);
  // The same boards in another order under the same sort are a reorder, not news.
  assertEquals(announcementFor(list(["a", "b"]), list(["b", "a"]), say), null);
});

Deno.test("announcementFor: hostile ids and names are read as text, never as another board", () => {
  // Prototype names as ids and names, then script-shaped text, each said whole as a name.
  for (const word of PROTOTYPE_WORDS) {
    const before = { ...list([]), boards: [board(word, word)] };
    assertEquals(
      announcementFor(before, list([]), say),
      `home.announce.removed {"name":${JSON.stringify(word)}}`,
    );
    assertEquals(
      announcementFor(list([]), before, say),
      `home.announce.added {"name":${JSON.stringify(word)}}`,
    );
  }
  const script = "<script>alert(1)</script>";
  const said = announcementFor(list([]), { ...list([]), boards: [board("x", script)] }, say);
  assertEquals(said, `home.announce.added {"name":${JSON.stringify(script)}}`);
});

Deno.test("sameBoards: one pass, by id and name, and a different length is different", () => {
  const one = [board("a"), board("b")];
  assertEquals(sameBoards(one, one), true);
  assertEquals(sameBoards(one, [board("a"), board("b")]), true);
  assertEquals(sameBoards(one, [board("a")]), false);
  assertEquals(sameBoards(one, [board("a"), board("b", "Renamed")]), false);
  assertEquals(sameBoards([], []), true);
});

Deno.test("announcementFor: another project's boards are a new list, not boards removed or added", () => {
  const kitchen = { ...list(["tiles"]), project: "kitchen" };
  const garden = { ...list([]), project: "garden" };
  assertEquals(announcementFor(kitchen, garden, say), null);
  assertEquals(announcementFor(garden, kitchen, say), null);
  // The same project losing its last board is still said.
  assertEquals(
    announcementFor(kitchen, { ...list([]), project: "kitchen" }, say),
    'home.announce.removed {"name":"tiles"}',
  );
});

Deno.test("wordsAfter: leaving a project clears what the last one said, and a quiet draw keeps it", () => {
  const kitchen = { ...list(["tiles"]), project: "kitchen" };
  const garden = { ...list([]), project: "garden" };
  assertEquals(wordsAfter(kitchen, garden, say, "home.announce.removed old"), "");
  assertEquals(wordsAfter(garden, garden, say, "kept"), "kept");
  assertEquals(
    wordsAfter(kitchen, { ...list([]), project: "kitchen" }, say, "old"),
    'home.announce.removed {"name":"tiles"}',
  );
});

Deno.test("announcementFor: a board that left Starred only but is still here is no longer starred, not removed", () => {
  const before = { ...list(["a", "b"], "opened", true), everyId: new Set(["a", "b", "c"]) };
  const unstarred = { ...list(["a"], "opened", true), everyId: new Set(["a", "b", "c"]) };
  assertEquals(
    announcementFor(before, unstarred, say),
    'home.announce.unstarred {"name":"b"}',
  );
  const both = { ...list([], "opened", true), everyId: new Set(["a", "b", "c"]) };
  assertEquals(announcementFor(before, both, say), 'home.announce.unstarredMany {"count":2}');
  // A board really deleted (gone from every board of the project) is still removed.
  const deleted = { ...list(["a"], "opened", true), everyId: new Set(["a", "c"]) };
  assertEquals(announcementFor(before, deleted, say), 'home.announce.removed {"name":"b"}');
  // Some gone and some only un-starred is said as removal, the simpler true words.
  const mixed = { ...list([], "opened", true), everyId: new Set(["a", "c"]) };
  assertEquals(announcementFor(before, mixed, say), 'home.announce.removedMany {"count":2}');
});
