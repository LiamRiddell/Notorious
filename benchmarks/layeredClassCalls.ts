/**
 * @module
 *
 * A synthetic reading for ADR-0623: the same work on one class with `#private` members and on a
 * chain of ten abstract layers with `protected` members, the shape the file split makes of a big
 * class. It times 20 million calls of a method that reads three fields and calls two others,
 * three passes, then the construction of 2 million instances of each. Run it with
 * `deno run benchmarks/layeredClassCalls.ts`. It reads nothing and writes nothing; its numbers
 * are readings for the decision, not a budget.
 */
import { printLine } from "../tools/printing.ts";

/**
 * Anything the timing loop can call.
 */
interface Ticker {
  tick(): number;
}

/**
 * The one-class shape: `#private` members and no inheritance.
 */
class SingleClass implements Ticker {
  #count = 0;
  #list: number[] = [1, 2, 3, 4, 5, 6, 7, 8];
  #sum = 0;

  #step(index: number): number {
    return (this.#list[index & 7] ?? 0) + this.#count;
  }

  #fold(): void {
    for (let index = 0; index < 8; index++) this.#sum += this.#step(index);
  }

  tick(): number {
    this.#count++;
    this.#fold();
    return this.#sum;
  }
}

abstract class LayerZero {
  protected count = 0;
  protected list: number[] = [1, 2, 3, 4, 5, 6, 7, 8];
  protected sum = 0;
  protected abstract fold(): void;
}

abstract class LayerOne extends LayerZero {
  protected abstract step(index: number): number;
}

abstract class LayerTwo extends LayerOne {}
abstract class LayerThree extends LayerTwo {}
abstract class LayerFour extends LayerThree {}
abstract class LayerFive extends LayerFour {}
abstract class LayerSix extends LayerFive {}

abstract class LayerSeven extends LayerSix {
  protected override step(index: number): number {
    return (this.list[index & 7] ?? 0) + this.count;
  }
}

abstract class LayerEight extends LayerSeven {
  protected override fold(): void {
    for (let index = 0; index < 8; index++) this.sum += this.step(index);
  }
}

/**
 * The chained shape: the same members spread over ten classes, the last one concrete.
 */
class LayeredClass extends LayerEight implements Ticker {
  tick(): number {
    this.count++;
    this.fold();
    return this.sum;
  }
}

/**
 * The time in milliseconds of `rounds` calls of `tick` on a fresh instance.
 */
function timeCalls(make: () => Ticker, rounds: number): number {
  const instance = make();
  let total = 0;
  const start = performance.now();
  for (let round = 0; round < rounds; round++) total += instance.tick() & 1;
  const elapsed = performance.now() - start;
  // The total is read so the loop cannot be dropped.
  if (total < 0) printLine(String(total));
  return elapsed;
}

/**
 * The time in milliseconds of `count` constructions.
 */
function timeConstructions(make: () => Ticker, count: number): number {
  const start = performance.now();
  for (let round = 0; round < count; round++) make();
  return performance.now() - start;
}

for (let pass = 0; pass < 3; pass++) {
  const single = timeCalls(() => new SingleClass(), 20_000_000);
  const layered = timeCalls(() => new LayeredClass(), 20_000_000);
  printLine(
    `single ${single.toFixed(0)} ms, layered ${layered.toFixed(0)} ms, ratio ${
      (layered / single).toFixed(3)
    }`,
  );
}
const singleBuilt = timeConstructions(() => new SingleClass(), 2_000_000);
const layeredBuilt = timeConstructions(() => new LayeredClass(), 2_000_000);
printLine(
  `construct single ${singleBuilt.toFixed(0)} ms, layered ${layeredBuilt.toFixed(0)} ms`,
);
