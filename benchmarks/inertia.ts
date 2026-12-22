/**
 * @module
 * The pan inertia benchmark (#1728, design specification 5.5.1): `canvas.pan-inertia.frame`, the
 * work a throw adds to one frame of the scene, its step on the frame's time and the camera it
 * moves, held to 0.2 ms at the 95th percentile, and none of it allocating. A throw's frame does
 * the same drawing as a pan does, which `canvas.pan-zoom.fps` holds at 10,000 blocks in the
 * Storybook probe; this measures what inertia puts on top of it. Throws are sampled from a drag
 * at 120 Hz and stepped at 120 Hz until they land, the first rounds warming the code.
 *
 * Allocation is counted with V8's collector exposed (`--v8-flags=--expose-gc`): the heap is
 * collected, a thousand throws are sampled, released and stepped, and what the heap grew by is
 * divided by the frames stepped. A step and a sample allocate nothing, so it reads 0.
 *
 * Run with `deno task benchmark:inertia [throws]`.
 */
import { type Camera, pan } from "../packages/canvas/src/camera.ts";
import { PanInertia } from "../packages/canvas/src/panInertia.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";
import { NotFoundError } from "@notorious/validation/errors";

const BUDGET_ID = "canvas.pan-inertia.frame";

/**
 * A frame at 120 Hz, in milliseconds.
 */
const FRAME_MS = 1000 / 120;

/**
 * The throw's time constant, `duration-inertia`, read from the kit's token sheet as the page reads
 * it; the run stops when it cannot be read.
 */
const TAU_MS = await inertiaToken();

/**
 * `--duration-inertia` in milliseconds, from `packages/ui/tokens/tokens.css`.
 */
async function inertiaToken(): Promise<number> {
  const sheet = await Deno.readTextFile(
    new URL("../packages/ui/tokens/tokens.css", import.meta.url),
  );
  const value = Number(/--duration-inertia:\s*([0-9.]+)ms;/.exec(sheet)?.[1]);
  if (!(value > 0)) {
    throw new NotFoundError({ message: "--duration-inertia is not in the token sheet" });
  }
  return value;
}

/**
 * The frame the allocation count steps at, in whole milliseconds (125 Hz).
 */
const COUNTED_FRAME_MS = 8;

/**
 * The throws run before the measured ones.
 */
const WARM_THROWS = 200;

/**
 * One measured run.
 */
export interface InertiaResult {
  readonly throws: number;
  readonly frames: number;
  readonly frameP50Ms: number;
  readonly frameP95Ms: number;
  /**
   * What the heap grew by for each frame stepped, in bytes, or null when the collector is not
   * exposed and nothing could be counted.
   */
  readonly bytesPerFrame: number | null;
}

/**
 * Samples a drag at `speed` px/ms over 100 ms, a move every `every` ms (120 Hz unless given),
 * and lets it go, so it throws; answers when it was let go.
 */
function thrown(inertia: PanInertia, speed: number, from: number, every = FRAME_MS): number {
  let time = from;
  for (let frame = 0; frame <= 12; frame++, time += every) {
    inertia.sample(speed * (time - from), speed * (time - from), 1, time);
  }
  inertia.release(time, TAU_MS);
  return time;
}

/**
 * Steps one throw to its end, each frame timed with its camera move; the times are pushed.
 */
function stepped(inertia: PanInertia, from: number, times: number[]): number {
  const step = new Float64Array(2);
  let camera: Camera = { x: 0, y: 0, zoom: 1 };
  let frames = 0;
  for (let now = from + FRAME_MS; inertia.moving; now += FRAME_MS) {
    const started = performance.now();
    inertia.step(now, step);
    camera = pan(camera, step[0] ?? 0, step[1] ?? 0);
    times.push(performance.now() - started);
    frames++;
  }
  return frames;
}

/**
 * What the heap grows by for each frame of `count` throws, or null without the collector.
 */
function bytesPerFrame(count: number): number | null {
  const collect: unknown = Reflect.get(globalThis, "gc");
  if (typeof collect !== "function") return null;
  const inertia = new PanInertia();
  const step = new Float64Array(2);
  Reflect.apply(collect, globalThis, []);
  const before = Deno.memoryUsage().heapUsed;
  let frames = 0;
  for (let index = 0; index < count; index++) {
    // Whole milliseconds and whole pixels, so what is handed to each call is a small integer the
    // engine never boxes: what the heap grows by is the inertia's own, as a frame would see.
    const released = thrown(inertia, 1 + (index % 5), index * 10_000, COUNTED_FRAME_MS);
    for (let now = released + COUNTED_FRAME_MS; inertia.step(now, step); now += COUNTED_FRAME_MS) {
      frames++;
    }
  }
  const grown = Deno.memoryUsage().heapUsed - before;
  return frames === 0 ? null : Math.max(0, grown) / frames;
}

/**
 * Runs `throws` measured throws.
 */
export function run(throws = 1_000): InertiaResult {
  const inertia = new PanInertia();
  const times: number[] = [];
  let frames = 0;
  // The warming throws are stepped into a list nobody reads; the measured ones into `times`.
  const warming: number[] = [];
  for (let index = -WARM_THROWS; index < throws; index++) {
    const released = thrown(inertia, 1 + Math.abs(index % 5), (index + WARM_THROWS) * 10_000);
    const counted = stepped(inertia, released, index < 0 ? warming : times);
    if (index >= 0) frames += counted;
  }
  const sorted = [...times].sort((left, right) => left - right);
  // The first count runs its loop cold, the second as a frame runs it; the second is kept.
  bytesPerFrame(throws);
  const bytes = bytesPerFrame(throws);
  return {
    throws,
    frames,
    frameP50Ms: Math.round(percentile(sorted, 50) * 10_000) / 10_000,
    frameP95Ms: Math.round(percentile(sorted, 95) * 10_000) / 10_000,
    bytesPerFrame: bytes,
  };
}

/**
 * Compares a run with its budget; a line per budget missed, and one when a frame allocated.
 */
export function checkBudget(file: unknown, result: InertiaResult): string[] {
  const missed = missedBudgets(file, [
    { id: BUDGET_ID, value: result.frameP95Ms, unmeasured: "no throw was measured" },
  ]);
  const bytes = result.bytesPerFrame;
  if (bytes === null) return [...missed, `${BUDGET_ID}: allocation was not counted (no gc)`];
  return bytes < 1
    ? missed
    : [...missed, `${BUDGET_ID}: a frame allocated ${roundToTenth(bytes)} bytes`];
}

if (import.meta.main) {
  const throws = Number(Deno.args[0] ?? "1000");
  const result = run(Number.isFinite(throws) && throws > 0 ? throws : 1_000);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
