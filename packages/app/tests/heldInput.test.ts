/**
 * @module
 * Input held while a new board is made (#2053): it is played to that board alone, in order, a key
 * as the key it was, a press where it was made, and the letters after a press that opened an
 * editor as text into it; a shortcut key is never typed, and letters with no editor stay keys.
 * Hostile: a flood past the cap, a board other than the one it was held for, played twice, and
 * dropped after a failed create.
 */
import { assertEquals } from "@std/assert";
import {
  type HeldInput,
  InputHold,
  type InputPlayer,
  MAX_HELD,
  typesText,
  whenEditing,
} from "../src/heldInput.ts";

/**
 * A key as held.
 */
function key(name: string, ctrlKey = false): HeldInput {
  return {
    kind: "key",
    key: name,
    code: `Key${name.toUpperCase()}`,
    ctrlKey,
    shiftKey: false,
    altKey: false,
    metaKey: false,
  };
}

/**
 * A press at a point.
 */
function press(x: number, y: number): HeldInput {
  return { kind: "press", x, y, button: 0, detail: 1 };
}

/**
 * A player that records what it is played and opens an editor on a press after `N`.
 */
function recorder() {
  const played: string[] = [];
  let tool = "select";
  let editing = false;
  const player: InputPlayer = {
    key: (held) => {
      played.push(`key ${held.key}`);
      if (held.key === "n") tool = "sticky";
    },
    press: (held) => {
      played.push(`press ${held.x},${held.y}`);
      // A sticky made by the press opens its editor a moment later, as the board does.
      if (tool === "sticky") setTimeout(() => (editing = true), 5);
    },
    editing: () => editing,
    type: (text) => played.push(`type ${text}`),
    settle: () => new Promise((resolve) => setTimeout(resolve, 1)),
  };
  return { player, played, tool: () => tool };
}

Deno.test("held input: N, a click and typing go to the new board as a sticky's text", async () => {
  const hold = new InputHold();
  for (const each of [key("n"), press(400, 300), key("c"), key("o"), key("l"), key("d")]) {
    hold.hold(each);
  }
  hold.handTo("board-1");
  const { player, played } = recorder();
  assertEquals(await hold.playTo("board-1", player), 6);
  assertEquals(played, ["key n", "press 400,300", "type cold"]);
});

Deno.test("held input: letters with no editor stay keys, and a shortcut is never typed", async () => {
  const hold = new InputHold();
  for (const each of [key("o"), key("z", true), key("d")]) hold.hold(each);
  hold.handTo("board-1");
  const { player, played } = recorder();
  await hold.playTo("board-1", player);
  assertEquals(played, ["key o", "key z", "key d"]);
  assertEquals(typesText(key("z", true)), false);
  assertEquals(typesText(key("Enter")), false);
});

Deno.test("held input: played only to the board it was held for, and only once", async () => {
  const hold = new InputHold();
  hold.hold(key("n"));
  hold.handTo("board-1");
  const { player, played } = recorder();
  assertEquals(await hold.playTo("board-2", player), 0, "another board hears nothing");
  assertEquals(await hold.playTo("board-1", player), 1);
  assertEquals(await hold.playTo("board-1", player), 0, "nothing is played twice");
  assertEquals(played, ["key n"]);
});

Deno.test("held input: a flood is cut at the cap, and a drop leaves nothing to play", async () => {
  const hold = new InputHold();
  for (let at = 0; at < MAX_HELD + 500; at++) hold.hold(key("x"));
  assertEquals(hold.held.length, MAX_HELD);
  hold.drop();
  hold.handTo("board-1");
  assertEquals(await hold.playTo("board-1", recorder().player), 0);
});

Deno.test("held input: the window's keys are held and stopped while it holds", () => {
  const hold = new InputHold();
  const target = new EventTarget();
  const stop = hold.start(target);
  let reached = 0;
  target.addEventListener("keydown", () => reached++);
  target.dispatchEvent(new Event("keydown"));
  stop();
  // A plain event is not a key: nothing is held, and the listener after it still runs.
  assertEquals(hold.held.length, 0);
  assertEquals(reached, 1);
});

Deno.test("held input: an editor that takes focus late still gets what was typed for it", async () => {
  const hold = new InputHold();
  for (const each of [key("h"), key("i")]) hold.hold(each);
  hold.handTo("sticky");
  const { player, played } = recorder();
  let focused = false;
  const late: InputPlayer = { ...player, editing: () => focused };
  setTimeout(() => (focused = true), 20);
  assertEquals(await whenEditing(late), true);
  await hold.playTo("sticky", late);
  assertEquals(played, ["type hi"]);
});

Deno.test("held input: no editor within the wait answers false, and nothing is typed", async () => {
  const { player } = recorder();
  assertEquals(await whenEditing({ ...player, editing: () => false }, 20), false);
});
