/**
 * @module
 * Holds back the camera a board's scene reports until the board has arrived (#3372). A scene
 * reports its default camera (zoom 100%, the origin) as soon as it exists, before the board's blocks
 * and opening view are applied; the zoom card and the minimap read what is reported, so they drew 100%
 * and an empty frame for the first frames and then changed. Until the gate is opened the report is
 * dropped, the chrome keeps its skeleton, and opening it sends the camera the board really opened at,
 * once, in the same turn as the arrival.
 *
 * ```mermaid
 * flowchart LR
 *   SCENE["scene: camera reports"] --> GATE{"ViewGate open?"}
 *   GATE -->|"no"| DROP["dropped, skeleton stays"]
 *   GATE -->|"yes"| CHROME["zoom card and minimap"]
 *   ARRIVE["board arrives"] -->|"open(camera)"| CHROME
 * ```
 */
import type { Camera } from "@notorious/canvas";

/**
 * Passes camera reports on only once the board has arrived.
 */
export class ViewGate {
  #open = false;
  readonly #send: (camera: Camera) => void;

  /**
   * `send` shows a camera to the chrome (the zoom card and the minimap), with the zoom target that
   * goes with it, so a step cut short shows where the board stopped.
   */
  constructor(send: (camera: Camera) => void) {
    this.#send = send;
  }

  /**
   * Whether the board has arrived and reports pass.
   */
  get isOpen(): boolean {
    return this.#open;
  }

  /**
   * Passes `camera` on when the board has arrived; before that it is dropped.
   */
  report(camera: Camera): void {
    if (this.#open) this.#send(camera);
  }

  /**
   * The board has arrived: sends the camera it opened at, once, and lets later reports through.
   * Opening twice sends nothing the second time.
   */
  open(camera: Camera): void {
    if (this.#open) return;
    this.#open = true;
    this.#send(camera);
  }
}
