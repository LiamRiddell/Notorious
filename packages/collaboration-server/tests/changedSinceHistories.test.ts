/**
 * @module
 * What changed since a point, checked on 200 generated histories (changedSince.ts, #4327,
 * ADR-0712): two or three devices that add, type, move, resize, connect, remove, undo and are
 * refused, and that sync late or not at all. Nothing expected here is worked out from the change
 * log the way the reader does it. Each device keeps the commands it has seen, each command is
 * compared on its writer's own board before and after, the board itself says what was there at
 * the point and at the end, and the full history reader says in what order and when.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { type Block, BoardHistoryReader, boardVersion, seededRandom } from "@notorious/model";
import type { BoardOperation, BoardPoint, ChangedKind, ChangedWriter } from "@notorious/protocol";
import { readCommitMessage } from "../src/commitMessage.ts";
import { added, ANA, cutsInHalf, Device, FACE, RESEARCH, SAM } from "./changedSinceBoards.ts";

const HISTORIES = 200;
const STEPS = 45;
const WRITERS = [SAM, RESEARCH, ANA];

/**
 * All but the last character of each device's replica id, so a seed makes the same peers each time.
 */
const REPLICA = "01JB8Q0000000000000000000";

/**
 * What one command did to one block or line, as its writer saw it.
 */
interface Effect {
  readonly key: string;
  readonly put: boolean;
  readonly taken: boolean;
  readonly moved: boolean;
  readonly changed: boolean;
}

interface Command {
  readonly note: string;
  /**
   * How many operations came before it, by the clock below.
   */
  readonly lamport: number;
  readonly writer: ChangedWriter;
  readonly effects: readonly Effect[];
}

/**
 * What a line stores that these histories change: its two ends.
 */
type Line = { readonly from: string | null; readonly to: string | null };

/**
 * The items on a board by `<of>:<id>`. A line whose end is gone is stored but not drawn until
 * that block is back, and it is there all the same.
 */
type Items = ReadonlyMap<string, Block | Line>;

interface Seat {
  readonly device: Device;
  readonly writer: ChangedWriter;
  readonly seen: Set<Command>;
  /**
   * The device's Lamport clock, counted from the first board: it moves on by each operation the
   * device writes, and a sync takes it to the later of the two.
   */
  clock: number;
  /**
   * The edits that undo this writer's last command.
   */
  undo: BoardOperation[];
}

/**
 * A moment on the first device: where it was, what it had seen, and what was on the board.
 */
interface Moment {
  readonly point: BoardPoint;
  readonly seen: ReadonlySet<Command>;
  readonly there: ReadonlySet<string>;
}

interface History {
  readonly seat: Seat;
  readonly moments: readonly [Moment, Moment, Moment];
  readonly refused: number;
}

function itemsOf({ board }: Device): Items {
  const items = new Map<string, Block | Line>();
  for (const [id, block] of board.blocks()) items.set(`block:${id}`, block);
  for (const id of board.connectorIds()) {
    const ends = board.connectorEnds(id);
    if (ends !== undefined) items.set(`connector:${id}`, ends);
  }
  return items;
}

/**
 * An item without its place and the stamps the server writes, to tell a change from a move.
 */
function contentOf(item: Block | Line): string {
  const left = new Set(["x", "y", "created", "edited", "author"]);
  return JSON.stringify(item, (key, value) => left.has(key) ? undefined : value);
}

function placeOf(item: Block | Line): string {
  return "x" in item ? `${item.x},${item.y}` : "";
}

/**
 * What differs between a board before and after a command.
 */
function effectsOf(before: Items, after: Items): Effect[] {
  const effects: Effect[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(key);
    const now = after.get(key);
    const both = old !== undefined && now !== undefined;
    const effect = {
      key,
      put: old === undefined,
      taken: now === undefined,
      moved: both && placeOf(old) !== placeOf(now),
      changed: both && contentOf(old) !== contentOf(now),
    };
    if (effect.put || effect.taken || effect.moved || effect.changed) effects.push(effect);
  }
  return effects;
}

/**
 * One random command for what is on the writer's board now.
 */
function randomEdit(device: Device, random: () => number, step: number): BoardOperation[] {
  const blocks = [...device.board.blocks().keys()].filter((id) => id !== "face");
  const lines = [...device.board.connectors().keys()];
  const pick = (ids: readonly string[]) => ids[Math.floor(random() * ids.length)];
  const id = pick(blocks);
  const other = pick(blocks);
  const line = pick(lines);
  const roll = random();
  // Each share of the roll is one kind of edit; a board with nothing to edit gets a new block.
  if (id === undefined || other === undefined || roll < 0.14) {
    return [added(`n${step}`, step, `text ${step}`, random() < 0.5 ? "note" : "sticky")];
  }
  if (roll < 0.32) return [{ action: "move", id, x: 1000 + step, y: 40 }];
  if (roll < 0.5) return [{ action: "insert", id, at: 0, text: `typed ${step} ` }];
  if (roll < 0.56) return [{ action: "delete", id, at: 0, length: 1 }];
  if (roll < 0.63) return [{ action: "resize", id, w: 200 + step, h: 130 }];
  if (roll < 0.73 && id !== other) {
    return [{ action: "connect", id: `l${step}`, from: id, to: other }];
  }
  if (roll < 0.78 && line !== undefined) return [{ action: "reverse", id: line }];
  if (roll < 0.82 && line !== undefined) return [{ action: "disconnect", id: line }];
  if (roll < 0.9) {
    return [{ action: "move", id, x: 2000 + step, y: 80 }, {
      action: "insert",
      id: other,
      at: 0,
      text: `both ${step} `,
    }];
  }
  return [{ action: "remove", id }];
}

/**
 * How many operations a device's board holds, from every writer.
 */
function operationsOf({ board }: Device): number {
  return Object.values(boardVersion(board.document)).reduce((sum, count) => sum + count, 0);
}

/**
 * Runs a command and keeps what it did, for the writer's device only until others sync.
 */
function run(
  seat: Seat,
  operations: readonly BoardOperation[],
  step: number,
  restoring: boolean,
): void {
  const { device, writer } = seat;
  const before = itemsOf(device);
  const note = `step ${step}`;
  const lamport = seat.clock;
  const held = operationsOf(device);
  try {
    seat.undo = device.by(writer, operations, { note, restoring });
  } finally {
    seat.clock += operationsOf(device) - held;
  }
  seat.seen.add({ note, lamport, writer, effects: effectsOf(before, itemsOf(device)) });
}

/**
 * Whether the board refused a command, which must leave it as it was. An undo is refused when
 * what it names has gone since.
 */
function isRefused(seat: Seat, attempt: () => void): boolean {
  const before = [...itemsOf(seat.device).keys()].sort();
  try {
    attempt();
    return false;
  } catch {
    assertEquals([...itemsOf(seat.device).keys()].sort(), before);
    seat.undo = [];
    return true;
  }
}

function sync(into: Seat, from: Seat): void {
  into.device.takeFrom(from.device);
  for (const command of from.seen) into.seen.add(command);
  into.clock = Math.max(into.clock, from.clock);
}

function momentOf({ device, seen }: Seat): Moment {
  return { point: device.point(), seen: new Set(seen), there: new Set(itemsOf(device).keys()) };
}

/**
 * The devices of one history, each with its own writer and all with the same four blocks.
 */
function seatsOf(count: number): [Seat, ...Seat[]] {
  const first = Device.create([
    added("a", 0, "first", "sticky"),
    added("b", 300),
    added("c", 600),
    added("face", 900, `${FACE} hello`),
  ], `${REPLICA}1`);
  const seat = (device: Device, writer: ChangedWriter): Seat => ({
    device,
    writer,
    seen: new Set(),
    clock: 0,
    undo: [],
  });
  const others = WRITERS.slice(1, count).map((writer, place) =>
    seat(first.copy(`${REPLICA}${place + 2}`), writer)
  );
  return [seat(first, SAM), ...others];
}

/**
 * One history from a seed. The first moment is the point, the second the end of a first page,
 * the third the end once every device has synced.
 */
function generate(seed: number): History {
  const random = seededRandom(seed);
  const seats = seatsOf(random() < 0.5 ? 2 : 3);
  const [first] = seats;
  const pick = () => seats[Math.floor(random() * seats.length)] ?? first;
  const pointAt = Math.floor(random() * (STEPS - 10));
  const untilAt = pointAt + 1 + Math.floor(random() * (STEPS - pointAt - 1));
  let point = momentOf(first);
  let until = point;
  let refused = 0;
  for (let step = 0; step < STEPS; step++) {
    if (step === pointAt) point = momentOf(first);
    if (step === untilAt) until = momentOf(first);
    const seat = pick();
    // A step is a sync, an undo, a command refused halfway, or, most often, a plain command.
    const roll = random();
    if (roll < 0.18) sync(seat, pick());
    else if (roll < 0.32) {
      const { undo } = seat;
      if (undo.length > 0 && isRefused(seat, () => run(seat, undo, step, true))) refused++;
    } else if (roll < 0.4) {
      const edits = [...randomEdit(seat.device, random, step), cutsInHalf("face")];
      assert(isRefused(seat, () => run(seat, edits, step, false)));
      refused++;
    } else run(seat, randomEdit(seat.device, random, step), step, false);
  }
  for (const other of seats) sync(first, other);
  return { seat: first, moments: [point, until, momentOf(first)], refused };
}

/**
 * When each command was made and its place in the order changes apply in, by its note.
 */
function replayed({ board }: Device): ReadonlyMap<string, { place: number; time: number }> {
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  try {
    const changes = reader.read(Number.MAX_SAFE_INTEGER);
    const order = new Map<string, { place: number; time: number }>();
    for (const [place, { message, time }] of changes.entries()) {
      const { note } = readCommitMessage(message);
      if (note !== null) order.set(note, { place, time });
    }
    return order;
  } finally {
    reader.free();
  }
}

/**
 * The words for what one writer did to one item, oldest first.
 */
function expectedKinds(
  effects: readonly Effect[],
  { before, after }: { readonly before: boolean; readonly after: boolean },
): ChangedKind[] {
  if (!before && !after) return [];
  const standing = effects.filter(({ put, taken }) => put || taken);
  if (!before && standing[0]?.put === true) return ["added"];
  if (!after && standing.at(-1)?.taken === true) return ["removed"];
  const kinds: ChangedKind[] = [];
  if (standing.length > 0 || effects.some(({ changed }) => changed)) kinds.push("changed");
  if (effects.some(({ moved }) => moved)) kinds.push("moved");
  return kinds;
}

/**
 * The rows Sam should be shown between two moments, newest first.
 */
function expectedRows(device: Device, from: Moment, to: Moment) {
  const order = replayed(device);
  const placeOfNote = (note: string) => order.get(note) ?? { place: -1, time: -1 };
  const since = [...to.seen]
    .filter((command) => !from.seen.has(command) && command.writer !== SAM)
    .sort((left, right) => placeOfNote(left.note).place - placeOfNote(right.note).place);
  // Edits of an item that was gone before the point, by a device that did not know, are shown.
  const standing = new Set(
    [...to.seen].filter((command) => !from.seen.has(command))
      .flatMap(({ effects }) => effects.filter(({ put, taken }) => put || taken))
      .map(({ key }) => key),
  );
  const presence = (item: string) =>
    standing.has(item)
      ? { before: from.there.has(item), after: to.there.has(item) }
      : { before: true, after: true };
  const rows = new Map<string, { item: string; effects: Effect[]; last: Command }>();
  for (const command of since) {
    for (const effect of command.effects) {
      const id = `${effect.key}:${command.writer.kind}:${command.writer.name}`;
      const effects = [...rows.get(id)?.effects ?? [], effect];
      rows.set(id, { item: effect.key, effects, last: command });
    }
  }
  return [...rows]
    .map(([id, { item, effects, last }]) => ({
      id,
      kinds: expectedKinds(effects, presence(item)),
      note: last.note,
      lamport: last.lamport,
      at: placeOfNote(last.note).time,
    }))
    .filter(({ kinds }) => kinds.length > 0)
    .sort((left, right) => right.lamport - left.lamport || (left.id < right.id ? -1 : 1))
    .map(({ id, kinds, note, at }) => ({ id, kinds, note, at }));
}

Deno.test("changedSince: 200 generated histories list what the devices themselves saw", () => {
  const met = new Map<string, number>();
  const count = (name: string, more = 1) => met.set(name, (met.get(name) ?? 0) + more);
  for (let seed = 1; seed <= HISTORIES; seed++) {
    const { seat: { device }, moments: [from, until, end], refused } = generate(seed);
    count("refused", refused);
    for (const to of [until, end]) {
      const page = device.since(from.point, SAM, { until: to === end ? null : to.point });
      const rows = page.rows.map(({ id, kinds, note, at }) => ({ id, kinds, note, at }));
      const expected = expectedRows(device, from, to);
      const name = `seed ${seed}, ${to === end ? "to the end" : "to the first page's point"}`;
      assertEquals(rows, expected, name);
      assertEquals({ total: page.total, unplaced: page.unplaced }, {
        total: expected.length,
        unplaced: 0,
      }, name);
      for (const { kinds } of rows) count(kinds.join(" and "));
    }
  }
  // Histories that never reach a case would prove nothing about it.
  for (const name of ["added", "removed", "changed", "moved", "changed and moved", "refused"]) {
    assert((met.get(name) ?? 0) > 50, `${name}: ${met.get(name) ?? 0}`);
  }
});
