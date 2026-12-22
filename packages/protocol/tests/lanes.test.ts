import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, present, PROTOTYPE_WORDS } from "#test-kit";
import { FAIRNESS, type Lane, LaneQueue, LANES, MAX_LANE_TASKS } from "../module.ts";

/**
 * Takes every task, in the order the queue gives them.
 */
function drain<Task>(queue: LaneQueue<Task>): Task[] {
  const taken: Task[] = [];
  for (let task = queue.shift(); task !== undefined; task = queue.shift()) taken.push(task);
  return taken;
}

Deno.test("lanes: the person first, then agents, then background, each in order", () => {
  const queue = new LaneQueue<string>();
  queue.push("background", "b1");
  queue.push("agent", "a1");
  queue.push("person", "p1");
  queue.push("agent", "a2");
  queue.push("person", "p2");
  assertEquals(queue.size(), 5);
  assertEquals(queue.size("agent"), 2);
  assertEquals(drain(queue), ["p1", "p2", "a1", "a2", "b1"]);
  assertEquals(queue.size(), 0);
});

Deno.test("lanes: empty lanes give nothing, and a lone lane runs straight through", () => {
  const queue = new LaneQueue<number>();
  assertEquals(queue.shift(), undefined);
  for (let index = 0; index < 25; index++) queue.push("background", index);
  assertEquals(drain(queue), Array.from({ length: 25 }, (_, index) => index));
});

Deno.test("lanes: a full top lane never starves the lowest lane waiting", () => {
  const queue = new LaneQueue<string>();
  for (let index = 0; index < 100; index++) queue.push("person", `p${index}`);
  queue.push("background", "b0");
  queue.push("background", "b1");
  queue.push("agent", "a0");
  const taken = drain(queue);
  // The tenth task is the first background one; once background is done, agents are the
  // lowest lane waiting and take the next tenth place.
  assertEquals(taken.indexOf("b0"), FAIRNESS - 1);
  assertEquals(taken.indexOf("b1"), 2 * FAIRNESS - 1);
  assertEquals(taken.indexOf("a0"), 3 * FAIRNESS - 1);
});

Deno.test("lanes: ten thousand tasks keep their order within each lane", () => {
  const queue = new LaneQueue<{ lane: Lane; index: number }>();
  for (let index = 0; index < 10_000; index++) {
    const lane = present(LANES[index % 3], "lane");
    queue.push(lane, { lane, index });
  }
  const taken = drain(queue);
  assertEquals(taken.length, 10_000);
  for (const lane of LANES) {
    const order = taken.filter((task) => task.lane === lane).map((task) => task.index);
    assertEquals(order, [...order].sort((first, second) => first - second));
  }
  // No run of more than FAIRNESS - 1 tasks passes while the lowest lane has work.
  let streak = 0;
  for (const task of taken.slice(0, 3_000)) {
    streak = task.lane === "background" ? 0 : streak + 1;
    if (streak >= FAIRNESS) throw new Error("background waited more than nine tasks");
  }
});

Deno.test("lanes: an unknown lane is refused, and clear empties every lane", () => {
  const queue = new LaneQueue<number>();
  for (const name of ["urgent", "", ...PROTOTYPE_WORDS]) {
    assertThrows(() => Reflect.apply(queue.push, queue, [name, 1]), Error, "no lane");
  }
  queue.push("agent", 1);
  queue.clear();
  assertEquals(queue.shift(), undefined);
});

Deno.test("lanes: edge: an undefined or null task is still a task, taken in its turn", () => {
  const queue = new LaneQueue<string | undefined | null>();
  queue.push("agent", undefined);
  queue.push("person", null);
  queue.push("background", "last");
  assertEquals(queue.size(), 3);
  assertEquals(queue.shift(), null);
  assertEquals(queue.shift(), undefined);
  assertEquals(queue.size(), 1);
  assertEquals(queue.shift(), "last");
  assertEquals(queue.shift(), undefined);
  assertEquals(queue.size(), 0);
});

Deno.test("lanes: a full lane takes nothing more, and the other lanes still do", () => {
  const queue = new LaneQueue<number>(3);
  assertEquals(queue.limit, 3);
  for (let task = 0; task < 3; task++) assert(queue.push("agent", task));
  assertEquals(queue.push("agent", 99), false, "the agents' lane is full");
  assert(queue.push("person", 7), "the person's lane is not");
  assertEquals(queue.size("agent"), 3);
  // Once a task is taken there is room again.
  assertEquals(queue.shift(), 7);
  assertEquals(queue.shift(), 0);
  assert(queue.push("agent", 3));
  assertEquals(drain(queue), [1, 2, 3]);
});

Deno.test("lanes: edge: a limit that is no whole positive number keeps the default", () => {
  for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
    assertEquals(new LaneQueue<number>(limit).limit, MAX_LANE_TASKS, String(limit));
  }
  assertEquals(new LaneQueue<number>().limit, MAX_LANE_TASKS);
});

Deno.test("lanes: hostile: a flood past the limit is turned away quickly and leaves the lane whole", () => {
  const queue = new LaneQueue<number>();
  let taken = 0;
  const started = performance.now();
  for (let task = 0; task < MAX_LANE_TASKS * 10; task++) {
    if (queue.push("background", task)) taken++;
  }
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
  assertEquals(taken, MAX_LANE_TASKS);
  assertEquals(queue.size(), MAX_LANE_TASKS);
  assertEquals(queue.shift(), 0);
});
