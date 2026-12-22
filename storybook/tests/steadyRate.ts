/**
 * @module
 * The setup of a reading that held, for the probe's tests: 125 Hz at both ends, the same renderer.
 */
import type { RateReading } from "../scripts/refreshRate.ts";

/**
 * A reading whose refresh rate and renderer did not move.
 */
export const STEADY_RATE: RateReading = Object.freeze({
  startHz: 125,
  endHz: 125,
  startRenderer: "ANGLE (NVIDIA GeForce RTX 4070 SUPER, D3D11)",
  endRenderer: "ANGLE (NVIDIA GeForce RTX 4070 SUPER, D3D11)",
});
