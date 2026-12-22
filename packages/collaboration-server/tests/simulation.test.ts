/**
 * The 0.4.0 simulation (build prompt 03): one person and fourteen agents work one board for
 * an hour, randomly adding, moving, retitling and writing into blocks, locking, releasing and
 * breaking locks, and going idle. The hour runs on a simulated clock, so it takes seconds and
 * every run with the same seed is the same. At the end:
 *
 * - no edit the server confirmed is lost: every word written is in its block, and every block
 *   sits where its last confirmed move put it, with its last confirmed title;
 * - all fifteen replicas are identical to the server's board, change for change;
 * - every refusal is well formed, naming the holder and expiry of each lock in the way;
 * - an idle agent's locks end within five and a half minutes, no agent lock outlives thirty
 *   minutes, and a person can break an agent's lock.
 *
 * The time a change takes to reach every client is measured in real time by
 * `deno task benchmark:collaboration`, not here, where time is simulated.
 */
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board, seededRandom } from "@notorious/model";
import {
  type BoardOperation,
  isWellFormedRefusal,
  type LockDetails,
  type Writer,
} from "@notorious/protocol";
import {
  AGENT_IDLE_MS,
  AGENT_LEASE_MS,
  AGENT_MAX_HOLD_MS,
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
  type Reply,
  TICK_MS,
} from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";
/**
 * The simulated length; NOTORIOUS_SIM_MINUTES shortens it while working on the server.
 */
const MINUTES = (() => {
  try {
    const minutes = Number(Deno.env.get("NOTORIOUS_SIM_MINUTES") ?? "60");
    return Number.isFinite(minutes) && minutes > 0 ? minutes : 60;
  } catch {
    return 60;
  }
})();
const STEP_MS = 250;
const AGENTS = 14;

interface Expected {
  x: number;
  y: number;
  xSeq: number;
  title: string;
  titleSeq: number;
  tokens: Set<string>;
}

/**
 * One connected writer: its client, who it writes as, and its place in the roster (the
 * person is 0).
 */
interface Participant {
  readonly client: CollaborationClient;
  readonly writer: Writer;
  readonly index: number;
}

/**
 * Whether the agent at `index` is quiet in `minute`. Agents 13 and 14 go quiet for six
 * minutes in every twenty, holding what they locked.
 */
function isIdle(index: number, minute: number): boolean {
  return index >= AGENTS - 1 && minute % 20 >= 10 && minute % 20 < 16;
}

/**
 * The simulated hour: the server, its fifteen writers, what each writer does, what the
 * server confirmed, and the checks made along the way and at the end.
 */
class Simulation {
  /**
   * The clock the server runs on; it moves only when the simulation advances it.
   */
  readonly clock = new SimulatedClock();
  readonly server = new CollaborationServer({ clock: this.clock, scheduleWork: AT_ONCE });
  readonly actor = this.server.openBoard(BOARD, Board.create());
  readonly #random = seededRandom(20261005);
  readonly #writers: Participant[] = [];
  /**
   * What the server confirmed for each block, to check nothing is lost.
   */
  readonly #expected = new Map<string, Expected>();
  /**
   * The blocks the server confirmed adding and has not confirmed removing.
   */
  readonly #live: string[] = [];
  readonly #removed = new Set<string>();
  /**
   * Counts of what happened, to check every path was exercised.
   */
  readonly #stats = {
    done: 0,
    refused: new Map<string, number>(),
    malformed: new Array<string>(),
    breaks: 0,
    idleExpiries: 0,
  };
  #counter = 0;
  /**
   * For each quiet spell begun: the agent's session, and when its locks must be gone.
   */
  readonly #idleChecks: { session: string; at: number }[] = [];
  /**
   * The one lock agent 12 takes early and keeps while working, to meet the thirty-minute
   * limit.
   */
  #longLock: { block: string; session: string; takenAt: number } | null = null;

  /**
   * Connects the person and every agent, each saying hello and subscribing to the board.
   */
  async connectWriters(): Promise<void> {
    const roster: Writer[] = [
      { kind: "person", name: "Sam" },
      ...Array.from(
        { length: AGENTS },
        (_, i) => ({ kind: "agent" as const, name: `Agent ${i + 1}` }),
      ),
    ];
    for (const [index, writer] of roster.entries()) {
      const [serverEnd, clientEnd] = inProcessPair();
      this.server.connect(serverEnd);
      const client = new CollaborationClient(clientEnd);
      const hello = client.hello(writer);
      await settle();
      await hello;
      const subscribed = client.subscribe(BOARD);
      await settle();
      await subscribed;
      this.#writers.push({ client, writer, index });
    }
  }

  /**
   * Runs every step of the simulated time: each writer acts, the clock moves on, and the
   * lock rules are checked.
   */
  async run(): Promise<void> {
    const steps = (MINUTES * 60_000) / STEP_MS;
    for (let step = 0; step < steps; step++) {
      const minute = Math.floor((step * STEP_MS) / 60_000);
      for (const participant of this.#writers) {
        if (participant.writer.kind === "person") this.#actAsPerson(participant.client);
        else this.#actAsAgent(participant, step, minute);
      }
      await settle();
      this.clock.advance(STEP_MS);
      await settle();
      this.#assertNoStaleLock();
      this.#assertIdleLocksEnded();
      this.#assertLongLockEnded();
    }
  }

  /**
   * Lets the last batch out to every client.
   */
  async drain(): Promise<void> {
    this.clock.advance(1_000);
    await settle();
    this.actor.flush();
    await settle();
  }

  /**
   * A random item of `items`.
   */
  #pick<T>(items: readonly T[]): T {
    return present(items[Math.floor(this.#random() * items.length)], "item");
  }

  /**
   * A fresh name starting with `prefix`.
   */
  #next(prefix: string): string {
    return `${prefix}${(this.#counter++).toString(36)}`;
  }

  /**
   * Counts the reply to a request, calling `onDone` with its sequence number when the server
   * confirmed it, and keeping any refusal that is not well formed.
   */
  #record(promise: Promise<Reply>, onDone: (seq: number | null) => void): void {
    promise.then((reply) => {
      if (reply.type === "done") {
        this.#stats.done++;
        onDone(reply.seq);
        return;
      }
      this.#stats.refused.set(reply.code, (this.#stats.refused.get(reply.code) ?? 0) + 1);
      if (!isWellFormedRefusal(reply, this.clock.now())) {
        this.#stats.malformed.push(JSON.stringify(reply));
      }
    });
  }

  /**
   * One step of the person's work: mostly adding, moving and writing, sometimes locking,
   * and now and then breaking an agent's lock.
   */
  #actAsPerson(client: CollaborationClient): void {
    const choice = this.#random();
    if (choice < 0.1) this.#add(client, false);
    else if (choice < 0.2) this.#move(client);
    else if (choice < 0.26) this.#write(client);
    else if (choice < 0.28) this.#retitle(client);
    else if (choice < 0.29) this.#lockSome(client);
    else if (choice < 0.31) this.#unlockOwn(client);
    else if (choice < 0.315) this.#breakAgentLock(client);
  }

  /**
   * One step of an agent's work. A quiet agent does nothing, and the first step of its quiet
   * spell sets when its locks must be gone; agent 12 holds its long lock and renews; the
   * others edit at random.
   */
  #actAsAgent(participant: Participant, step: number, minute: number): void {
    const { client, index } = participant;
    const session = client.peer?.session ?? "";
    if (isIdle(index, minute)) {
      if (!isIdle(index, Math.floor(((step - 1) * STEP_MS) / 60_000)) && step > 0) {
        this.#idleChecks.push({
          session,
          at: this.clock.now() + AGENT_IDLE_MS + AGENT_LEASE_MS + TICK_MS,
        });
      }
      return;
    }
    if (index === AGENTS - 2 && this.#longLock === null && step > 40 && this.#live.length > 0) {
      const block = present(this.#live[0], "live block");
      this.#longLock = { block, session, takenAt: this.clock.now() };
      this.#record(client.lock(BOARD, [block], "held"), () => {});
      return;
    }
    if (index === AGENTS - 2) {
      if (this.#random() < 0.05) this.#record(client.renew(), () => {});
      return;
    }
    this.#editAsAgent(client, index, step);
  }

  /**
   * A busy agent's random edit for one step, and now and then a move of its cursor.
   */
  #editAsAgent(client: CollaborationClient, index: number, step: number): void {
    const choice = this.#random();
    if (choice < 0.015) this.#add(client, this.#random() < 0.3);
    else if (choice < 0.04) this.#move(client);
    else if (choice < 0.06) this.#write(client);
    else if (choice < 0.065) this.#retitle(client);
    else if (choice < 0.072) this.#lockSome(client);
    else if (choice < 0.08) this.#unlockOwn(client);
    else if (choice < 0.083) this.#removeTemporary(client);
    if (step % 40 === index) {
      client.presence(BOARD, { x: this.#random() * 1000, y: this.#random() * 1000 }, []);
    }
  }

  /**
   * Adds a block at a random place. A temporary one may later be removed; the others are
   * written into.
   */
  #add(client: CollaborationClient, temporary: boolean): void {
    const id = this.#next(temporary ? "tmp" : "b");
    const x = Math.round(this.#random() * 4000);
    const y = Math.round(this.#random() * 3000);
    const operations: BoardOperation[] = [{
      action: "add",
      block: { id, kind: this.#pick(["note", "sticky"] as const), x, y, w: 200, h: 120 },
    }];
    this.#record(client.command(BOARD, operations, "add a block"), (seq) => {
      this.#expected.set(id, {
        x,
        y,
        xSeq: seq ?? 0,
        title: "",
        titleSeq: seq ?? 0,
        tokens: new Set(),
      });
      this.#live.push(id);
    });
  }

  /**
   * Moves a random block to a random place.
   */
  #move(client: CollaborationClient): void {
    if (this.#live.length === 0) return;
    const id = this.#pick(this.#live);
    const x = Math.round(this.#random() * 4000);
    const y = Math.round(this.#random() * 3000);
    this.#record(client.command(BOARD, [{ action: "move", id, x, y }]), (seq) => {
      const block = this.#expected.get(id);
      if (block !== undefined && seq !== null && seq > block.xSeq) {
        Object.assign(block, { x, y, xSeq: seq });
      }
    });
  }

  /**
   * Gives a random block a fresh title.
   */
  #retitle(client: CollaborationClient): void {
    if (this.#live.length === 0) return;
    const id = this.#pick(this.#live);
    const title = this.#next("title-");
    this.#record(client.command(BOARD, [{ action: "title", id, title }]), (seq) => {
      const block = this.#expected.get(id);
      if (block !== undefined && seq !== null && seq > block.titleSeq) {
        Object.assign(block, { title, titleSeq: seq });
      }
    });
  }

  /**
   * Writes a unique word into a random block that is not temporary.
   */
  #write(client: CollaborationClient): void {
    const targets = this.#live.filter((id) => !id.startsWith("tmp"));
    if (targets.length === 0) return;
    const id = this.#pick(targets);
    const token = `[${this.#next("w")}]`;
    // Written at the start, which never falls inside another writer's word.
    this.#record(client.command(BOARD, [{ action: "insert", id, at: 0, text: token }]), () => {
      this.#expected.get(id)?.tokens.add(token);
    });
  }

  /**
   * Removes a random temporary block.
   */
  #removeTemporary(client: CollaborationClient): void {
    const temporary = this.#live.filter((id) => id.startsWith("tmp"));
    if (temporary.length === 0) return;
    const id = this.#pick(temporary);
    this.#record(client.command(BOARD, [{ action: "remove", id }]), () => {
      this.#removed.add(id);
      this.#expected.delete(id);
      this.#live.splice(this.#live.indexOf(id), 1);
    });
  }

  /**
   * Locks one to three random blocks.
   */
  #lockSome(client: CollaborationClient): void {
    if (this.#live.length === 0) return;
    const blocks = [
      ...new Set(
        Array.from({ length: 1 + Math.floor(this.#random() * 3) }, () => this.#pick(this.#live)),
      ),
    ];
    this.#record(client.lock(BOARD, blocks, "held"), () => {});
  }

  /**
   * Releases every lock the writer holds.
   */
  #unlockOwn(client: CollaborationClient): void {
    const own = this.actor.locks()
      .filter((lock) => lock.holder.session === client.peer?.session)
      .map((lock) => lock.block);
    if (own.length > 0) this.#record(client.unlock(BOARD, own), () => {});
  }

  /**
   * Breaks the first agent's lock the writer can see.
   */
  #breakAgentLock(client: CollaborationClient): void {
    const agentLock = client.locks(BOARD).find((lock: LockDetails) => lock.holder.kind === "agent");
    if (agentLock !== undefined) {
      this.#record(client.breakLocks(BOARD, [agentLock.block]), () => this.#stats.breaks++);
    }
  }

  /**
   * No lock outlives its expiry by more than one housekeeping tick.
   */
  #assertNoStaleLock(): void {
    for (const lock of this.actor.locks()) {
      if (lock.expires === null) continue;
      assert(
        lock.expires > this.clock.now() - TICK_MS - STEP_MS,
        `stale lock ${JSON.stringify(lock)}`,
      );
    }
  }

  /**
   * An idle agent's locks have ended five and a half minutes into its quiet spell.
   */
  #assertIdleLocksEnded(): void {
    for (const check of this.#idleChecks.filter((due) => due.at <= this.clock.now())) {
      const held = this.actor.locks().filter((lock) =>
        lock.holder.session === check.session && lock.kind === "held"
      );
      assertEquals(held, [], "an idle agent's locks end");
      this.#stats.idleExpiries++;
      this.#idleChecks.splice(this.#idleChecks.indexOf(check), 1);
    }
  }

  /**
   * The long-held lock ends at thirty minutes, though its agent kept working.
   */
  #assertLongLockEnded(): void {
    const longLock = this.#longLock;
    if (longLock === null) return;
    if (this.clock.now() <= longLock.takenAt + AGENT_MAX_HOLD_MS + TICK_MS + STEP_MS) return;
    const { block, session } = longLock;
    assert(
      !this.actor.locks().some((lock) =>
        lock.block === block && lock.holder.session === session && lock.kind === "held"
      ),
    );
  }

  /**
   * Nothing the server confirmed is lost: every block sits where its last move put it, with
   * its last title and every word written into it, and removed blocks are gone.
   */
  assertNothingLost(): void {
    const final = this.actor.board.blocks();
    for (const [id, block] of this.#expected) {
      const got = final.get(id);
      assert(got !== undefined, `block ${id} is on the board`);
      assertEquals([got.x, got.y], [block.x, block.y], `${id} is where its last move put it`);
      assertEquals(got.title, block.title, `${id} has its last title`);
      for (const token of block.tokens) assert(got.text.includes(token), `${token} is in ${id}`);
    }
    for (const id of this.#removed) assert(!final.has(id), `${id} was removed`);
  }

  /**
   * Every replica is the server's board, change for change.
   */
  assertReplicasMatch(): void {
    const serverBlocks = JSON.stringify([...this.actor.board.blocks().values()]);
    const serverVersion = this.actor.board.document.version();
    for (const { client, writer } of this.#writers) {
      const replica = client.replica(BOARD);
      assert(replica !== undefined);
      assertEquals(
        JSON.stringify([...replica.blocks().values()]),
        serverBlocks,
        `${writer.name}'s replica`,
      );
      assert(
        !replica.document.changedSince(serverVersion),
        `${writer.name} has nothing the server lacks`,
      );
      assert(
        !this.actor.board.document.changedSince(replica.document.version()),
        `${writer.name} has every change`,
      );
    }
  }

  /**
   * Every refusal was well formed, and the paths were exercised.
   */
  assertPathsExercised(): void {
    const stats = this.#stats;
    assertEquals(stats.malformed, []);
    assert(stats.done > 1_000 * (MINUTES / 60), `${stats.done} confirmed requests`);
    assert((stats.refused.get("locked") ?? 0) > 0, "some edits met a lock");
    if (MINUTES >= 30) {
      assert(stats.breaks > 0, "the person broke an agent's lock");
      assert(stats.idleExpiries > 0, "an idle agent's locks ended");
    }
  }

  /**
   * Prints one line of results.
   */
  report(): void {
    const stats = this.#stats;
    printLine(
      `simulated ${MINUTES} min: ${stats.done} confirmed, refused ${
        JSON.stringify(Object.fromEntries(stats.refused))
      }, ` +
        `${this.actor.board.blocks().size} blocks, ${stats.breaks} breaks, ` +
        `${stats.idleExpiries} idle expiries, seq ${this.actor.seq}`,
    );
  }
}

/**
 * Prints one line to standard output.
 */
function printLine(text: string): void {
  Deno.stdout.writeSync(new TextEncoder().encode(`${text}\n`));
}

Deno.test({
  name: `collaboration: one person and ${AGENTS} agents on one board for ${MINUTES} minutes`,
  // The test drives its own clock; real timers are not used.
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    const simulation = new Simulation();
    await simulation.connectWriters();
    await simulation.run();
    await simulation.drain();
    simulation.assertNothingLost();
    simulation.assertReplicasMatch();
    simulation.assertPathsExercised();
    simulation.report();
    simulation.server.close();
  },
});
