/**
 * @module
 * Undo puts deleted text back in its place (#813, ADR-0171), through the board actor. Two people
 * who deleted "hello" and " world" after an agent typed nearby get "hello world" back whichever
 * undoes first, every replica agreeing; a writer's own typing undone and redone around another's
 * keeps its order; and a seeded sweep of six writers typing, deleting, undoing and redoing in one
 * note checks after every change that no two characters ever swap and that an undo or redo only
 * touches text its writer typed or deleted.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, present } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation, HistoryStep, ServerMessage } from "@notorious/protocol";
import {
  BATCH_MS,
  BoardActor,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000WRD";

/**
 * A server with Quinn, Pat and the agent Rae on one board holding note n1 with "hello world".
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  const replicas: Board[] = [];
  for (const [kind, name] of [["person", "Quinn"], ["person", "Pat"], ["agent", "Rae"]] as const) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    replicas.push(await subscribed);
    clients.push(client);
  }
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    const reply = await request;
    // Each writer's editing locks end, so the next writer may change the same note.
    clock.advance(EDITING_IDLE_MS + 1);
    await settle();
    return reply;
  };
  const quinn = present(clients[0], "Quinn");
  const pat = present(clients[1], "Pat");
  const rae = present(clients[2], "Rae");
  await send(rae.command(BOARD, [{
    action: "add",
    block: { id: "n1", kind: "note", x: 0, y: 0, w: 200, h: 100, text: "hello world" },
  }]));
  const text = () => actor.board.block("n1")?.text;
  const agree = async () => {
    await send(Promise.resolve());
    for (const replica of replicas) assertEquals(replica.block("n1")?.text, text());
  };
  const close = () => {
    for (const client of clients) client.close();
    server.close();
  };
  return { quinn, pat, rae, send, text, agree, close };
}

for (const order of ["Pat first", "Quinn first"] as const) {
  Deno.test(`undo order: two deletions undone after an agent typed keep their order, ${order} (#813)`, async () => {
    const { quinn, pat, rae, send, text, agree, close } = await setup();
    await send(quinn.command(BOARD, [{ action: "delete", id: "n1", at: 5, length: 6 }]));
    await send(pat.command(BOARD, [{ action: "delete", id: "n1", at: 0, length: 5 }]));
    await send(rae.command(BOARD, [{ action: "insert", id: "n1", at: 0, text: "Hi " }]));
    const [first, second] = order === "Pat first" ? [pat, quinn] : [quinn, pat];
    assertEquals((await send(first.history(BOARD, "undo"))).type, "done");
    assertEquals((await send(second.history(BOARD, "undo"))).type, "done");
    assertEquals(text(), "Hi hello world");
    await agree();
    // Redone in turn, both deletions go again and the agent's words stay.
    await send(first.history(BOARD, "redo"));
    await send(second.history(BOARD, "redo"));
    assertEquals(text(), "Hi ");
    await agree();
    close();
  });
}

Deno.test("undo order: a writer's typing undone and redone around another's keeps its order", async () => {
  const { quinn, rae, send, text, agree, close } = await setup();
  // Quinn types "abc" at the end, then "Z" after its "a"; Rae types "!" in front of the note.
  await send(quinn.command(BOARD, [{ action: "insert", id: "n1", at: 11, text: "abc" }]));
  await send(quinn.command(BOARD, [{ action: "insert", id: "n1", at: 12, text: "Z" }]));
  await send(rae.command(BOARD, [{ action: "insert", id: "n1", at: 0, text: "!" }]));
  await send(quinn.history(BOARD, "undo"));
  await send(quinn.history(BOARD, "undo"));
  // Rae types where Quinn's text was, then Quinn redoes both.
  await send(rae.command(BOARD, [{ action: "insert", id: "n1", at: 12, text: "?" }]));
  await send(quinn.history(BOARD, "redo"));
  await send(quinn.history(BOARD, "redo"));
  assertEquals(text(), "!hello world?aZbc");
  await agree();
  close();
});

/**
 * A seeded generator of numbers from 0 up to 1.
 */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

const WRITERS = 6;

/**
 * The first character writer `w` types: each writer types its own block of distinct characters,
 * so every character says who typed it.
 */
function firstOf(writer: number): number {
  return 0x4e00 + writer * 2_000;
}

/**
 * The writer who typed a character.
 */
function ownerOf(character: string): number {
  return Math.floor(((character.codePointAt(0) ?? 0) - 0x4e00) / 2_000);
}

/**
 * The characters `earlier` and `later` share, in the order each holds them, when they differ.
 */
function swapped(earlier: string, later: string): string | null {
  const shared = new Set([...earlier].filter((character) => later.includes(character)));
  const before = [...earlier].filter((character) => shared.has(character)).join("");
  const after = [...later].filter((character) => shared.has(character)).join("");
  return before === after ? null : `${before} became ${after}`;
}

/**
 * A board actor with `WRITERS` writers and note n1, and how to send each of them a step.
 */
function sweepActor() {
  const clock = new SimulatedClock();
  const actor = new BoardActor(BOARD, Board.create(), { clock });
  const replies: ServerMessage[] = [];
  for (let writer = 0; writer <= WRITERS; writer++) {
    actor.subscribe({
      peer: {
        kind: writer % 2 === 0 ? "person" : "agent",
        name: `W${writer}`,
        session: `s${writer}`,
      },
      send: (message) => replies.push(message),
    }, 0);
  }
  const add: BoardOperation = {
    action: "add",
    block: { id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 },
  };
  actor.command(`s${WRITERS}`, 1, [add], null);
  clock.advance(EDITING_IDLE_MS + 1);
  const answer = (id: number) => replies.findLast((reply) => "id" in reply && reply.id === id);
  return { actor, clock, answer };
}

/**
 * Has `writer` take one random step as change `id`: type its next characters, delete some, or
 * undo or redo, half the time as part of its edit session. Answers which.
 */
function act(
  actor: BoardActor,
  random: () => number,
  writer: number,
  id: number,
  before: string,
  next: number[],
): "insert" | "delete" | HistoryStep {
  const session = `s${writer}`;
  const roll = random();
  const group = random() < 0.5 ? `g${writer}` : null;
  if (roll < 0.45) {
    let typed = "";
    for (let count = 0; count < 1 + Math.floor(random() * 3); count++) {
      typed += String.fromCodePoint(next[writer] ?? 0);
      next[writer] = (next[writer] ?? 0) + 1;
    }
    const input = { id: "n1", at: Math.floor(random() * (before.length + 1)), text: typed };
    actor.run(session, id, [{ command: "board.text.insert", input }], null, group);
    return "insert";
  }
  if (roll < 0.65 && before.length > 0) {
    const at = Math.floor(random() * before.length);
    const length = Math.min(before.length - at, 1 + Math.floor(random() * 3));
    const input = { id: "n1", at, length };
    actor.run(session, id, [{ command: "board.text.delete", input }], null, group);
    return "delete";
  }
  const step = roll < 0.85 ? "undo" : "redo";
  actor.history(session, id, step);
  return step;
}

/**
 * One seeded run: an error message for the first step that broke an invariant, or null.
 */
function sweep(seed: number, steps: number): string | null {
  const random = seeded(seed);
  const { actor, clock, answer } = sweepActor();
  const next = Array.from({ length: WRITERS }, (_, writer) => firstOf(writer));
  const deletedBy = Array.from({ length: WRITERS }, () => new Set<string>());
  const seen: string[] = [];
  const text = () => actor.board.block("n1")?.text ?? "";
  for (let step = 0, id = 10; step < steps; step++, id++) {
    const writer = Math.floor(random() * WRITERS);
    const before = text();
    const kind = act(actor, random, writer, id, before, next);
    clock.advance(EDITING_IDLE_MS + 1);
    const after = text();
    // A refused step changes nothing; a done one is checked against both invariants.
    if (answer(id)?.type !== "done") {
      if (after !== before) return `step ${step}: a refused ${kind} changed the text`;
      continue;
    }
    // A writer's deletions are text its undo and redo may put back or take again.
    const removed = [...before].filter((character) => !after.includes(character));
    const added = [...after].filter((character) => !before.includes(character));
    if (kind === "delete") { for (const character of removed) deletedBy[writer]?.add(character); }
    if (kind === "undo" || kind === "redo") {
      const foreign = [...removed, ...added].filter((character) =>
        ownerOf(character) !== writer && deletedBy[writer]?.has(character) !== true
      );
      if (foreign.length > 0) return `step ${step}: W${writer}'s ${kind} touched ${foreign}`;
      if (kind === "redo") { for (const character of removed) deletedBy[writer]?.add(character); }
    }
    // No two characters ever swap, against the last 60 texts.
    for (const earlier of seen) {
      const swap = swapped(earlier, after);
      if (swap !== null) return `step ${step}: W${writer}'s ${kind}: ${swap}`;
    }
    seen.push(after);
    if (seen.length > 60) seen.shift();
  }
  actor.close();
  return null;
}

Deno.test("undo order: sweep: six writers typing, deleting, undoing and redoing never reorder text", () => {
  const failures: string[] = [];
  for (let seed = 1; seed <= 12; seed++) {
    const failure = sweep(seed, 250);
    if (failure !== null) failures.push(`seed ${seed}: ${failure}`);
  }
  assertEquals(failures, []);
});

Deno.test("undo order: hostile: an undo in a note cut into thousands of pieces is refused or right", () => {
  const { actor, clock, answer } = sweepActor();
  const typed = "x".repeat(8_000);
  actor.command("s0", 2, [{ action: "insert", id: "n1", at: 0, text: typed }], null);
  clock.advance(EDITING_IDLE_MS + 1);
  // Another writer deletes every other character, one change each.
  for (let index = 0; index < 4_000; index++) {
    actor.command("s1", 3 + index, [{ action: "delete", id: "n1", at: index, length: 1 }], null);
    clock.advance(EDITING_IDLE_MS + 1);
  }
  const started = performance.now();
  actor.history("s0", 9_000, "undo");
  const took = performance.now() - started;
  const reply = answer(9_000);
  assert(reply !== undefined);
  // Either the undo is refused by name, or it removes exactly the writer's own characters.
  if (reply.type === "refused") assertEquals(reply.code, "conflict");
  else assertEquals(actor.board.block("n1")?.text, "");
  assertFasterThan(took, 2_000, `the undo took ${Math.round(took)} ms`);
  actor.close();
});
