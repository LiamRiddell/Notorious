/**
 * @module
 * @notorious/plugin-timers/commands: the timers plugin's commands, data only, for the processes
 * that keep a command registry and draw nothing: the core and its MCP gateway. The page takes them
 * with the rest of the plugin from the main entry. See README.md (ADR-0364).
 */
export {
  DEFAULT_TIMER_MINUTES,
  MAX_TIMER_MINUTES,
  MAX_TIMER_SECONDS,
  MIN_TIMER_SECONDS,
  TIMER_COMMANDS,
  TIMER_START_INPUT,
  timerLengthRefusal,
  timerLengthSeconds,
  TIMERS_COMMANDS,
} from "./src/timerCommands.ts";
