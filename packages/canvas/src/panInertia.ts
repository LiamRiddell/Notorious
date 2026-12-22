/**
 * @module
 * Pan inertia (#1728, design specification 4.18.2 and 5.5.1): when a drag pan is let go while it
 * moves, the board carries on and slows to a stop. The release speed is read by least squares
 * over the drag's last moves (a ring of eight in a `Float64Array`, the moves of the last 100 ms),
 * so one jittery move does not throw it; a drag held still for 50 ms before it is let go, or let
 * go under 0.25 px/ms, does not throw; a throw is capped at 6 px/ms. The board then moves by
 * `offset(t) = v0 x tau x (1 - exp(-t / tau))`, `tau` being `duration-inertia` (325 ms), so the
 * whole throw is `v0 x tau` and the path is the same at 60, 120 and 144 Hz. It lands on its last
 * place once less than half a pixel is left. Everything is preallocated: a sample, a release and
 * a step allocate nothing. Reduced motion (a `tau` of 0) never throws.
 *
 * ```mermaid
 * flowchart LR
 *   DRAG["Drag pan moves"] -->|"sample"| RING["Ring of the last 8 moves"]
 *   RING -->|"release"| SPEED{"Held? Fast enough?"}
 *   SPEED -->|"no"| STOP["Stops where it is"]
 *   SPEED -->|"yes, capped"| THROW["Each frame: offset(t)"]
 *   THROW -->|"under half a pixel left"| LAND["Lands"]
 *   INPUT["Any press, wheel, key, zoom or camera command"] -->|"stop"| STOP
 * ```
 */
import type { Camera } from "./camera.ts";

/**
 * How many of the drag's last moves are kept.
 */
export const INERTIA_SAMPLES = 8;

/**
 * The moves the release speed is read from: those of the last 100 ms before the last one.
 */
export const VELOCITY_WINDOW_MS = 100;

/**
 * A drag whose last move is older than this at release was held still: no throw.
 */
export const HELD_MS = 50;

/**
 * The slowest release that throws, in screen pixels a millisecond (250 px/s).
 */
export const START_SPEED = 0.25;

/**
 * The fastest throw, in screen pixels a millisecond (6,000 px/s).
 */
export const MAX_SPEED = 6;

/**
 * Once less than this many screen pixels of the throw are left, the board lands.
 */
export const STOP_DISTANCE = 0.5;

/**
 * The fields of one sample in the ring: its time, its place across and down, and the zoom.
 */
const FIELDS = 4;

/**
 * Where each of the throw's numbers sits in its typed array.
 */
const SPEED_X = 0, SPEED_Y = 1, TAU = 2, START = 3, CARRIED_X = 4, CARRIED_Y = 5;
const THROW_FIELDS = 6;

/**
 * How far a throw at `speed` has carried after `elapsedMs`, with time constant `tauMs`.
 */
export function inertiaOffset(speed: number, tauMs: number, elapsedMs: number): number {
  if (!(tauMs > 0) || !(elapsedMs > 0)) return 0;
  return speed * tauMs * (1 - Math.exp(-elapsedMs / tauMs));
}

/**
 * One board's pan inertia: the drag's last moves, and the throw under way.
 */
export class PanInertia {
  readonly #ring = new Float64Array(INERTIA_SAMPLES * FIELDS);
  #count = 0;
  #next = 0;
  /**
   * The throw's numbers in one typed array, so writing them never boxes a number on the heap: its
   * speed across and down, its time constant, its start, and how far it has carried each way.
   */
  readonly #throw = new Float64Array(THROW_FIELDS);
  readonly #step = new Float64Array(2);
  #moving = false;

  /**
   * Whether a throw is under way.
   */
  get moving(): boolean {
    return this.#moving;
  }

  /**
   * The throw's speed across and down, in screen pixels a millisecond; 0 with none.
   */
  get speedX(): number {
    return this.#moving ? this.#throw[SPEED_X] ?? 0 : 0;
  }

  get speedY(): number {
    return this.#moving ? this.#throw[SPEED_Y] ?? 0 : 0;
  }

  /**
   * Notes a move of the drag at `time`: the board's place on screen (`x`, `y`, any fixed origin)
   * and the zoom. A place or time that is not finite is not kept.
   */
  sample(x: number, y: number, zoom: number, time: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(time)) return;
    const at = this.#next * FIELDS;
    this.#ring[at] = time;
    this.#ring[at + 1] = x;
    this.#ring[at + 2] = y;
    this.#ring[at + 3] = zoom;
    this.#next = (this.#next + 1) % INERTIA_SAMPLES;
    this.#count = Math.min(INERTIA_SAMPLES, this.#count + 1);
  }

  /**
   * Notes a move of the drag from the camera it left at `time`: the board's origin on screen and
   * the zoom.
   */
  sampleCamera(
    camera: { readonly x: number; readonly y: number; readonly zoom: number },
    time: number,
  ): void {
    this.sample(-camera.x * camera.zoom, -camera.y * camera.zoom, camera.zoom, time);
  }

  /**
   * Forgets the drag's moves and stops any throw where it is.
   */
  stop(): void {
    this.#count = 0;
    this.#next = 0;
    this.#moving = false;
  }

  /**
   * The drag is let go at `time`: throws when its last move is recent, its speed at least
   * START_SPEED and its zoom unchanged (a pinch that zoomed does not throw), at most MAX_SPEED,
   * with time constant `tauMs` (0 under reduced motion, which never throws). Whether it threw.
   */
  release(time: number, tauMs: number): boolean {
    const thrown = tauMs > 0 && this.#readSpeed(time);
    this.#count = 0;
    this.#next = 0;
    this.#moving = thrown;
    if (!thrown) return false;
    const numbers = this.#throw;
    const speedX = numbers[SPEED_X] ?? 0, speedY = numbers[SPEED_Y] ?? 0;
    const cut = Math.min(1, MAX_SPEED / Math.hypot(speedX, speedY));
    numbers[SPEED_X] = speedX * cut;
    numbers[SPEED_Y] = speedY * cut;
    numbers[TAU] = tauMs;
    numbers[START] = time;
    numbers[CARRIED_X] = 0;
    numbers[CARRIED_Y] = 0;
    return true;
  }

  /**
   * Moves the throw on to `now`, writing into `step` how far the board moves on screen since the
   * last step, across and down; whether it still moves after this step. With no throw, it writes
   * nothing and answers false.
   */
  step(now: number, step: Float64Array): boolean {
    if (!this.#moving) return false;
    const numbers = this.#throw;
    const speedX = numbers[SPEED_X] ?? 0, speedY = numbers[SPEED_Y] ?? 0, tau = numbers[TAU] ?? 0;
    const elapsed = Math.max(0, now - (numbers[START] ?? 0));
    // Math.hypot takes its arguments as a list; the square root of the sum allocates nothing.
    const left = Math.sqrt(speedX * speedX + speedY * speedY) * tau * Math.exp(-elapsed / tau);
    // Under half a pixel left, or a clock that is broken: the board lands on its last place.
    const landed = !(left >= STOP_DISTANCE) || !Number.isFinite(elapsed);
    const x = landed ? speedX * tau : inertiaOffset(speedX, tau, elapsed);
    const y = landed ? speedY * tau : inertiaOffset(speedY, tau, elapsed);
    step[0] = x - (numbers[CARRIED_X] ?? 0);
    step[1] = y - (numbers[CARRIED_Y] ?? 0);
    numbers[CARRIED_X] = x;
    numbers[CARRIED_Y] = y;
    if (landed) this.#moving = false;
    return !landed;
  }

  /**
   * `camera` carried on by the throw's step at `now` (`step`): as it is with no throw, and
   * landed on the throw's last place on its last step.
   */
  carry(camera: Camera, now: number): Camera {
    const step = this.#step;
    step[0] = 0;
    step[1] = 0;
    this.step(now, step);
    const across = step[0] ?? 0, down = step[1] ?? 0;
    if (across === 0 && down === 0) return camera;
    return {
      x: camera.x - across / camera.zoom,
      y: camera.y - down / camera.zoom,
      zoom: camera.zoom,
    };
  }

  /**
   * Reads the release speed into the throw's speeds by least squares over the samples of
   * the VELOCITY_WINDOW_MS before the last; false when the drag was held, too slow, zoomed or
   * had too few moves.
   */
  #readSpeed(time: number): boolean {
    if (this.#count < 2) return false;
    const ring = this.#ring;
    const last = ((this.#next - 1 + INERTIA_SAMPLES) % INERTIA_SAMPLES) * FIELDS;
    const lastTime = ring[last] ?? 0;
    const zoom = ring[last + 3] ?? 0;
    if (!(time - lastTime <= HELD_MS)) return false;
    // The means of the samples in the window, then the slopes of place against time.
    let used = 0, meanTime = 0, meanX = 0, meanY = 0;
    for (let index = 0; index < this.#count; index++) {
      const at = index * FIELDS;
      const sampled = ring[at] ?? 0;
      if (lastTime - sampled > VELOCITY_WINDOW_MS) continue;
      if (ring[at + 3] !== zoom) return false;
      used++;
      meanTime += sampled;
      meanX += ring[at + 1] ?? 0;
      meanY += ring[at + 2] ?? 0;
    }
    if (used < 2) return false;
    meanTime /= used;
    meanX /= used;
    meanY /= used;
    return this.#fitSlopes(lastTime, meanTime, meanX, meanY);
  }

  /**
   * The least squares slopes of the window's samples about their means; false when they span no
   * time or are slower than START_SPEED.
   */
  #fitSlopes(lastTime: number, meanTime: number, meanX: number, meanY: number): boolean {
    const ring = this.#ring;
    let spread = 0, alongX = 0, alongY = 0;
    for (let index = 0; index < this.#count; index++) {
      const at = index * FIELDS;
      const sampled = ring[at] ?? 0;
      if (lastTime - sampled > VELOCITY_WINDOW_MS) continue;
      const fromMean = sampled - meanTime;
      spread += fromMean * fromMean;
      alongX += fromMean * ((ring[at + 1] ?? 0) - meanX);
      alongY += fromMean * ((ring[at + 2] ?? 0) - meanY);
    }
    if (!(spread > 0)) return false;
    this.#throw[SPEED_X] = alongX / spread;
    this.#throw[SPEED_Y] = alongY / spread;
    const speed = Math.hypot(alongX / spread, alongY / spread);
    return Number.isFinite(speed) && speed >= START_SPEED;
  }
}
