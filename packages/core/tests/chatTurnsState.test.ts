/**
 * @module
 * Where each board's last chat is in the vault (ADR-0670): the device state's `chat.turns`. A turn
 * is linked when its question is kept and closed when it ends; a second turn of the same chat
 * joins the board's last conversation and another chat starts it again; the newest thirty turns
 * and forty boards are kept; an id that does not read, a hostile page's value and a state file
 * that is damaged leave the value out and never another board's; and the biggest value that can
 * be kept is under the device state's size limit.
 */
import { assertEquals } from "@std/assert";
import {
  CHAT_TURNS,
  MAX_CHAT_TURN_BOARDS,
  MAX_CHAT_TURNS,
  MAX_DEVICE_TEXT,
} from "@notorious/protocol";
import { checkJson } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MemoryAppState } from "@notorious/vault";
import { deviceSetting, DeviceState } from "../src/deviceState.ts";

const BOARD = "01JB8Q00000000000000000NNE";
const OTHER_BOARD = "01JB8Q00000000000000000NNF";
const CHAT = "chat-0000-aaaa";
const NEW_CHAT = "chat-0000-bbbb";

/**
 * A 26 character id made from a number, in the form of a board or a thread.
 */
function idOf(index: number): string {
  return `01JB8Q${index.toString().padStart(20, "0")}`;
}

/**
 * What the device state holds of the chats, by board.
 */
async function turnsKept(keeper: DeviceState): Promise<Record<string, unknown>> {
  const text = (await keeper.read(null)).values["chat.turns"];
  return text === undefined ? {} : JSON.parse(text);
}

/**
 * The thread ids kept for `board`, read through the schema.
 */
async function threadsKept(keeper: DeviceState, board: string): Promise<readonly string[]> {
  const read = checkJson(CHAT_TURNS, (await keeper.read(null)).values["chat.turns"] ?? "{}");
  return read.ok && Object.hasOwn(read.value, board) ? read.value[board]?.threads ?? [] : [];
}

Deno.test("chat turns: a turn is linked as open, ends, and the next one joins the same conversation", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  assertEquals(await keeper.linkChatTurn(BOARD, CHAT, idOf(1)), true);
  assertEquals(await turnsKept(keeper), {
    [BOARD]: { chat: CHAT, threads: [idOf(1)], open: idOf(1) },
  });
  assertEquals(await keeper.endChatTurn(BOARD, CHAT, idOf(1)), true);
  assertEquals(await keeper.linkChatTurn(BOARD, CHAT, idOf(2)), true);
  assertEquals(await turnsKept(keeper), {
    [BOARD]: { chat: CHAT, threads: [idOf(1), idOf(2)], open: idOf(2) },
  });
});

Deno.test("chat turns: another chat on the board starts the board's last conversation again, and other boards stay", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  await keeper.linkChatTurn(BOARD, CHAT, idOf(1));
  await keeper.linkChatTurn(OTHER_BOARD, CHAT, idOf(2));
  await keeper.linkChatTurn(BOARD, NEW_CHAT, idOf(3));
  assertEquals(await turnsKept(keeper), {
    [OTHER_BOARD]: { chat: CHAT, threads: [idOf(2)], open: idOf(2) },
    [BOARD]: { chat: NEW_CHAT, threads: [idOf(3)], open: idOf(3) },
  });
});

Deno.test("chat turns: ending a turn that is not the open one, or of another chat, changes nothing", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  await keeper.linkChatTurn(BOARD, CHAT, idOf(1));
  const before = await turnsKept(keeper);
  assertEquals(await keeper.endChatTurn(BOARD, CHAT, idOf(9)), false);
  assertEquals(await keeper.endChatTurn(BOARD, NEW_CHAT, idOf(1)), false);
  assertEquals(await keeper.endChatTurn(OTHER_BOARD, CHAT, idOf(1)), false);
  assertEquals(await turnsKept(keeper), before);
});

Deno.test("chat turns: only the newest turns and boards are kept", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  for (let turn = 0; turn < MAX_CHAT_TURNS + 5; turn++) {
    await keeper.linkChatTurn(BOARD, CHAT, idOf(turn));
  }
  const threads = await threadsKept(keeper, BOARD);
  assertEquals(threads.length, MAX_CHAT_TURNS);
  assertEquals(threads.at(-1), idOf(MAX_CHAT_TURNS + 4));
  assertEquals(threads[0], idOf(5));
  for (let board = 0; board < MAX_CHAT_TURN_BOARDS + 3; board++) {
    await keeper.linkChatTurn(idOf(1000 + board), CHAT, idOf(board));
  }
  const boards = Object.keys(await turnsKept(keeper));
  assertEquals(boards.length, MAX_CHAT_TURN_BOARDS);
  // The board talked in longest ago went first; the newest is last.
  assertEquals(boards.includes(BOARD), false);
  assertEquals(boards.at(-1), idOf(1000 + MAX_CHAT_TURN_BOARDS + 2));
});

Deno.test("chat turns: the biggest value that can be kept is under the device state's size limit", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  for (let board = 0; board < MAX_CHAT_TURN_BOARDS; board++) {
    for (let turn = 0; turn < MAX_CHAT_TURNS; turn++) {
      await keeper.linkChatTurn(
        idOf(5000 + board),
        "c".repeat(64),
        `${"T".repeat(25)}${turn % 10}`,
      );
    }
  }
  const text = (await keeper.read(null)).values["chat.turns"] ?? "";
  assertEquals(Object.keys(JSON.parse(text)).length, MAX_CHAT_TURN_BOARDS);
  assertEquals(new TextEncoder().encode(text).length < MAX_DEVICE_TEXT, true, String(text.length));
});

Deno.test("hostile: an id that does not read is not linked, and nothing else changes", async () => {
  await expectPrototypeUntouched(async () => {
    const keeper = new DeviceState(new MemoryAppState());
    await keeper.linkChatTurn(BOARD, CHAT, idOf(1));
    const before = await turnsKept(keeper);
    const words = [...PROTOTYPE_WORDS, ...TEXT_EDGES, "", "a".repeat(65), "../x", "x y", "\u202e"];
    // A name such as "constructor" is a fine chat or thread id (letters only) and is kept as the text
    // it is; no word is ever a key, since a board is an id of 26 letters and digits.
    const idLike = /^[A-Za-z0-9_-]{8,64}$/;
    const threadLike = /^[A-Za-z0-9_-]{1,64}$/;
    for (const word of words) {
      assertEquals(await keeper.linkChatTurn(word, CHAT, idOf(2)), false, word);
      assertEquals(await keeper.linkChatTurn(BOARD, word, idOf(2)), idLike.test(word), word);
      assertEquals(await keeper.linkChatTurn(BOARD, CHAT, word), threadLike.test(word), word);
      assertEquals(await keeper.endChatTurn(BOARD, CHAT, word), threadLike.test(word), word);
    }
    assertEquals(Object.keys(await turnsKept(keeper)), Object.keys(before));
  });
});

Deno.test("hostile: a page cannot write the memory of the chats by hand, and a damaged file reads as none", async () => {
  const state = new MemoryAppState();
  const keeper = new DeviceState(state);
  const good = { [BOARD]: { chat: CHAT, threads: [idOf(1)], open: null } };
  await keeper.linkChatTurn(BOARD, CHAT, idOf(1));
  await keeper.endChatTurn(BOARD, CHAT, idOf(1));
  // Not even a value that would read: only the core writes the memory.
  const bad = [
    JSON.stringify(good),
    JSON.stringify({ forget: CHAT }),
    JSON.stringify({ forget: "short" }),
    JSON.stringify({ forget: CHAT, extra: 1 }),
    JSON.stringify({ forget: { __proto__: 1 } }),
    JSON.stringify({ forget: "x".repeat(65) }),
    JSON.stringify({ forget: CHAT.repeat(40) }),
    "not json",
    "[]",
    JSON.stringify({ __proto__: { x: 1 }, constructor: { chat: CHAT, threads: [], open: null } }),
    JSON.stringify({ [BOARD]: { chat: CHAT, threads: ["../etc/passwd"], open: null } }),
    JSON.stringify({ [BOARD]: { chat: CHAT, threads: [], open: 7 } }),
    JSON.stringify({ [BOARD]: { chat: "short", threads: [], open: null } }),
    JSON.stringify({ "not a board": { chat: CHAT, threads: [], open: null } }),
    JSON.stringify({
      [BOARD]: { chat: CHAT, threads: Array(MAX_CHAT_TURNS + 1).fill(idOf(1)), open: null },
    }),
    JSON.stringify({ [BOARD]: { chat: CHAT, threads: [], open: null, key: "sk-secret" } }),
  ];
  for (const value of bad) {
    // A forget word is only for no board; with one it is refused, as any other value is.
    assertEquals(await keeper.keep("chat.turns", BOARD, value), false, value);
    if (value !== JSON.stringify({ forget: CHAT })) {
      assertEquals(await keeper.keep("chat.turns", null, value), false, value);
    }
  }
  assertEquals(await turnsKept(keeper), good);
  // A state file damaged on disk reads as no conversations, and the next link starts afresh.
  await state.setSetting(deviceSetting("chat.turns"), "{ damaged");
  assertEquals(await turnsKept(keeper), {});
  assertEquals(await keeper.linkChatTurn(BOARD, CHAT, idOf(4)), true);
  assertEquals(
    checkJson(CHAT_TURNS, (await keeper.read(null)).values["chat.turns"] ?? "").ok,
    true,
  );
});

Deno.test("chat turns: many quick links keep every turn, in order", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  await Promise.all(
    Array.from({ length: 12 }, (_, turn) => keeper.linkChatTurn(BOARD, CHAT, idOf(turn))),
  );
  assertEquals(
    await threadsKept(keeper, BOARD),
    Array.from({ length: 12 }, (_, turn) => idOf(turn)),
  );
});

Deno.test("chat turns: a page that says a chat was left behind has it forgotten on every board, and no other chat", async () => {
  const state = new MemoryAppState();
  const keeper = new DeviceState(state);
  await keeper.linkChatTurn(BOARD, CHAT, idOf(1));
  await keeper.linkChatTurn(OTHER_BOARD, CHAT, idOf(2));
  await keeper.linkChatTurn(idOf(500), NEW_CHAT, idOf(3));
  assertEquals(await keeper.keep("chat.turns", null, JSON.stringify({ forget: CHAT })), true);
  assertEquals(Object.keys(await turnsKept(keeper)), [idOf(500)]);
  // Forgetting a chat that is not remembered is fine and changes nothing.
  assertEquals(await keeper.keep("chat.turns", null, JSON.stringify({ forget: CHAT })), true);
  assertEquals(Object.keys(await turnsKept(keeper)), [idOf(500)]);
  // The threads in the vault are not this memory's to touch: it holds ids only, and has none left to drop.
  assertEquals(await keeper.forgetChat("../x"), false);
});

Deno.test("chat turns: a turn that ends after its chat was left behind, on another window or board, brings nothing back", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  await keeper.linkChatTurn(BOARD, CHAT, idOf(1));
  // New chat is pressed in another window while the turn is still running.
  await keeper.forgetChat(CHAT);
  assertEquals(await keeper.endChatTurn(BOARD, CHAT, idOf(1)), false);
  assertEquals(await turnsKept(keeper), {});
  // A later question of the new chat starts the board afresh; the old turn's late end finds no place.
  await keeper.linkChatTurn(BOARD, NEW_CHAT, idOf(2));
  assertEquals(await keeper.endChatTurn(BOARD, CHAT, idOf(1)), false);
  assertEquals(await turnsKept(keeper), {
    [BOARD]: { chat: NEW_CHAT, threads: [idOf(2)], open: idOf(2) },
  });
  // A forget that arrives after the new chat began (the old id) leaves the new chat alone.
  await keeper.forgetChat(CHAT);
  assertEquals(Object.keys(await turnsKept(keeper)), [BOARD]);
});
