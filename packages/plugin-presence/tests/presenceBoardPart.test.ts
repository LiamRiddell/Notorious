/**
 * @module
 * The presence plugin's part of an open board (ADR-0373), over a stand-in board: a bring rides
 * presence until it is released and names who it brings; following glides the board's camera and
 * rides presence; the person's own move offers the way back and Escape drops it; a floating emoji
 * rides presence and shows on the sender's screen, and others' show once; the cursor chat sends,
 * fades and leaves expired messages off the cursors; closing stops it all and shows nothing.
 * Hostile: oneself named as the only one to bring, prototype names as sessions, a bring while
 * being brought is off, and a board closing after the next one opened.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CHAT_SHOW_MS, FLOAT_GAP_MS } from "@notorious/protocol";
import { useBoardStore } from "@notorious/app/plugin";
import { NOT_FOLLOWING_AFTER_MS } from "../src/bringing.ts";
import { PresenceBoardPart } from "../src/presenceBoardPart.ts";
import { NOTHING_SHOWN } from "../src/presenceShown.ts";
import { someone, standInPart } from "./presenceHost.ts";

/**
 * Waits `ms` milliseconds of the page's own timers.
 */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

Deno.test("presence part: a bring rides presence until it is released, and names who it brings (#184)", () => {
  const { board, part, shown } = standInPart("s1");
  assertEquals(part.summon(), true);
  assertEquals(part.presence().bring, { everyone: true, sessions: [] });
  assertEquals(shown.shown.bringing, { everyone: true, sessions: [] });
  assertEquals(part.summon(["s1", "s9", "s9", "s8"]), true);
  assertEquals(part.presence().bring, { everyone: false, sessions: ["s9", "s8"] });
  assertEquals(part.release(), true);
  assertEquals(part.release(), false, "nothing left to release");
  assertEquals(part.summon(["s1"]), false, "only oneself brings no one");
  assertEquals(part.bringing, null);
  assertEquals(part.presence().bring, undefined);
  assertEquals(board.sends, 4, "each change of the bring was sent");
  assertEquals(useBoardStore.getState().topMiddle, [], "no pill at the top middle now");
  part.close();
});

Deno.test("presence part: a named bring says who has not come, and stopping drops the check (#184)", async () => {
  const { board, part } = standInPart("s1");
  part.changed([someone("s9", { name: "Ayo" })]);
  part.summon(["s9"]);
  await wait(NOT_FOLLOWING_AFTER_MS + 50);
  assertEquals(board.said, ["Ayo is not following"]);
  part.summon(["s9"]);
  part.release();
  await wait(NOT_FOLLOWING_AFTER_MS + 50);
  assertEquals(board.said.length, 1, "a released bring checks nothing");
  part.close();
});

Deno.test("presence part: following glides the camera, rides presence, and the person's move offers the way back (#153, #1254)", () => {
  const { board, part, shown } = standInPart("s1");
  const ayo = someone("s2", { name: "Ayo", view: { x: 100, y: 100, w: 800, h: 600 } });
  part.changed([ayo]);
  assertEquals(part.follow("s1"), "own");
  assertEquals(part.follow("s7"), "unknown");
  assertEquals(part.follow("s2"), null);
  assertEquals(board.glides.length, 1, "the camera went to Ayo's view");
  assertEquals(part.presence().follows, "s2");
  assertEquals(shown.shown.following?.name, "Ayo");
  assertEquals(useBoardStore.getState().topMiddle, ["presence"], "the pill sits at the top middle");
  part.personMoved();
  assertEquals(part.following, null);
  assertEquals(shown.shown.awayFrom?.session, "s2", "the way back is offered");
  assertEquals(part.dismiss(), true, "Escape drops the way back");
  assertEquals(part.dismiss(), false, "and then has nothing to let go of");
  assertEquals(part.followAgain(), "none");
  part.close();
  assertEquals(useBoardStore.getState().topMiddle, []);
});

Deno.test("presence part: a floating emoji rides presence, shows on the sender's screen, and others' show once (#984)", () => {
  const { board, part, shown } = standInPart("s1");
  assertEquals(part.floatEmoji("fire"), null);
  assertEquals(part.floatEmoji("idea"), "too_soon", "inside the gap, nothing changes");
  assertEquals(part.presence().floating, { emoji: "fire", count: 1 });
  assertEquals(shown.shown.floaters.map((one) => [one.emoji, one.x, one.y, one.session]), [
    ["fire", 400, 300, "s1"],
  ]);
  const ayo = (count: number) =>
    someone("s7", { cursor: { x: 50, y: 60 }, floating: { emoji: "party", count } });
  for (const count of [3, 3, 4, 4]) {
    board.clock += FLOAT_GAP_MS;
    part.changed([ayo(count)]);
  }
  assertEquals(shown.shown.floaters.slice(1).map((one) => [one.emoji, one.x, one.y, one.session]), [
    ["party", 50, 60, "s7"],
  ]);
  const ids = shown.shown.floaters.map((one) => one.id);
  assertEquals(new Set(ids).size, ids.length, "numbers are unique");
  part.close();
});

Deno.test("presence part: the cursor chat sends, fades, and leaves expired messages off the cursors (#985)", async () => {
  const { board, part, shown } = standInPart("s1");
  part.openChat();
  assertEquals(shown.shown.chat, { phase: "typing", text: "", at: { x: 410, y: 320 } });
  assertEquals(part.say("   "), "empty");
  assertEquals(part.say("On my way"), null);
  assertEquals(part.presence().chat, "On my way");
  assertEquals(shown.shown.chat?.phase, "sent");
  assertEquals(part.say("again"), "too_fast");
  const talking = someone("s7", { chat: "hello" });
  assertEquals(part.cursors([talking], 0)[0]?.chat, "hello");
  assertEquals(part.cursors([talking], CHAT_SHOW_MS + 1)[0]?.chat, undefined, "its time is up");
  await wait(CHAT_SHOW_MS + 50);
  assertEquals(part.presence().chat, undefined, "the message ended");
  assertEquals(shown.shown.chat, null);
  assert(board.redraws >= 0);
  part.close();
});

Deno.test("presence part: a bring sent while a chat message shows leaves it to end on time (#1605)", async () => {
  const { board, part, shown } = standInPart("s1");
  part.changed([someone("s9", { name: "Ayo" })]);
  assertEquals(part.say("Over here"), null);
  const talking = someone("s7", { chat: "hello" });
  assertEquals(part.cursors([talking], 0)[0]?.chat, "hello", "a cursor redraw is due");
  const redraws = board.redraws;
  assertEquals(part.summon(["s9"]), true);
  assertEquals(part.summon(), true, "a second bring, to everyone");
  await wait(CHAT_SHOW_MS + 50);
  assertEquals(part.presence().chat, undefined, "the message ended on time");
  assertEquals(shown.shown.chat, null, "and its box went");
  assert(board.redraws > redraws, "the cursors were drawn again when the other message expired");
  part.close();
});

Deno.test("presence part: a bring is not followed while being brought is turned off (#184)", () => {
  const { board, part, shown } = standInPart("s1");
  board.bringing = false;
  part.changed([someone("s2", { name: "Ayo", bring: { everyone: true, sessions: [] } })]);
  assertEquals(shown.shown.bringNotice, null, "no countdown");
  assertEquals(board.glides, []);
  part.close();
});

Deno.test("presence part: closing stops following and shows nothing; a later board's view stays", () => {
  const first = standInPart("s1");
  first.part.changed([someone("s2", { view: { x: 0, y: 0, w: 10, h: 10 } })]);
  first.part.follow("s2");
  first.part.close();
  assertEquals(first.shown.shown, NOTHING_SHOWN);
  // A part on the same shown store, closing after another set it, takes nothing away.
  const second = new PresenceBoardPart(first.board.host, first.shown);
  second.summon();
  first.part.close();
  assertEquals(first.shown.shown.bringing, { everyone: true, sessions: [] });
  second.close();
});

Deno.test("presence part: hostile: prototype names as sessions are plain people", async () => {
  const { part } = standInPart("s1");
  await expectPrototypeUntouched(() => {
    part.changed(
      PROTOTYPE_WORDS.map((word) => someone(word, { view: { x: 0, y: 0, w: 1, h: 1 } })),
    );
    for (const word of PROTOTYPE_WORDS) assertEquals(part.follow(word), null, word);
    assertEquals(part.summon([...PROTOTYPE_WORDS]), true);
  });
  part.close();
});
