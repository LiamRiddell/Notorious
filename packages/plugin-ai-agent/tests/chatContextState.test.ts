/**
 * @module
 * The person's choices about the chat's context (agent chat step 5, section 8.3): following,
 * removing, pinning and adding, as pure changes that answer the next state or a refusal by name.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  addContext,
  CHIP_ID_PATTERN,
  type ContextChange,
  type ContextState,
  INITIAL_CONTEXT,
  isChipId,
  MAX_PINNED,
  pinLive,
  removeChip,
  setFollow,
  unpin,
} from "../src/chatContextState.ts";
import {
  block,
  board,
  BOARD_ID,
  derive,
  input,
  KNOWN,
  OTHER_BOARD_ID,
  stickies,
} from "./contextFixtures.ts";

/**
 * The state a change led to; fails the test on a refusal.
 */
function stateOf(change: ContextChange): ContextState {
  assert(change.ok, change.ok ? "" : `refused: ${change.refusal}`);
  return change.state;
}

const open = board([
  block("f", "frame", 0, 0, 1_000, 1_000),
  ...stickies(5).map((each) => ({ ...each, y: 10 })),
], ["s0", "s1"]);

Deno.test("following can be turned off and on, and says so", () => {
  const off = setFollow(INITIAL_CONTEXT, false);
  assert(off.ok && !off.state.follow && off.said.kind === "unfollowed");
  const on = setFollow(stateOf(off), true);
  assert(on.ok && on.state.follow && on.said.kind === "followed");
});

Deno.test("removing the live selection chip turns following off; removing it again is refused by name", () => {
  const off = stateOf(removeChip(INITIAL_CONTEXT, "selection"));
  assertFalse(off.follow);
  assertEquals(removeChip(off, "selection"), { ok: false, refusal: "noSuchChip" });
  assertFalse(derive(open, off).chips.some((chip) => chip.kind === "selection"));
});

Deno.test("removing the board, project and vault chips hides each, once", () => {
  let state = INITIAL_CONTEXT;
  for (const id of ["board", "project", "vault", "frame"]) {
    state = stateOf(removeChip(state, id));
    assertEquals(removeChip(state, id), { ok: false, refusal: "noSuchChip" });
  }
  assertEquals(state.hidden, ["board", "project", "vault", "frame"]);
});

Deno.test("a chip id is read through its pattern: prototype names, look-alikes and other shapes are refused before any lookup", () => {
  // A chip's pin keeps what it held, and the live chip stays beside it for the next selection.
  for (
    const id of [
      "constructor",
      "__proto__",
      "toString",
      "Selection",
      "sélection",
      "pin-",
      "pin-x",
      "pin-1234567",
      "",
      " selection",
      "selection ",
      "pin-1\n",
      "view\u0000",
    ]
  ) {
    assertFalse(isChipId(id), JSON.stringify(id));
    assertEquals(removeChip(INITIAL_CONTEXT, id), { ok: false, refusal: "noSuchChip" });
    assertEquals(unpin(INITIAL_CONTEXT, id), { ok: false, refusal: "noSuchChip" });
  }
  for (
    const id of ["selection", "frame", "board", "project", "vault", "view", "pin-1", "pin-999999"]
  ) {
    assert(CHIP_ID_PATTERN.test(id), id);
  }
  assertFalse(isChipId(3));
  assertFalse(isChipId(null));
});

Deno.test("pinning the live selection keeps its ids; the chip becomes pinned and following carries on for new selections", () => {
  const pinned = stateOf(pinLive(INITIAL_CONTEXT, "selection", input(open), KNOWN));
  assertEquals(pinned.pinned.length, 1);
  assertEquals(pinned.pinned[0]?.ids, ["s0", "s1"]);
  assertEquals(pinned.pinned[0]?.kinds, [["sticky", 2]]);
  const same = derive(open, pinned).chips;
  assertEquals(same.filter((chip) => chip.kind === "selection").map((chip) => chip.pinned), [true]);
  const moved = derive(board(open.blocks, ["s4"]), pinned).chips.filter((chip) =>
    chip.kind === "selection"
  );
  assertEquals(
    moved.map((chip) => chip.pinned),
    [true, false],
    "the pinned chip keeps its place and the live one follows the new selection after it",
  );
});

Deno.test("pinning the board, project and vault keeps their names", () => {
  let state = INITIAL_CONTEXT;
  for (const id of ["board", "project", "vault"]) {
    state = stateOf(pinLive(state, id, input(open), KNOWN));
  }
  assertEquals(state.pinned.map((item) => [item.kind, item.name]), [["board", "Planning"], [
    "project",
    "Trips",
  ], ["vault", "My vault"]]);
});

Deno.test("nothing to pin: no selection, no frame, no project, no board, no vault are refused by name", () => {
  // Eight pins are allowed; the ninth is refused and frees up again when one is removed.
  const none = board(stickies(2));
  assertEquals(pinLive(INITIAL_CONTEXT, "selection", input(none), KNOWN), {
    ok: false,
    refusal: "nothingToPin",
  });
  assertEquals(pinLive(INITIAL_CONTEXT, "frame", input(none), KNOWN), {
    ok: false,
    refusal: "nothingToPin",
  });
  assertEquals(pinLive(INITIAL_CONTEXT, "project", input({ ...none, project: null }), KNOWN), {
    ok: false,
    refusal: "nothingToPin",
  });
  assertEquals(pinLive(INITIAL_CONTEXT, "board", input(null), KNOWN), {
    ok: false,
    refusal: "noBoard",
  });
  assertEquals(pinLive({ ...INITIAL_CONTEXT }, "vault", { ...input(none), vault: null }, KNOWN), {
    ok: false,
    refusal: "noVault",
  });
  assertEquals(pinLive(INITIAL_CONTEXT, "view", input(none), KNOWN), {
    ok: false,
    refusal: "noSuchChip",
  });
  assertEquals(pinLive(INITIAL_CONTEXT, "pin-1", input(none), KNOWN), {
    ok: false,
    refusal: "noSuchChip",
  });
});

Deno.test("a chat holds up to eight pinned items; the ninth is refused and nothing changes", () => {
  let state = INITIAL_CONTEXT;
  for (let at = 0; at < MAX_PINNED; at++) {
    state = stateOf(
      addContext(state, { kind: "block", ids: [`s${at % 5}`] }, input(open), [], KNOWN),
    );
  }
  assertEquals(state.pinned.length, MAX_PINNED);
  assertEquals(addContext(state, { kind: "block", ids: ["s0"] }, input(open), [], KNOWN), {
    ok: false,
    refusal: "pinLimit",
  });
  assertEquals(pinLive(state, "board", input(open), KNOWN), { ok: false, refusal: "pinLimit" });
  const freed = stateOf(removeChip(state, "pin-3"));
  assertEquals(freed.pinned.length, MAX_PINNED - 1);
  const again = stateOf(pinLive(freed, "board", input(open), KNOWN));
  assertEquals(again.pinned.at(-1)?.id, `pin-${MAX_PINNED + 1}`, "ids are never reused");
});

Deno.test("unpinning a pinned selection brings the live chip back; other kinds just lose the pin", () => {
  const off = stateOf(setFollow(INITIAL_CONTEXT, false));
  const pinned = stateOf(addContext(off, { kind: "selection" }, input(open), [], KNOWN));
  const back = stateOf(unpin(pinned, "pin-1"));
  assert(back.follow);
  assertEquals(back.pinned, []);
  assertEquals(unpin(back, "pin-1"), { ok: false, refusal: "noSuchChip" });
});

Deno.test("adding: ids must be blocks on the board on screen; others are refused by name, and none is partly added", () => {
  // Adding checks every id against the board before anything is pinned.
  assertEquals(
    addContext(INITIAL_CONTEXT, { kind: "block", ids: ["nowhere"] }, input(open), [], KNOWN),
    { ok: false, refusal: "notOnBoard" },
  );
  assertEquals(
    addContext(
      INITIAL_CONTEXT,
      { kind: "selection", ids: ["s0", "nowhere"] },
      input(open),
      [],
      KNOWN,
    ),
    { ok: false, refusal: "notOnBoard" },
  );
  assertEquals(
    addContext(INITIAL_CONTEXT, { kind: "selection", ids: ["__proto__"] }, input(open), [], KNOWN),
    { ok: false, refusal: "nothingToPin" },
  );
  assertEquals(
    addContext(INITIAL_CONTEXT, { kind: "block", ids: ["s0", "s1"] }, input(open), [], KNOWN),
    { ok: false, refusal: "needsOneBlock" },
  );
  assertEquals(
    addContext(INITIAL_CONTEXT, { kind: "frame", ids: ["s0"] }, input(open), [], KNOWN),
    { ok: false, refusal: "notAFrame" },
  );
  assertEquals(
    addContext(INITIAL_CONTEXT, { kind: "selection", ids: ["s0"] }, input(null), [], KNOWN),
    { ok: false, refusal: "noBoard" },
  );
  const ok = stateOf(
    addContext(INITIAL_CONTEXT, { kind: "frame", ids: ["f"] }, input(open), [], KNOWN),
  );
  assertEquals(ok.pinned[0]?.kind, "frame");
});

Deno.test("adding a view pins the blocks in view, at most a hundred, and counts them all", () => {
  const many = board(stickies(300));
  const inView = many.blocks.map((each) => each.id);
  const state = stateOf(addContext(INITIAL_CONTEXT, { kind: "view" }, input(many), inView, KNOWN));
  assertEquals(state.pinned[0]?.ids.length, 100);
  assertEquals(state.pinned[0]?.total, 300);
  const chips = derive(many, state).chips;
  assertEquals(chips.find((chip) => chip.id === "pin-1")?.label, {
    tag: "capped",
    sent: 100,
    total: 300,
  });
  assertEquals(addContext(INITIAL_CONTEXT, { kind: "view" }, input(many), [], KNOWN), {
    ok: false,
    refusal: "nothingToPin",
  });
});

Deno.test("adding another board pins it; an unknown board is refused; the board on screen is brought back when removed", () => {
  // Another board is pinned by name; the one on screen comes back when it was removed.
  const other = stateOf(
    addContext(INITIAL_CONTEXT, { kind: "board", board: OTHER_BOARD_ID }, input(open), [], KNOWN),
  );
  assertEquals(other.pinned[0]?.name, "Roadmap");
  assertEquals(derive(open, other).send.others, [{ board: OTHER_BOARD_ID, ids: [] }]);
  assertEquals(
    addContext(
      INITIAL_CONTEXT,
      { kind: "board", board: "01JB8Q0000000000000000NONE" },
      input(open),
      [],
      KNOWN,
    ),
    { ok: false, refusal: "noSuchBoard" },
  );
  assertEquals(addContext(INITIAL_CONTEXT, { kind: "board" }, input(open), [], KNOWN), {
    ok: false,
    refusal: "nothingToPin",
  });
  const hidden = stateOf(removeChip(INITIAL_CONTEXT, "board"));
  const back = stateOf(
    addContext(hidden, { kind: "board", board: BOARD_ID }, input(open), [], KNOWN),
  );
  assertEquals(back.hidden, []);
  const projectBack = stateOf(
    addContext(
      stateOf(removeChip(INITIAL_CONTEXT, "project")),
      { kind: "project" },
      input(open),
      [],
      KNOWN,
    ),
  );
  assertEquals(projectBack.hidden, []);
});
