/**
 * @module
 * `@notorious/collaboration-server/testing`: the simulated clock the collaboration tests run on,
 * for the tests of the app's composition too, which drive a board actor with a plugin package's
 * commands (ADR-0364). Time moves only when a test advances it.
 */
export { AT_ONCE, settle, SimulatedClock } from "./tests/simulatedClock.ts";
